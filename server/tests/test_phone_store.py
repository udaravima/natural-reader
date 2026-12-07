"""The phone store (spec 4.3, 5.1, 5.5): a line, its reader service user, clips and calls."""
import logging
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from server.auth import deps
from server.auth.authz import project_role
from server.auth.users import get_user
from server.phone import store
from server.phone.store import Clip, LineVoice
from server.routers.phone_admin import SNIPPET_EXTEN
from server.tests import seed
from server.tests.phone_fixtures import seed_verified_call
from server.tests.test_project_members import _p, _user

pytestmark = pytest.mark.asyncio

VOICE = LineVoice("kokoro", "af_heart", None)
GREETING = "Hello, this is an automated assistant."


@pytest.fixture
async def world(db_conn):
    """An owner of a project, a plain reader of it, and an admin who is not a member."""
    owner, reader = await _user(db_conn, "owner"), await _user(db_conn, "reader")
    admin = await _user(db_conn, "admin")
    project = await seed.make_project(db_conn, owner, members=[(reader, "reader")])
    other = await seed.make_project(db_conn, owner, "Other")
    return {"owner": _p(owner), "reader": _p(reader), "admin": _p(admin, admin=True), "project": project,
            "other": other}


async def _line(db_conn, w, **kw):
    args = dict(name="Front desk", profile_id=None, project_id=w["project"], model_id="m1", voice=VOICE,
                greeting=GREETING)
    return await store.create_line(db_conn, w["owner"], **{**args, **kw})


def _clip(kind="greeting", ordinal=0, key="kokoro:af_heart:", at=None, pcm=b"\x01\x02" * 4):
    return Clip(kind, ordinal, "text", key, pcm, at or datetime(2026, 11, 20, 10, 0, tzinfo=timezone.utc))


async def _count(db_conn, sql, *params):
    cur = await db_conn.execute(sql, params)
    return (await cur.fetchone())[0]


async def test_create_line_makes_a_reader_service_user(db_conn, world):
    line = await _line(db_conn, world, daily_tokens=5000)
    assert await project_role(db_conn, line.service_user_id, world["project"]) == "reader"
    user = await get_user(db_conn, line.service_user_id)
    assert user["display_name"] == "Phone line: Front desk"
    assert user["email"] == f"line-{line.id}@phone-line.invalid"
    assert (user["status"], user["capabilities"], user["inference_daily_token_budget"]) == (
        "active", ["chat"], 5000)
    assert await _count(db_conn, "SELECT kind FROM users WHERE id = %s", line.service_user_id) == "line"
    assert line.daily_tokens == 5000 and line.enabled is False
    assert (line.max_call_s, line.max_calls, line.language, line.voice) == (600, 2, "en", VOICE)
    assert await store.get_line(db_conn, line.id) == line
    assert await store.list_lines(db_conn) == [line]
    assert await store.get_line(db_conn, "not-a-uuid") is None


async def _nothing_left_behind(db_conn):
    assert await store.list_lines(db_conn) == []
    assert await _count(db_conn, "SELECT count(*) FROM users WHERE kind = 'line'") == 0


async def test_only_a_maintainer_can_attach_a_project(db_conn, world):
    # a plain reader: 403; an admin who is not a member: 404 (chat keeps such an admin out of the documents,
    # so a line must not hand them to callers); neither leaves a line, a user or a membership behind
    for who, status in (("reader", 403), ("admin", 404)):
        with pytest.raises(HTTPException) as e:
            await store.create_line(db_conn, world[who], name="X", profile_id=None, project_id=world["project"],
                                    model_id="m1", voice=VOICE, greeting=GREETING)
        assert e.value.status_code == status
        await _nothing_left_behind(db_conn)


