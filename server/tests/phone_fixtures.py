"""Scratch databases and a real connection pool for the phone tests, shared by every phone test module.

`scratch_database` makes one database, migrated up to a version when the test needs the schema as an older release
left it. `pool_on` opens the app's own pool settings on a URL and publishes it as the app's pool, so the store, the
chat store and the chat engine all take their connections from it. Import the `scratch_url` and `pool` fixtures into a
test module (`# noqa: F401`); build more fixtures from the two helpers."""
import asyncio
import secrets
from contextlib import asynccontextmanager, contextmanager

import pytest
from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from server import db
from server.chat import orchestrator
from server.speech import service as speech_service
from server.tests.dbutil import ADMIN_URL, apply_migrations, url_for


async def _admin(sql: str) -> None:
    conn = await AsyncConnection.connect(ADMIN_URL, autocommit=True)
    try:
        await conn.execute(sql)
    finally:
        await conn.close()


@contextmanager
def scratch_database(prefix: str = "nr_phone_svc", *, max_version: int | None = None):
    """A new database with the migrations applied (up to `max_version`, when given); dropped on exit. Yields its URL."""
    name = f"{prefix}_{secrets.token_hex(4)}"
    asyncio.run(_admin(f'CREATE DATABASE "{name}"'))
    try:
        asyncio.run(apply_migrations(url_for(name), max_version=max_version))
        yield url_for(name)
    finally:
        asyncio.run(_admin(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))


@asynccontextmanager
async def pool_on(url: str, monkeypatch):
    """The app's own pool settings on `url`, published as the app's pool."""
    pool = AsyncConnectionPool(url, min_size=1, max_size=8, open=False, configure=db._configure,
                               kwargs=db.POOL_CONN_KWARGS)
    await pool.open(wait=True, timeout=10)
    monkeypatch.setattr(db, "_pool", pool)
    try:
        yield pool
    finally:
        await orchestrator.drain_background(timeout=5)
        speech_service.reset_for_tests()
        await pool.close()


@pytest.fixture(scope="module")
def scratch_url():
    with scratch_database() as url:
        yield url


@pytest.fixture
async def pool(scratch_url, monkeypatch):
    async with pool_on(scratch_url, monkeypatch) as pool:
        yield pool


async def seed_verified_call(db_conn, *, line_id: str, project_id: str | None, caller_id: str,
                             chat: str = "v-chat") -> str:
    """A verified call as Task 10 will write it, seeded with raw SQL: the caller's own chat with one private
    question in it, and the finished row naming them. Returns the call's id."""
    await db_conn.execute("INSERT INTO chat_sessions (id, title, user_id, channel) VALUES (%s, 'Phone call', %s, "
                          "'phone')", (chat, caller_id))
    await db_conn.execute("INSERT INTO chat_messages (id, session_id, role, content, timestamp, status) "
                          "VALUES ('m-v1', %s, 'user', 'A private question', 1, 'complete')", (chat,))
    cur = await db_conn.execute(
        "INSERT INTO phone_calls (line_id, session_id, project_id, caller_user_id, ended_at, end_reason, turns) "
        "VALUES (%s, %s, %s, %s, now(), 'caller', 1) RETURNING id", (line_id, chat, project_id, caller_id))
    return str((await cur.fetchone())[0])
