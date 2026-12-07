"""A person's phone id and PIN (spec 5.4): what a caller keys in on a members-only line.

The phone id is six digits, drawn at random once and then kept; it is TEXT everywhere, because a leading zero is part
of it ("042137"). The PIN is a credential: it is hashed with scrypt (a fresh random salt each time) and only the hash
is stored. Nothing here logs, returns or raises with a PIN in it.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import re
import secrets
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
from typing import Literal

SCRYPT = {"n": 2**14, "r": 8, "p": 1, "dklen": 32}
SALT_BYTES = 16
_ID_TRIES = 20


def pin_problem(pin: str) -> Literal["length", "weak"] | None:
    """Why a PIN is refused, or None when it is fine. 4 to 8 keypad digits (ASCII 0-9 only: fullmatch on a class,
    because str.isdigit() also accepts digits from other scripts that no keypad sends), not one digit repeated and
    not a straight run (each digit one more, or one less, than the one before; no wrap, so 8901 is allowed)."""
    if not isinstance(pin, str) or not re.fullmatch(r"[0-9]{4,8}", pin):
        return "length"
    digits = [int(c) for c in pin]
    steps = {b - a for a, b in zip(digits, digits[1:])}
    if steps == {0} or steps == {1} or steps == {-1}:
        return "weak"
    return None


def _scrypt(pin: str, salt: bytes, *, n: int, r: int, p: int, dklen: int) -> bytes:
    # maxmem: OpenSSL's default cap is 32 MiB, and n=2**14, r=8 needs 16 MiB; leave room.
    return hashlib.scrypt(pin.encode(), salt=salt, n=n, r=r, p=p, dklen=dklen, maxmem=64 * 1024 * 1024)


def hash_pin(pin: str) -> str:
    """`scrypt$n$r$p$<salt hex>$<key hex>`: the parameters travel with the hash, so they can be raised later."""
    salt = secrets.token_bytes(SALT_BYTES)
    key = _scrypt(pin, salt, **SCRYPT)
    return f"scrypt${SCRYPT['n']}${SCRYPT['r']}${SCRYPT['p']}${salt.hex()}${key.hex()}"


def pin_matches(pin: str, stored: str) -> bool:
    """True when `pin` is the one `stored` was made from. A malformed hash matches nothing. The comparison is
    constant-time."""
    try:
        kind, n, r, p, salt, key = stored.split("$")
        if kind != "scrypt":
            return False
        expected = bytes.fromhex(key)
        got = _scrypt(pin, bytes.fromhex(salt), n=int(n), r=int(r), p=int(p), dklen=len(expected))
    except (ValueError, AttributeError, TypeError):
        return False
    return hmac.compare_digest(got, expected)


@lru_cache(maxsize=1)
def dummy_hash() -> str:
    """A hash of a PIN nobody has, made once. The check runs `pin_matches` against it when the id is unknown or has no
    PIN, so every answer costs the same work and the time doesn't tell a caller which ids exist."""
    return hash_pin(secrets.token_hex(8))


@dataclass(frozen=True)
class Identity:
    user_id: str
    phone_id: str
    pin_set_at: datetime | None


async def _read(conn, user_id: str) -> Identity | None:
    cur = await conn.execute("SELECT user_id, phone_id, pin_set_at FROM phone_identities WHERE user_id = %s", (user_id,))
    row = await cur.fetchone()
    return Identity(str(row[0]), row[1], row[2]) if row else None


async def ensure_identity(conn, user_id: str) -> Identity:
    """The person's identity, drawing a phone id the first time.

    Nothing here ever makes Postgres raise a unique violation: it would be logged with a DETAIL line naming the key,
    "Key (phone_id)=(...) already exists", and that is another person's phone id in the database log. So the insert is
    `ON CONFLICT DO NOTHING` with no target (it covers both the user and the phone id), and the person's row is read
    back: a row means we, or a request running at the same moment (two tabs), made it; no row means the drawn id was
    taken, so draw again (up to 20 times). No savepoint and no caught exception are needed."""
    found = await _read(conn, user_id)
    if found:
        return found
    for _ in range(_ID_TRIES):
        phone_id = f"{secrets.randbelow(10**6):06d}"
        await conn.execute(
            "INSERT INTO phone_identities (user_id, phone_id) VALUES (%s, %s) ON CONFLICT DO NOTHING",
            (user_id, phone_id))
        found = await _read(conn, user_id)
        if found:
            return found
    raise RuntimeError("could not draw a free phone id")


async def set_pin(conn, user_id: str, pin: str) -> Identity:
    """Store the hash of a PIN the caller has already checked with pin_problem. The id is assigned here if this is the
    person's first visit. A new PIN starts clean: failures and any lock are cleared."""
    await ensure_identity(conn, user_id)
    hashed = await asyncio.to_thread(hash_pin, pin)
    await conn.execute(
        "UPDATE phone_identities SET pin_hash = %s, pin_set_at = now(), failures = 0, failures_since = NULL, "
        "locked_until = NULL WHERE user_id = %s", (hashed, user_id))
    return await _read(conn, user_id)


async def remove_pin(conn, user_id: str) -> Identity:
    """Take the PIN away (the id stays). Members-only lines refuse the person until they set another."""
    await ensure_identity(conn, user_id)
    await conn.execute("UPDATE phone_identities SET pin_hash = NULL, pin_set_at = NULL WHERE user_id = %s", (user_id,))
    return await _read(conn, user_id)