async def test_a_non_member_admin_cannot_attach_a_project(db_conn, world):
    line = await _line(db_conn, world, project_id=None)
    with pytest.raises(HTTPException) as e:
        await store.attach(db_conn, world["admin"], line.id, project_id=world["other"], profile_id=None,
                           access="anyone")
    assert e.value.status_code == 404
    assert await project_role(db_conn, line.service_user_id, world["other"]) is None
    assert (await store.get_line(db_conn, line.id)).project_id is None


async def test_an_admin_who_is_a_maintainer_can_attach_and_move(db_conn, world):
    admin_id = world["admin"].user_id
    await seed.add_member(db_conn, world["project"], admin_id, "maintainer")
    await seed.add_member(db_conn, world["other"], admin_id, "maintainer")
    line = await _line(db_conn, world | {"owner": world["admin"]})
    assert await project_role(db_conn, line.service_user_id, world["project"]) == "reader"
    await store.detach(db_conn, world["admin"], line.id)
    await store.attach(db_conn, world["admin"], line.id, project_id=world["other"], profile_id=None, access="anyone")
    assert await project_role(db_conn, line.service_user_id, world["project"]) is None
    assert await project_role(db_conn, line.service_user_id, world["other"]) == "reader"


async def test_a_line_without_a_project_is_made_and_cannot_be_switched_on(db_conn, world):
    line = await _line(db_conn, world, project_id=None)
    assert line.project_id is None
    with pytest.raises(ValueError):
        await store.update_line(db_conn, world["owner"], line.id, enabled=True)
    assert (await store.get_line(db_conn, line.id)).enabled is False


async def test_update_changes_fields_budget_and_renames_the_user(db_conn, world):
    line = await _line(db_conn, world)
    new = await store.update_line(db_conn, world["owner"], line.id, name="Night desk", greeting="Hi",
                                  voice=LineVoice("chirp", "Aoede", "en-GB"), max_calls=3, daily_tokens=None,
                                  enabled=True)
    assert (new.name, new.greeting, new.max_calls, new.enabled, new.daily_tokens) == (
        "Night desk", "Hi", 3, True, None)
    assert new.voice == LineVoice("chirp", "Aoede", "en-GB")
    assert (await get_user(db_conn, line.service_user_id))["display_name"] == "Phone line: Night desk"
    with pytest.raises(TypeError):
        await store.update_line(db_conn, world["owner"], line.id, language="si")


async def test_detaching_then_attaching_moves_the_membership(db_conn, world):
    line = await _line(db_conn, world)
    await store.detach(db_conn, world["owner"], line.id)
    await store.attach(db_conn, world["owner"], line.id, project_id=world["other"], profile_id=None, access="anyone")
    assert await project_role(db_conn, line.service_user_id, world["project"]) is None
    assert await project_role(db_conn, line.service_user_id, world["other"]) == "reader"
    assert (await store.get_line(db_conn, line.id)).project_id == world["other"]


async def test_a_non_maintainer_cannot_attach_and_nothing_changes(db_conn, world):
    line = await _line(db_conn, world)
    with pytest.raises(HTTPException):
        await store.attach(db_conn, world["reader"], line.id, project_id=world["project"], profile_id=None,
                           access="verified")
    assert await project_role(db_conn, line.service_user_id, world["project"]) == "reader"
    assert (await store.get_line(db_conn, line.id)).access == "anyone"


async def test_detaching_removes_the_membership_and_switches_off(db_conn, world):
    line = await _line(db_conn, world)
    await store.update_line(db_conn, world["owner"], line.id, enabled=True)
    # a reader (no maintainer rights) may still shrink who can hear a project
    new = await store.detach(db_conn, world["reader"], line.id)
    assert (new.project_id, new.enabled) == (None, False)
    assert await project_role(db_conn, line.service_user_id, world["project"]) is None


