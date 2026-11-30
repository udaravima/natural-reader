"""A person's phone id and PIN (spec 5.4; Task 6): the PIN rules, the scrypt hash, and the id that is drawn once, kept
as text (a leading zero is part of it) and never changes."""
import asyncio
import re
from types import SimpleNamespace

import psycopg
import pytest

from server.phone import identity
from server.phone.identity import hash_pin, pin_matches, pin_problem
from server.tests.dbutil import TEST_URL
from server.tests.test_project_members import _user


def test_pin_rules():
    # "١٢٣٤" is four Arabic-Indic digits: they are digits to str.isdigit() but not to a phone keypad.
    assert {pin_problem(p) for p in ("123", "123456789", "12a4", "", "١٢٣٤", "12 34", "1234\n")} == {"length"}
    assert {pin_problem(p) for p in ("0000", "1234", "9876", "456789", "3210")} == {"weak"}
    assert all(pin_problem(p) is None for p in ("1357", "8901", "2468", "0907"))


def test_hash_is_scrypt_with_a_fresh_salt():
    a, b = hash_pin("1357"), hash_pin("1357")
    assert a != b
    assert pin_matches("1357", a) and pin_matches("1357", b)
    assert not pin_matches("1358", a) and not pin_matches("1358", b)
    for stored in (a, b):
        assert stored.startswith("scrypt$16384$8$1$")
        _, n, r, p, salt, key = stored.split("$")
        assert re.fullmatch(r"[0-9a-f]{32}", salt) and re.fullmatch(r"[0-9a-f]{64}", key)


def test_a_garbled_stored_hash_matches_nothing():
    assert not pin_matches("1357", "") and not pin_matches("1357", "scrypt$x") and not pin_matches("1357", "md5$1$2")


def test_the_dummy_hash_is_made_once_and_never_matches_a_real_pin():
    assert identity.dummy_hash() is identity.dummy_hash()
    assert identity.dummy_hash().startswith("scrypt$16384$8$1$")
    assert not pin_matches("1357", identity.dummy_hash())


async def test_phone_id_is_six_digits_and_kept(db_conn):
    uid = await _user(db_conn, "pid-a")
    first = await identity.ensure_identity(db_conn, uid)
    again = await identity.ensure_identity(db_conn, uid)
    assert re.fullmatch(r"\d{6}", first.phone_id)
    assert again.phone_id == first.phone_id and first.pin_set_at is None and first.user_id == uid


async def test_phone_id_keeps_a_leading_zero(db_conn, monkeypatch):
    monkeypatch.setattr(identity, "secrets", SimpleNamespace(randbelow=lambda n: 42137))
    uid = await _user(db_conn, "pid-zero")
    got = await identity.ensure_identity(db_conn, uid)
    assert got.phone_id == "042137" and isinstance(got.phone_id, str)
    cur = await db_conn.execute("SELECT phone_id FROM phone_identities WHERE user_id = %s", (uid,))
    assert (await cur.fetchone())[0] == "042137"


async def test_phone_id_retries_a_clash(db_conn, monkeypatch):
    draws = iter([7, 7, 7, 8])
    monkeypatch.setattr(identity, "secrets", SimpleNamespace(randbelow=lambda n: next(draws)))
    a, b = await _user(db_conn, "pid-c1"), await _user(db_conn, "pid-c2")
    assert (await identity.ensure_identity(db_conn, a)).phone_id == "000007"
    assert (await identity.ensure_identity(db_conn, b)).phone_id == "000008"


class _NoSavepoint:
    """A connection that refuses savepoints and fails the test if a statement raises: a clash must never reach
    Postgres as an error, because Postgres logs a unique violation with its DETAIL line, "Key (phone_id)=(...)"."""
    def __init__(self, conn):
        self._conn = conn

    def transaction(self, *a, **k):
        raise AssertionError("ensure_identity opened a savepoint: it expects an error to catch")

    async def execute(self, *a, **k):
        return await self._conn.execute(*a, **k)


