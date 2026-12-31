"""Profile pictures: one small PNG, JPEG or WebP per person, uploaded here or copied from the sign-in account.

The browser crops and resizes the picture before upload (to 256 px, a few
tens of KB). The server never decodes it: it checks the leading bytes are one
of the three raster formats and the size is at most MAX_BYTES, then serves it
back with its own content type, nosniff and a no-script CSP, so an upload
can't become a page that runs in the app's origin (an SVG, an HTML file
renamed .png).

The sign-in account's picture (the OIDC `picture` claim) is an address, and the
server keeps a copy: the browser can't show the address itself (the nginx
sample allows pictures from this site only), and the provider would see who
opens the app when. It is fetched after the sign-in has been answered, by the
same guarded fetch that reads web pages (web_search.fetch_file). It never
replaces a picture the person uploaded, nor comes back after they removed one:
users.picture_source says which (migration 048)."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime
from urllib.parse import urlsplit

from ..db import get_pool
from . import web_search

logger = logging.getLogger(__name__)

MAX_BYTES = 256 * 1024
MAX_URL_CHARS = 2048
FETCH_S = 10.0      # seconds: one picture, redirects included
DUE_S = 30          # seconds after a sign-in in which its picture may still arrive; more than FETCH_S

_BACKGROUND: set[asyncio.Task] = set()     # a task nothing refers to can be collected before it ends


def sniff(data: bytes) -> str | None:
    """The image type the bytes start with, or None for anything else."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def url(user_id: str, updated_at: datetime | None) -> str | None:
    """Where the picture is served; the version changes with every upload, so
    a browser that cached the old one fetches the new one."""
    if updated_at is None:
        return None
    return f"/v1/users/{user_id}/avatar?v={int(updated_at.timestamp())}"


async def _put(conn, user_id: str, data: bytes, content_type: str) -> datetime:
    """Store it. The same bytes again change nothing, so browsers keep the copy they have."""
    await conn.execute(
        "INSERT INTO user_avatars AS a (user_id, content_type, data) VALUES (%s, %s, %s) "
        "ON CONFLICT (user_id) DO UPDATE SET content_type = EXCLUDED.content_type, "
        "data = EXCLUDED.data, updated_at = now() WHERE a.data IS DISTINCT FROM EXCLUDED.data",
        (user_id, content_type, data))
    return await updated_at(conn, user_id)


async def _choose(conn, user_id: str, source: str) -> None:
    """Record whose picture it is. It locks the person's row, so a copy that is being saved goes first or sees it."""
    await conn.execute("UPDATE users SET picture_source = %s, provider_picture_due = NULL WHERE id = %s",
                       (source, user_id))


async def save(conn, user_id: str, data: bytes, content_type: str) -> datetime:
    """A picture the person uploaded: from now on no sign-in replaces it."""
    await _choose(conn, user_id, "own")
    return await _put(conn, user_id, data, content_type)


async def remove(conn, user_id: str) -> None:
    """No picture, also after the next sign-in."""
    await _choose(conn, user_id, "none")
    await conn.execute("DELETE FROM user_avatars WHERE user_id = %s", (user_id,))


# ---------- the sign-in account's picture ----------

def provider_url(claim: object) -> str | None:
    """The `picture` claim when it is an https address, else None. One that can't be used leaves its reason in the
    log, with at most the host: nothing else would tell the operator that Keycloak did pass something on."""
    if claim is None or (isinstance(claim, str) and not claim.strip()):
        return None
    if isinstance(claim, str) and len(claim) > MAX_URL_CHARS:
        logger.warning("Ignored the sign-in account's picture: its address is longer than %d characters",
                       MAX_URL_CHARS)
        return None
    host = None
    if isinstance(claim, str):
        try:
            parts = urlsplit(claim.strip())
            host = parts.hostname
            if parts.scheme == "https" and host:
                return claim.strip()
        except ValueError:
            pass
    logger.warning("Ignored the sign-in account's picture: it isn't an https address%s", f", from {host}" if host else "")
    return None