async def test_delete_line_removes_user_chats_and_membership(db_conn, world):
    line = await _line(db_conn, world)
    for i in range(2):
        await store.open_call(db_conn, line, session_id=f"s{i}", now_ms=1_700_000_000_000 + i)
    await store.save_clips(db_conn, line.id, [_clip()])
    assert await store.delete_line(db_conn, world["owner"], line.id) == 2
    assert await store.get_line(db_conn, line.id) is None
    assert await get_user(db_conn, line.service_user_id) is None
    assert await _count(db_conn, "SELECT count(*) FROM chat_sessions WHERE id IN ('s0','s1')") == 0
    assert await _count(db_conn, "SELECT count(*) FROM phone_calls") == 0
    assert await _count(db_conn, "SELECT count(*) FROM phone_line_clips") == 0
    assert await project_role(db_conn, line.service_user_id, world["project"]) is None


async def test_clips_replace_the_whole_set_and_move_the_stamp(db_conn, world):
    line = await _line(db_conn, world)
    assert await store.clips_stamp(db_conn, line.id) is None
    assert await store.load_clips(db_conn, line.id) == []
    t1, t2 = datetime(2026, 11, 20, 10, tzinfo=timezone.utc), datetime(2026, 11, 20, 11, tzinfo=timezone.utc)
    await store.save_clips(db_conn, line.id, [_clip("filler", 1, at=t1), _clip("filler", 0, at=t1),
                                              _clip("busy", at=t1)])
    assert [(c.kind, c.ordinal) for c in await store.load_clips(db_conn, line.id)] == [
        ("busy", 0), ("filler", 0), ("filler", 1)]
    assert await store.clips_stamp(db_conn, line.id) == t1
    await store.save_clips(db_conn, line.id, [_clip("greeting", at=t2)])
    loaded = await store.load_clips(db_conn, line.id)
    assert loaded == [_clip("greeting", at=t2)] and isinstance(loaded[0].pcm, bytes)
    assert await store.clips_stamp(db_conn, line.id) == t2


async def test_open_call_marks_the_chat_phone(db_conn, world):
    line = await _line(db_conn, world)
    call_id = await store.open_call(db_conn, line, session_id="ph", now_ms=1)
    assert await _count(db_conn, "SELECT channel FROM chat_sessions WHERE id = 'ph'") == "phone"
    assert str(await _count(db_conn, "SELECT project_id FROM phone_calls WHERE id = %s", call_id)) == line.project_id


async def test_a_refused_call_names_the_project_it_came_in_on(db_conn, world):
    line = await _line(db_conn, world)
    call_id = await store.record_refused_call(db_conn, line, "closed")
    assert str(await _count(db_conn, "SELECT project_id FROM phone_calls WHERE id = %s", call_id)) == line.project_id


async def test_open_call_writes_the_greeting_first(db_conn, world):
    line = await _line(db_conn, world)
    call_id = await store.open_call(db_conn, line, session_id="call-1", now_ms=1_700_000_000_000)
    call = await store.get_call(db_conn, call_id)
    assert call["session_id"] == "call-1" and call["ended_at"] is None and call["turns"] == 0
    [first] = call["messages"]
    assert (first["role"], first["content"], first["status"]) == ("assistant", GREETING, "complete")
    assert first["id"].startswith("a-")
    cur = await db_conn.execute(
        "SELECT user_id, title, model, scope_project_id, active_turn_id FROM chat_sessions WHERE id = 'call-1'")
    owner, title, model, scope, active = await cur.fetchone()
    assert str(owner) == line.service_user_id and model == "m1" and str(scope) == world["project"]
    assert active is None
    assert title.startswith("Call 2023-11-")


async def test_call_title_uses_the_deployment_zone(db_conn, world, monkeypatch):
    from zoneinfo import ZoneInfo

    async def _zone(conn, env):
        return ZoneInfo("Asia/Colombo")
    monkeypatch.setattr(store, "deployment_zone", _zone)
    line = await _line(db_conn, world)
    # 2023-11-14 22:13:20 UTC is 03:43 the next day in Colombo (UTC+5:30)
    await store.open_call(db_conn, line, session_id="c", now_ms=1_700_000_000_000)
    assert await _count(db_conn, "SELECT title FROM chat_sessions WHERE id = 'c'") == "Call 2023-11-15 03:43"


