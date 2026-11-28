"""Spec 5.7: the line deployed before migration 034 keeps working through it. A scratch database is migrated to 033
and seeded with raw SQL as phase 1 left it (the store's writers change in later tasks, so they can't seed a 033
schema), then migration 034 is applied on top and a call is placed on the upgraded line."""
import asyncio
import uuid

import pytest
from psycopg import AsyncConnection
from psycopg.types.json import Jsonb

from server.phone import service
from server.tests.dbutil import apply_migrations
from server.tests.phone_fixtures import pool_on, scratch_database
from server.tests.test_phone_service import (CFG, END, GREETING, QUESTION, START, VOICE, FakeMedia, clip_rows,  # noqa: F401
                                             messages_of, real_call, until)

pytestmark = pytest.mark.asyncio

IDS = {name: str(uuid.uuid4()) for name in ("person", "project", "line", "line_user", "call")}
LINE_CHAT, OWN_CHAT = "s-1700000000000-aaaaaa", "s-1700000000001-bbbbbb"


async def _seed_phase_one(conn) -> None:
    """The rows a deployed phase-1 database holds: a person, a project, an enabled line on it with its service user
    as a reader and all eight clips, one finished call with its chat, and the person's own chat."""
    await conn.execute("INSERT INTO users (id, email, role, status) VALUES (%s, 'owner@x.io', 'member', 'active')",
                       (IDS["person"],))
    await conn.execute("INSERT INTO projects (id, created_by, name) VALUES (%s, %s, 'Library')",
                       (IDS["project"], IDS["person"]))
    await conn.execute("INSERT INTO project_members (project_id, user_id, role) VALUES (%s, %s, 'owner')",
                       (IDS["project"], IDS["person"]))
    await conn.execute("INSERT INTO users (id, email, display_name, role, status, kind, capabilities) "
                       "VALUES (%s, 'line-x@phone-line.invalid', 'Phone line: Front desk', 'member', 'active', "
                       "'line', '{chat}')", (IDS["line_user"],))
    await conn.execute("INSERT INTO project_members (project_id, user_id, role) VALUES (%s, %s, 'reader')",
                       (IDS["project"], IDS["line_user"]))
    await conn.execute(
        "INSERT INTO phone_lines (id, name, enabled, project_id, model_id, voice, greeting, service_user_id, "
        "created_by, created_at) VALUES (%s, 'Front desk', TRUE, %s, 'ollama:test-model', %s, %s, %s, %s, "
        "'2026-11-20 10:00:00+00')",
        (IDS["line"], IDS["project"], Jsonb({"engine": VOICE.engine, "voice": VOICE.voice, "accent": VOICE.accent}),
         GREETING, IDS["line_user"], IDS["person"]))
    for clip in clip_rows():
        await conn.execute(
            "INSERT INTO phone_line_clips (line_id, kind, ordinal, text, voice_key, pcm, rendered_at) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s)",
            (IDS["line"], clip.kind, clip.ordinal, clip.text, clip.voice_key, clip.pcm, clip.rendered_at))
    for chat, owner in ((LINE_CHAT, IDS["line_user"]), (OWN_CHAT, IDS["person"])):
        await conn.execute("INSERT INTO chat_sessions (id, title, user_id) VALUES (%s, 'A chat', %s)", (chat, owner))
    await conn.execute("INSERT INTO phone_calls (id, line_id, session_id, ended_at, end_reason, turns) "
                       "VALUES (%s, %s, %s, now(), 'caller', 1)", (IDS["call"], IDS["line"], LINE_CHAT))


async def _build(url: str) -> None:
    async with await AsyncConnection.connect(url) as conn:
        await _seed_phase_one(conn)
    await apply_migrations(url)


@pytest.fixture(scope="module")
def upgraded_url():
    """A scratch database migrated to 033, seeded as phase 1 left it, then migrated to the latest."""
    with scratch_database("nr_phone_up", max_version=33) as url:
        asyncio.run(_build(url))
        yield url


@pytest.fixture
async def upgraded_pool(upgraded_url, monkeypatch):
    async with pool_on(upgraded_url, monkeypatch) as pool:
        yield pool


async def _one(pool, sql, params=()):
    async with pool.connection() as conn:
        cur = await conn.execute(sql, params)
        return await cur.fetchone()


async def test_034_keeps_the_line_and_its_calls(upgraded_pool):
    line = await _one(upgraded_pool, "SELECT project_id, profile_id, enabled, access, extension, attached_by, "
                                     "attached_at, created_at, verify_failures FROM phone_lines WHERE id = %s",
                      (IDS["line"],))
    project_id, profile_id, enabled, access, extension, attached_by, attached_at, created_at, failures = line
    assert (str(project_id), profile_id, enabled) == (IDS["project"], None, True)
    assert (access, extension, failures) == ("anyone", None, 0)
    assert (str(attached_by), attached_at) == (IDS["person"], created_at)
    assert (await _one(upgraded_pool, "SELECT count(*) FROM phone_line_managers"))[0] == 0
    assert (await _one(upgraded_pool, "SELECT count(DISTINCT kind) FROM phone_line_clips WHERE line_id = %s",
                      (IDS["line"],)))[0] == 8
    call = await _one(upgraded_pool, "SELECT project_id, caller_user_id, end_reason FROM phone_calls WHERE id = %s",
                      (IDS["call"],))
    assert (str(call[0]), call[1], call[2]) == (IDS["project"], None, "caller")
    async with upgraded_pool.connection() as conn:
        cur = await conn.execute("SELECT id, channel FROM chat_sessions WHERE id IN (%s, %s)", (LINE_CHAT, OWN_CHAT))
        channels = dict(await cur.fetchall())
    assert channels == {LINE_CHAT: "phone", OWN_CHAT: None}


async def test_a_call_after_034_is_answered_as_before(upgraded_pool, real_call):
    svc = service.PhoneService(CFG)
    media = FakeMedia(IDS["line"], say=[(0.3, START), (0.4, END)])
    running = asyncio.create_task(svc.handle(media))

    async def answered():
        rows = await _calls_after_the_old_one(upgraded_pool)
        if not rows:
            return False
        messages = await messages_of(upgraded_pool, rows[0][0])
        return len(messages) == 3 and messages[-1][2] == "complete" and len(media.heard()) == 2
    await until(answered)
    media.caller_hangs_up()
    await asyncio.wait_for(running, 5)

    (session_id, end_reason, turns, owner), = await _calls_after_the_old_one(upgraded_pool)
    assert (end_reason, turns, str(owner)) == ("caller", 1, IDS["line_user"])
    # the new call's chat is marked a phone call, and its row names the project it came in on
    chat = await _one(upgraded_pool, "SELECT s.channel, c.project_id FROM chat_sessions s "
                                     "JOIN phone_calls c ON c.session_id = s.id WHERE s.id = %s", (session_id,))
    assert (chat[0], str(chat[1])) == ("phone", IDS["project"])
    assert [(m[0], m[1]) for m in await messages_of(upgraded_pool, session_id)] == [
        ("assistant", GREETING), ("user", QUESTION), ("assistant", "We open at nine.")]


async def _calls_after_the_old_one(pool):
    async with pool.connection() as conn:
        cur = await conn.execute(
            "SELECT c.session_id, c.end_reason, c.turns, s.user_id FROM phone_calls c "
            "JOIN chat_sessions s ON s.id = c.session_id WHERE c.id <> %s AND c.line_id = %s",
            (IDS["call"], IDS["line"]))
        return await cur.fetchall()
