"""Migration 034 (members-only lines, spec 5.5): phone identities, line managers, extensions and access, the
refused end reason, the keypad clip kinds and the chat channel. Each expected database error runs in its own
transaction block: db_conn is one rolled-back transaction with no savepoints, so a failed statement would otherwise
poison the rest of the test."""
import pytest
from psycopg.errors import CheckViolation, UniqueViolation

pytestmark = pytest.mark.asyncio


async def _one(conn, sql, params=()):
    cur = await conn.execute(sql, params)
    return await cur.fetchone()


async def _person(conn, tag):
    return (await _one(conn, "INSERT INTO users (email, role, status) VALUES (%s, 'member', 'active') RETURNING id",
                       (f"{tag}@x.io",)))[0]


async def _line(conn, tag, **over):
    user = (await _one(conn, "INSERT INTO users (email, role, status, kind) "
                             "VALUES (%s, 'member', 'active', 'line') RETURNING id",
                       (f"line-{tag}@phone-line.invalid",)))[0]
    cols = {"name": "Front desk", "model_id": "m", "voice": '{"engine": "kokoro", "voice": "af"}',
            "greeting": "Hello", "service_user_id": user, **over}
    marks = ", ".join(["%s"] * len(cols))
    return (await _one(conn, f"INSERT INTO phone_lines ({', '.join(cols)}) VALUES ({marks}) RETURNING id",
                       list(cols.values())))[0]


async def _count(conn, sql, params=()):
    return (await _one(conn, sql, params))[0]


async def test_phone_id_is_six_digits_and_unique(db_conn):
    first, second = await _person(db_conn, "a"), await _person(db_conn, "b")
    for bad in ("12345", "1234567", "abcdef"):
        with pytest.raises(CheckViolation):
            async with db_conn.transaction():
                await db_conn.execute("INSERT INTO phone_identities (user_id, phone_id) VALUES (%s, %s)", (first, bad))
    await db_conn.execute("INSERT INTO phone_identities (user_id, phone_id) VALUES (%s, '042137')", (first,))
    with pytest.raises(UniqueViolation):
        async with db_conn.transaction():
            await db_conn.execute("INSERT INTO phone_identities (user_id, phone_id) VALUES (%s, '042137')", (second,))
    row = await _one(db_conn, "SELECT phone_id, pin_hash, failures FROM phone_identities WHERE user_id = %s", (first,))
    assert row == ("042137", None, 0)


async def test_an_identity_goes_with_its_person(db_conn):
    user = await _person(db_conn, "gone")
    await db_conn.execute("INSERT INTO phone_identities (user_id, phone_id) VALUES (%s, '123456')", (user,))
    await db_conn.execute("DELETE FROM users WHERE id = %s", (user,))
    assert await _count(db_conn, "SELECT count(*) FROM phone_identities WHERE phone_id = '123456'") == 0


async def test_managers_go_with_the_line_or_the_person(db_conn):
    line, other = await _line(db_conn, "m1"), await _line(db_conn, "m2")
    boss, helper = await _person(db_conn, "boss"), await _person(db_conn, "helper")
    for who in (boss, helper):
        await db_conn.execute("INSERT INTO phone_line_managers (line_id, user_id, added_by) VALUES (%s, %s, %s)",
                              (line, who, boss))
        await db_conn.execute("INSERT INTO phone_line_managers (line_id, user_id) VALUES (%s, %s)", (other, who))
    await db_conn.execute("DELETE FROM users WHERE id = %s", (helper,))
    assert await _count(db_conn, "SELECT count(*) FROM phone_line_managers WHERE user_id = %s", (helper,)) == 0
    await db_conn.execute("DELETE FROM users WHERE id = %s", (boss,))   # added_by is SET NULL, never a cascade
    assert await _count(db_conn, "SELECT count(*) FROM phone_line_managers WHERE line_id = %s", (line,)) == 0
    await db_conn.execute("DELETE FROM phone_lines WHERE id = %s", (other,))
    assert await _count(db_conn, "SELECT count(*) FROM phone_line_managers WHERE line_id = %s", (other,)) == 0


async def test_added_by_is_cleared_when_that_person_goes(db_conn):
    line = await _line(db_conn, "ab")
    boss, helper = await _person(db_conn, "ab-boss"), await _person(db_conn, "ab-helper")
    await db_conn.execute("INSERT INTO phone_line_managers (line_id, user_id, added_by) VALUES (%s, %s, %s)",
                          (line, helper, boss))
    await db_conn.execute("DELETE FROM users WHERE id = %s", (boss,))
    assert (await _one(db_conn, "SELECT added_by FROM phone_line_managers WHERE line_id = %s", (line,)))[0] is None


async def test_extension_is_digits_and_unique(db_conn):
    with pytest.raises(CheckViolation):
        async with db_conn.transaction():
            await _line(db_conn, "e0", extension="81a")
    await _line(db_conn, "e1", extension="810")
    with pytest.raises(UniqueViolation):
        async with db_conn.transaction():
            await _line(db_conn, "e2", extension="810")
    await _line(db_conn, "n1")
    await _line(db_conn, "n2")                      # two NULL extensions are fine


async def test_access_defaults_to_anyone(db_conn):
    line = await _line(db_conn, "acc")
    assert (await _one(db_conn, "SELECT access, extension, verify_failures FROM phone_lines WHERE id = %s",
                       (line,))) == ("anyone", None, 0)
    await db_conn.execute("UPDATE phone_lines SET access = 'verified' WHERE id = %s", (line,))
    with pytest.raises(CheckViolation):
        async with db_conn.transaction():
            await db_conn.execute("UPDATE phone_lines SET access = 'members' WHERE id = %s", (line,))


async def test_end_reason_takes_refused(db_conn):
    line = await _line(db_conn, "er")
    await db_conn.execute("INSERT INTO phone_calls (line_id, end_reason) VALUES (%s, 'refused')", (line,))
    with pytest.raises(CheckViolation):
        async with db_conn.transaction():
            await db_conn.execute("INSERT INTO phone_calls (line_id, end_reason) VALUES (%s, 'nope')", (line,))


async def test_clip_kinds_take_the_four_new_ones(db_conn):
    line = await _line(db_conn, "ck")
    insert = ("INSERT INTO phone_line_clips (line_id, kind, text, voice_key, pcm) "
              "VALUES (%s, %s, 't', 'k', '\\x00'::bytea)")
    for kind in ("ask_id", "ask_pin", "not_matched", "verified"):
        await db_conn.execute(insert, (line, kind))
    for kind in ("music", "not_member"):
        with pytest.raises(CheckViolation):
            async with db_conn.transaction():
                await db_conn.execute(insert, (line, kind))


async def test_channel_is_phone_or_null(db_conn):
    user = await _person(db_conn, "ch")
    await db_conn.execute("INSERT INTO chat_sessions (id, user_id) VALUES ('s-ok', %s)", (user,))
    assert (await _one(db_conn, "SELECT channel FROM chat_sessions WHERE id = 's-ok'"))[0] is None
    await db_conn.execute("UPDATE chat_sessions SET channel = 'phone' WHERE id = 's-ok'")
    with pytest.raises(CheckViolation):
        async with db_conn.transaction():
            await db_conn.execute("UPDATE chat_sessions SET channel = 'sms' WHERE id = 's-ok'")