async def test_close_call_records_the_end_and_keeps_the_first_reason(db_conn, world):
    line = await _line(db_conn, world)
    call_id = await store.open_call(db_conn, line, session_id="c", now_ms=1)
    stats = [{"turn": 1, "first_sound_ms": 900}]
    await store.close_call(db_conn, call_id, end_reason="caller", turns=1, stats=stats)
    await store.close_call(db_conn, call_id, end_reason="error", turns=9, stats=[])
    call = await store.get_call(db_conn, call_id)
    assert (call["end_reason"], call["turns"], call["stats"]) == ("caller", 1, stats)
    assert call["ended_at"] is not None


async def test_close_stale_calls_ends_only_old_open_calls(db_conn, world):
    line = await _line(db_conn, world)
    old = await store.open_call(db_conn, line, session_id="old", now_ms=1)
    new = await store.open_call(db_conn, line, session_id="new", now_ms=2)
    done = await store.open_call(db_conn, line, session_id="done", now_ms=3)
    hour_ago = datetime.now(timezone.utc) - timedelta(hours=1)
    await db_conn.execute("UPDATE phone_calls SET started_at = %s WHERE id IN (%s, %s)", (hour_ago, old, done))
    await store.close_call(db_conn, done, end_reason="caller", turns=0, stats=[])
    assert await store.close_stale_calls(db_conn, 600) == 1
    assert (await store.get_call(db_conn, old))["end_reason"] == "shutdown"
    assert (await store.get_call(db_conn, new))["ended_at"] is None
    assert (await store.get_call(db_conn, done))["end_reason"] == "caller"
    assert await store.close_stale_calls(db_conn, 600) == 0


async def test_a_refused_call_has_no_chat_and_ended_at_start(db_conn, world):
    line = await _line(db_conn, world)
    call_id = await store.record_refused_call(db_conn, line, "busy")
    call = await store.get_call(db_conn, call_id)
    assert (call["session_id"], call["end_reason"], call["turns"], call["messages"]) == (None, "busy", 0, [])
    assert call["ended_at"] == call["started_at"]
    await store.delete_call(db_conn, call_id)
    assert await store.get_call(db_conn, call_id) is None


async def test_list_calls_newest_first_and_limited(db_conn, world):
    line = await _line(db_conn, world)
    ids = [await store.open_call(db_conn, line, session_id=f"s{i}", now_ms=i) for i in range(3)]
    for i, cid in enumerate(ids):
        await db_conn.execute("UPDATE phone_calls SET started_at = %s WHERE id = %s",
                              (datetime(2026, 11, 20, 10, i, tzinfo=timezone.utc), cid))
    assert [c["id"] for c in await store.list_calls(db_conn, line.id)] == ids[::-1]
    assert [c["id"] for c in await store.list_calls(db_conn, line.id, limit=2)] == ids[:0:-1]
    assert await store.get_call(db_conn, "nope") is None


async def test_list_calls_keeps_only_the_asked_projects(db_conn, world):
    line = await _line(db_conn, world)
    here = await store.record_refused_call(db_conn, line, "busy")
    await store.detach(db_conn, world["owner"], line.id)
    await store.attach(db_conn, world["owner"], line.id, project_id=world["other"], profile_id=None, access="anyone")
    there = await store.record_refused_call(db_conn, await store.get_line(db_conn, line.id), "busy")
    assert {c["id"] for c in await store.list_calls(db_conn, line.id)} == {here, there}
    assert [c["id"] for c in await store.list_calls(db_conn, line.id, project_ids=[world["project"]])] == [here]
    assert await store.list_calls(db_conn, line.id, project_ids=[]) == []