async def test_a_clash_is_never_an_error_for_postgres(db_conn, monkeypatch):
    draws = iter([5, 5, 6])
    monkeypatch.setattr(identity, "secrets", SimpleNamespace(randbelow=lambda n: next(draws)))
    a, b = await _user(db_conn, "pid-n1"), await _user(db_conn, "pid-n2")
    await identity.ensure_identity(_NoSavepoint(db_conn), a)
    got = await identity.ensure_identity(_NoSavepoint(db_conn), b)      # draws 5 (taken), then 6
    assert got.phone_id == "000006"
    # An error inside this plain transaction would have aborted it; any further query would then fail.
    cur = await db_conn.execute("SELECT count(*) FROM phone_identities WHERE user_id IN (%s, %s)", (a, b))
    assert (await cur.fetchone())[0] == 2


async def test_phone_id_gives_up_after_twenty_clashes(db_conn, monkeypatch):
    monkeypatch.setattr(identity, "secrets", SimpleNamespace(randbelow=lambda n: 5))
    a, b = await _user(db_conn, "pid-g1"), await _user(db_conn, "pid-g2")
    await identity.ensure_identity(db_conn, a)
    with pytest.raises(RuntimeError):
        await identity.ensure_identity(db_conn, b)


async def test_two_first_calls_at_once_agree():
    """Two requests for a person with no id yet (two tabs). Each on its own committed connection, as in production."""
    async with await psycopg.AsyncConnection.connect(TEST_URL, autocommit=True) as c0:
        # A raw row, not resolve_or_provision_user: the first person provisioned claims the seed admin's row, and this
        # test commits for real, so it must leave nothing behind but what it deletes.
        cur = await c0.execute("INSERT INTO users (email, status) VALUES ('pid-race@x.io', 'active') RETURNING id")
        uid = str((await cur.fetchone())[0])
        try:
            async with await psycopg.AsyncConnection.connect(TEST_URL, autocommit=True) as c1, \
                    await psycopg.AsyncConnection.connect(TEST_URL, autocommit=True) as c2:
                one, two = await asyncio.gather(identity.ensure_identity(c1, uid), identity.ensure_identity(c2, uid))
            assert one.phone_id == two.phone_id
            cur = await c0.execute("SELECT count(*) FROM phone_identities WHERE user_id = %s", (uid,))
            assert (await cur.fetchone())[0] == 1
        finally:
            await c0.execute("DELETE FROM users WHERE id = %s", (uid,))


async def test_set_pin_assigns_the_id_stores_a_hash_and_clears_failures_and_the_lock(db_conn):
    uid = await _user(db_conn, "pid-pin")
    got = await identity.set_pin(db_conn, uid, "1357")        # no id yet: set_pin assigns it
    assert re.fullmatch(r"\d{6}", got.phone_id) and got.pin_set_at is not None
    await db_conn.execute("UPDATE phone_identities SET failures = 4, failures_since = now(), "
                          "locked_until = now() + interval '10 minutes' WHERE user_id = %s", (uid,))
    again = await identity.set_pin(db_conn, uid, "2468")
    assert again.phone_id == got.phone_id
    cur = await db_conn.execute("SELECT pin_hash, failures, failures_since, locked_until "
                                "FROM phone_identities WHERE user_id = %s", (uid,))
    stored, failures, since, locked = await cur.fetchone()
    assert pin_matches("2468", stored) and not pin_matches("1357", stored) and "2468" not in stored
    assert (failures, since, locked) == (0, None, None)


async def test_remove_pin_keeps_the_id(db_conn):
    uid = await _user(db_conn, "pid-rm")
    before = await identity.set_pin(db_conn, uid, "1357")
    after = await identity.remove_pin(db_conn, uid)
    assert after.phone_id == before.phone_id and after.pin_set_at is None
    cur = await db_conn.execute("SELECT pin_hash FROM phone_identities WHERE user_id = %s", (uid,))
    assert (await cur.fetchone())[0] is None