async def expect_from_provider(conn, user_id: str, url: str) -> bool:
    """At a sign-in: remember the address. True when its picture should be copied, and `state` says it is on its
    way until it is there, has failed, or DUE_S have passed (the server may stop in between)."""
    cur = await conn.execute(
        "UPDATE users SET provider_picture_url = %s, provider_picture_due = "
        "CASE WHEN picture_source = 'provider' THEN now() + make_interval(secs => %s) END "
        "WHERE id = %s RETURNING picture_source = 'provider'", (url, DUE_S, user_id))
    row = await cur.fetchone()
    return bool(row and row[0])


async def save_from_provider(conn, user_id: str, data: bytes | None, content_type: str | None) -> None:
    """End the wait and, unless the person chose a picture or none meanwhile, store it. None: it couldn't be had,
    and the picture that is there stays."""
    cur = await conn.execute("SELECT picture_source FROM users WHERE id = %s FOR UPDATE", (user_id,))
    row = await cur.fetchone()
    if row is None:
        return
    if data is not None and row[0] == "provider":
        await _put(conn, user_id, data, content_type)
    await conn.execute("UPDATE users SET provider_picture_due = NULL WHERE id = %s", (user_id,))


async def _fetch(url: str) -> tuple[bytes, str] | None:
    data = await web_search.fetch_file(url, cap=MAX_BYTES, total_s=FETCH_S)
    if data is None:
        return None
    kind = sniff(data)
    if kind is None:
        logger.warning("The sign-in account's picture isn't a PNG, JPEG or WebP; kept what was there")
        return None
    return data, kind


async def _copy(user_id: str, url: str) -> None:
    """No database connection is held while the picture is fetched, and nothing here can fail a sign-in."""
    found = None
    try:
        found = await _fetch(url)
    except Exception as e:  # noqa: BLE001
        logger.warning("Couldn't fetch the sign-in account's picture (%s)", type(e).__name__)
    try:
        async with get_pool().connection() as conn:
            await save_from_provider(conn, user_id, *(found or (None, None)))
    except Exception as e:  # noqa: BLE001
        logger.warning("Couldn't save the sign-in account's picture (%s)", type(e).__name__)


async def copy_from_provider(user_id: str, url: str) -> None:
    """Start the copy and return. Run it as the sign-in response's background task: by then the new person's row
    is committed, and the browser is on its way back to the app."""
    task = asyncio.create_task(_copy(user_id, url))
    _BACKGROUND.add(task)
    task.add_done_callback(_BACKGROUND.discard)


async def use_provider(user_id: str) -> tuple[bool, datetime | None]:
    """The person asks for the sign-in account's picture back: (whether that account has one, when it was stored).
    When it can't be had nothing changes, and the second is None."""
    async with get_pool().connection() as conn:
        cur = await conn.execute("SELECT provider_picture_url FROM users WHERE id = %s", (user_id,))
        row = await cur.fetchone()
    if not (row and row[0]):
        return False, None
    found = await _fetch(row[0])
    if found is None:
        return True, None
    async with get_pool().connection() as conn:
        await _choose(conn, user_id, "provider")
        return True, await _put(conn, user_id, *found)


async def state(conn, user_id: str) -> dict:
    """What /v1/auth/me says about the picture. The provider's address stays here."""
    cur = await conn.execute(
        "SELECT a.updated_at, u.picture_source, u.provider_picture_url IS NOT NULL, "
        "coalesce(u.provider_picture_due > now(), false) "
        "FROM users u LEFT JOIN user_avatars a ON a.user_id = u.id WHERE u.id = %s", (user_id,))
    at, source, has, pending = await cur.fetchone() or (None, "provider", False, False)
    return {"avatar_url": url(user_id, at), "avatar_source": source, "provider_picture": has,
            "avatar_pending": pending}


async def load(conn, user_id: str) -> tuple[str, bytes, datetime] | None:
    cur = await conn.execute(
        "SELECT content_type, data, updated_at FROM user_avatars WHERE user_id = %s", (user_id,))
    row = await cur.fetchone()
    return (row[0], bytes(row[1]), row[2]) if row else None


async def updated_at(conn, user_id: str) -> datetime | None:
    cur = await conn.execute("SELECT updated_at FROM user_avatars WHERE user_id = %s", (user_id,))
    row = await cur.fetchone()
    return row[0] if row else None