async def test_live_call_exists_by_line_or_call(db_conn, world):
    line = await _line(db_conn, world)
    assert not await store.live_call_exists(db_conn, line_id=line.id)
    call_id = await store.open_call(db_conn, line, session_id="s-live", now_ms=1)
    assert await store.live_call_exists(db_conn, line_id=line.id)
    assert await store.live_call_exists(db_conn, call_id=call_id)
    await db_conn.execute("UPDATE phone_calls SET started_at = now() - interval '1 day' WHERE id = %s", (call_id,))
    assert not await store.live_call_exists(db_conn, line_id=line.id)      # left by a crash: not live
    await db_conn.execute("UPDATE phone_calls SET started_at = now(), ended_at = now() WHERE id = %s", (call_id,))
    assert not await store.live_call_exists(db_conn, call_id=call_id)


async def test_visible_lines_are_managed_or_on_my_maintained_projects(db_conn, world):
    managed = await _line(db_conn, world, name="Managed", project_id=None)
    on_project = await _line(db_conn, world, name="On project")
    await store.set_managers(db_conn, world["admin"], managed.id, [world["reader"].user_id])
    ids = lambda lines: {ln.id for ln in lines}   # noqa: E731
    assert ids(await store.visible_lines(db_conn, world["owner"].user_id, False)) == {on_project.id}
    assert ids(await store.visible_lines(db_conn, world["reader"].user_id, False)) == {managed.id}
    assert ids(await store.visible_lines(db_conn, world["admin"].user_id, True)) == {managed.id, on_project.id}
    assert ids(await store.visible_lines(db_conn, world["admin"].user_id, False)) == set()
    assert await store.manages_any_line(db_conn, world["reader"].user_id, False)
    assert not await store.manages_any_line(db_conn, world["owner"].user_id, False)
    assert await store.manages_any_line(db_conn, world["admin"].user_id, True)


async def test_delete_call_removes_its_chat_and_messages(db_conn, world):
    line = await _line(db_conn, world)
    call_id = await store.open_call(db_conn, line, session_id="gone", now_ms=1)
    await store.delete_call(db_conn, call_id)
    assert await store.get_call(db_conn, call_id) is None
    assert await _count(db_conn, "SELECT count(*) FROM chat_sessions WHERE id = 'gone'") == 0
    assert await _count(db_conn, "SELECT count(*) FROM chat_messages WHERE session_id = 'gone'") == 0


async def test_logs_hold_ids_not_the_greeting(db_conn, world, caplog):
    caplog.set_level(logging.INFO, logger="server.phone.store")
    line = await _line(db_conn, world)
    await store.open_call(db_conn, line, session_id="c", now_ms=1)
    assert caplog.records and GREETING not in caplog.text


async def test_open_line_models_are_the_models_a_call_could_reach(db_conn, world):
    # R17.1: the models the refresher keeps loaded. A line counts when it is on and its user is still a member of its
    # project (the gate's own first checks, so a line the gate closes holds no memory); each model once, in order.
    async def on(model, project=world["project"]):
        line = await _line(db_conn, world, model_id=model, project_id=project)
        return await store.update_line(db_conn, world["owner"], line.id, enabled=True)
    await on("ollama:qwen3:8b")
    await on("ollama:gemma4:e4b")
    await on("ollama:gemma4:e4b")
    await _line(db_conn, world, model_id="ollama:never-on")
    revoked = await on("ollama:revoked")
    await db_conn.execute("DELETE FROM project_members WHERE user_id = %s", (revoked.service_user_id,))
    await on("ollama:project-gone", project=world["other"])
    await db_conn.execute("DELETE FROM projects WHERE id = %s", (world["other"],))
    assert await store.open_line_models(db_conn) == ["ollama:gemma4:e4b", "ollama:qwen3:8b"]


# --- doors: attach, detach, extensions, managers (spec 5.5, 5.6) ---

async def _door(db_conn, w, **kw):
    return await _line(db_conn, w, project_id=None, **kw)


async def _person(db_conn, sub, status="active"):
    return await _user(db_conn, sub, status=status)


async def test_a_new_line_is_a_door_with_defaults(db_conn, world):
    line = await _door(db_conn, world)
    assert (line.project_id, line.profile_id, line.extension, line.access, line.attached_by, line.attached_at) == (
        None, None, None, "anyone", None, None)


async def test_attach_needs_a_maintainer_even_for_an_admin(db_conn, world):
    line = await _door(db_conn, world)
    with pytest.raises(HTTPException) as e:
        await store.attach(db_conn, world["admin"], line.id, project_id=world["project"], profile_id=None,
                           access="verified")
    assert e.value.status_code == 404
    assert (await store.get_line(db_conn, line.id)).project_id is None


async def test_attach_records_who_and_when_only_the_first_time(db_conn, world):
    line = await _door(db_conn, world)
    first = await store.attach(db_conn, world["owner"], line.id, project_id=world["project"], profile_id=None,
                               access="verified")
    assert (first.project_id, first.access, first.attached_by) == (world["project"], "verified",
                                                                   world["owner"].user_id)
    assert first.attached_at is not None
    await seed.add_member(db_conn, world["project"], world["admin"].user_id, "maintainer")
    again = await store.attach(db_conn, world["admin"], line.id, project_id=world["project"], profile_id=None,
                               access="anyone")
    assert again.access == "anyone"
    assert (again.attached_by, again.attached_at) == (first.attached_by, first.attached_at)


async def test_attach_refuses_a_line_on_another_project(db_conn, world):
    line = await _line(db_conn, world)
    with pytest.raises(store.LineTaken):
        await store.attach(db_conn, world["owner"], line.id, project_id=world["other"], profile_id=None,
                           access="anyone")
    assert not issubclass(store.LineTaken, ValueError)
    assert (await store.get_line(db_conn, line.id)).project_id == world["project"]


async def test_attach_again_restores_a_removed_membership(db_conn, world):
    line = await _line(db_conn, world)
    await db_conn.execute("DELETE FROM project_members WHERE user_id = %s", (line.service_user_id,))
    assert await project_role(db_conn, line.service_user_id, world["project"]) is None
    await store.attach(db_conn, world["owner"], line.id, project_id=world["project"], profile_id=None,
                       access="anyone")
    assert await project_role(db_conn, line.service_user_id, world["project"]) == "reader"


async def test_detach_switches_off_and_drops_the_membership(db_conn, world):
    line = await _line(db_conn, world, access="verified")
    await store.update_line(db_conn, world["owner"], line.id, enabled=True)
    gone = await store.detach(db_conn, world["owner"], line.id)
    assert (gone.project_id, gone.profile_id, gone.attached_by, gone.attached_at, gone.access, gone.enabled) == (
        None, None, None, None, "anyone", False)
    assert await project_role(db_conn, line.service_user_id, world["project"]) is None


async def test_update_line_refuses_project_changes(db_conn, world):
    line = await _line(db_conn, world)
    for field in ("project_id", "profile_id", "access"):
        with pytest.raises(TypeError):
            await store.update_line(db_conn, world["owner"], line.id, **{field: None})


async def test_an_extension_is_unique_and_can_be_cleared(db_conn, world):
    a = await _door(db_conn, world, extension=SNIPPET_EXTEN)
    b = await _door(db_conn, world, name="Second")
    with pytest.raises(store.ExtensionTaken) as e:
        await store.update_line(db_conn, world["owner"], b.id, extension=SNIPPET_EXTEN)
    assert e.value.extension == SNIPPET_EXTEN
    with pytest.raises(store.ExtensionTaken):
        async with db_conn.transaction():
            await _door(db_conn, world, name="Third", extension=SNIPPET_EXTEN)
    assert (await store.update_line(db_conn, world["owner"], b.id, extension=SNIPPET_EXTEN + "1")).extension == SNIPPET_EXTEN + "1"
    assert (await store.update_line(db_conn, world["owner"], a.id, extension=None)).extension is None


async def test_managers_must_be_active_people(db_conn, world):
    line = await _door(db_conn, world)
    pending = await _person(db_conn, "pending-one", status="pending")
    with pytest.raises(store.UnknownPerson):
        await store.set_managers(db_conn, world["admin"], line.id, [world["owner"].user_id, pending])
    with pytest.raises(store.UnknownPerson):   # a phone line's own user is not a person
        await store.set_managers(db_conn, world["admin"], line.id, [line.service_user_id])
    assert not issubclass(store.UnknownPerson, ValueError)
    assert (await store.list_managers(db_conn, [line.id]))[line.id] == []


async def test_set_managers_replaces_the_set_and_names_them(db_conn, world):
    line = await _door(db_conn, world)
    other = await _door(db_conn, world, name="Other door")
    jane = await _user(db_conn, "jane", first="Jane")
    await store.set_managers(db_conn, world["admin"], line.id, [jane, world["owner"].user_id])
    managers = await store.list_managers(db_conn, [line.id, other.id])
    assert {m["id"] for m in managers[line.id]} == {jane, world["owner"].user_id}
    assert "Jane" in {m["name"] for m in managers[line.id]} and managers[other.id] == []
    assert await store.managed_line_ids(db_conn, jane) == {line.id}
    await store.set_managers(db_conn, world["admin"], line.id, [jane])
    assert [m["id"] for m in (await store.list_managers(db_conn, [line.id]))[line.id]] == [jane]
    assert await store.managed_line_ids(db_conn, world["owner"].user_id) == set()
    await store.set_managers(db_conn, world["admin"], line.id, [])
    assert (await store.list_managers(db_conn, [line.id]))[line.id] == []


async def _verified_row(db_conn, world, line, *, chat="v-chat"):
    """A verified call as Task 10 will write it, seeded with raw SQL: the caller's own chat, and the row naming them."""
    caller = await _user(db_conn, "caller", first="Jane")
    call_id = await seed_verified_call(db_conn, line_id=line.id, project_id=line.project_id, caller_id=caller,
                                       chat=chat)
    return call_id, caller


async def test_a_verified_rows_words_stay_with_the_caller(db_conn, world):
    line = await _line(db_conn, world)
    call_id, caller = await _verified_row(db_conn, world, line)
    call = await store.get_call(db_conn, call_id)
    assert call["messages"] == [] and call["caller"] == {"id": caller, "name": "Jane"}
    assert call["caller_user_id"] == caller and call["project_id"] == world["project"]
    await store.delete_call(db_conn, call_id)
    assert await store.get_call(db_conn, call_id) is None
    assert await _count(db_conn, "SELECT count(*) FROM chat_sessions WHERE id = 'v-chat'") == 1
    assert await _count(db_conn, "SELECT count(*) FROM chat_messages WHERE session_id = 'v-chat'") == 1


async def test_deleting_the_callers_chat_keeps_the_row(db_conn, world):
    line = await _line(db_conn, world)
    call_id, _ = await _verified_row(db_conn, world, line)
    await db_conn.execute("DELETE FROM chat_sessions WHERE id = 'v-chat'")
    call = await store.get_call(db_conn, call_id)
    assert call["session_id"] is None and call["messages"] == []


async def test_deleting_a_line_keeps_a_verified_callers_chat(db_conn, world):
    line = await _line(db_conn, world)
    await _verified_row(db_conn, world, line)
    assert await store.delete_line(db_conn, world["owner"], line.id) == 0
    assert await _count(db_conn, "SELECT channel FROM chat_sessions WHERE id = 'v-chat'") == "phone"
    assert await _count(db_conn, "SELECT count(*) FROM phone_calls") == 0


# --- a verified call's row and chat (Task 10) ---

async def test_start_call_writes_the_row_only(db_conn, world):
    # At keypad start: the row, on the line's project, in progress, with no chat and no caller yet.
    line = await _line(db_conn, world, access="verified")
    call_id = await store.start_call(db_conn, line)
    call = await store.get_call(db_conn, call_id)
    assert (call["session_id"], call["caller_user_id"], call["ended_at"], call["end_reason"], call["turns"]) == (
        None, None, None, None, 0)
    assert call["project_id"] == world["project"] and call["in_progress"] is True
    assert await store.live_call_exists(db_conn, line_id=line.id)        # the delete-line guard sees it
    assert await _count(db_conn, "SELECT count(*) FROM chat_sessions") == 0


async def test_open_call_for_a_verified_caller_makes_the_chat_theirs(db_conn, world):
    line = await _line(db_conn, world, access="verified")
    caller = await _user(db_conn, "caller")
    call_id = await store.start_call(db_conn, line)
    assert await store.open_call(db_conn, line, session_id="vc", now_ms=1_700_000_000_000, call_id=call_id,
                                 caller_user_id=caller) == call_id
    cur = await db_conn.execute("SELECT user_id::text, title, title_source, channel, scope_project_id::text, model, "
                                "active_turn_id FROM chat_sessions WHERE id = 'vc'")
    assert await cur.fetchone() == (caller, "Phone call · Front desk", "person", "phone", world["project"], "m1",
                                    None)
    cur = await db_conn.execute("SELECT role, content, status FROM chat_messages WHERE session_id = 'vc'")
    assert await cur.fetchall() == [("assistant", GREETING, "complete")]          # the greeting is its first message
    call = await store.get_call(db_conn, call_id)
    assert (call["session_id"], call["caller_user_id"], call["project_id"]) == ("vc", caller, world["project"])
    assert call["messages"] == []                                   # the words are the caller's (spec 5.6)
    assert await _count(db_conn, "SELECT count(*) FROM phone_calls") == 1        # the same row, not a second one


async def test_open_call_on_a_row_that_is_gone_leaves_no_chat(db_conn, world):
    # The row went (its line was deleted) while the caller keyed in: nothing is written, so no chat is left behind.
    line = await _line(db_conn, world, access="verified")
    caller = await _user(db_conn, "caller")
    with pytest.raises(LookupError):
        async with db_conn.transaction():
            await store.open_call(db_conn, line, session_id="lost", now_ms=1,
                                  call_id="00000000-0000-4000-8000-000000000000", caller_user_id=caller)
    assert await _count(db_conn, "SELECT count(*) FROM chat_sessions WHERE id = 'lost'") == 0


async def test_open_call_on_a_verified_row_with_no_caller_writes_nothing(db_conn, world):
    # A verified call's chat is its caller's. With no caller it is refused before any write: never the line's own
    # user's chat, which the call would then run (and be charged) as.
    line = await _line(db_conn, world, access="verified")
    call_id = await store.start_call(db_conn, line)
    with pytest.raises(ValueError):
        async with db_conn.transaction():
            await store.open_call(db_conn, line, session_id="no-one", now_ms=1, call_id=call_id, caller_user_id=None)
    assert await _count(db_conn, "SELECT count(*) FROM chat_sessions") == 0
    call = await store.get_call(db_conn, call_id)
    assert (call["session_id"], call["caller_user_id"]) == (None, None)


async def test_restore_access_on_a_detached_line_refuses_and_stays_detached(db_conn, world):
    line = await _line(db_conn, world)
    await store.detach(db_conn, world["owner"], line.id)
    with pytest.raises(ValueError):
        await store.restore_access(db_conn, world["owner"], line.id)
    assert (await store.get_line(db_conn, line.id)).project_id is None
    assert await project_role(db_conn, line.service_user_id, world["project"]) is None
