"""The people's API for phone lines (/v1/phone; spec 5.1, 5.6, 5.9; Task 3): what a line's managers and a project's
maintainers may do, and what each may see.

Like the admin API's tests, every route runs on the test's own rolled-back connection through the router's connection
seam, which counts what is held: a voice render must find nothing held. The voice is a fake; no request reaches
Kokoro, Google or a model provider. The fixtures that stand in for those (`conns`, `router`, `renders`,
`failing_render`, the autouse environment) are the admin API's own."""
import uuid

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport

from server import chat_voice
from server.auth import deps
from server.phone import clips, store
from server.phone.store import LineVoice
from server.routers import phone, phone_admin
from server.services import profile_library
from server.tests import seed
from server.tests.phone_fixtures import seed_verified_call
from server.tests.test_auth_router import _app, _get
from server.tests.test_phone_admin_api import (  # noqa: F401  (fixtures the admin API's tests define)
    GREETING, T0, _call, _environment, conns, failing_render, renders, router)
from server.tests.test_project_members import _p, _user

pytestmark = pytest.mark.asyncio

STRANGER = "6f1c2a00-0000-4000-8000-0000000000bb"      # no such line, call or project
URL = "/v1/phone"


@pytest.fixture
async def world(db_conn):
    """Project A (owned by `owner`; P maintains it, R reads it, M, who manages lines, reads it) and project B (owned by
    `b_owner`, maintained by `b_maint`). `admin` is a member of neither; `loner` of nothing and manages one line."""
    names = ("admin", "owner", "m", "p", "r", "loner", "b_owner", "b_maint")
    ids = {n: await _user(db_conn, f"pp-{n}", first=n.title()) for n in names}
    a = await seed.make_project(db_conn, ids["owner"], "Project A",
                                members=[(ids["p"], "maintainer"), (ids["r"], "reader"), (ids["m"], "reader")])
    b = await seed.make_project(db_conn, ids["b_owner"], "Project B", members=[(ids["b_maint"], "maintainer")])
    out = {n: _p(ids[n], admin=(n == "admin")) for n in names}
    return {**out, "ids": ids, "A": a, "B": b}


async def make_line(db_conn, world, *, name="Front desk", managers=(), project=None, access="anyone",
                    clips_for=None, engine="kokoro"):
    """A line through the store: its managers, optionally attached (by the project's owner), with a full set of
    clips unless `clips_for` says which kinds to keep."""
    voice = LineVoice("kokoro", "af_heart", None) if engine == "kokoro" else LineVoice("chirp", "Aoede", "en-GB")
    line = await store.create_line(db_conn, world["admin"], name=name, model_id="ollama:m1", voice=voice,
                                   greeting=GREETING)
    await store.set_managers(db_conn, world["admin"], line.id, [world["ids"][m] for m in managers])
    if project is not None:
        owner = world["owner"] if project == world["A"] else world["b_owner"]
        line = await store.attach(db_conn, owner, line.id, project_id=project, profile_id=None, access=access)
    rendered = await clips.render_clips(line)
    keep = clips_for if clips_for is not None else {c.kind for c in rendered}
    await store.save_clips(db_conn, line.id, [c for c in rendered if c.kind in keep])
    return line


@pytest.fixture
async def as_user(conns):
    """`as_user(principal)`: a client for the people's router signed in as them."""
    opened = []

    def make(principal):
        app = FastAPI()
        app.dependency_overrides[deps.get_current_user] = lambda: principal
        app.dependency_overrides[phone_admin.phone_conn] = lambda: conns
        app.include_router(phone.router)
        client = httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://t")
        opened.append(client)
        return client
    yield make
    for client in opened:
        await client.aclose()


@pytest.fixture
async def phase1_line(db_conn, world):
    """A line as phase 1 made it: on project A, with the greeting and the defaults but none of the keypad clips."""
    old = {c for c in clips.DEFAULT_CLIP_TEXTS} - set(clips.VERIFIED_KINDS) | {"greeting"}
    return await make_line(db_conn, world, managers=["m"], project=world["A"], clips_for=old)


@pytest.fixture
async def live_call(db_conn, phase1_line):
    """A call in progress on the line: opened and not yet closed."""
    return await store.open_call(db_conn, phase1_line, session_id="s-live", now_ms=T0)


@pytest.fixture
async def verified_row(db_conn, world):
    """A finished verified call on project A (line `Front desk`), made by the user `caller`."""
    line = await make_line(db_conn, world, managers=["m"], project=world["A"])
    caller = await _user(db_conn, "pp-caller", first="Jane")
    return await seed_verified_call(db_conn, line_id=line.id, project_id=world["A"], caller_id=caller)


def refusal(r, status, reason):
    assert r.status_code == status, r.text
    assert r.json()["detail"]["reason"] == reason
    return r.json()["detail"]


# --- the clips ---

async def test_the_keypad_clips_say_what_the_spec_says():
    assert {k: clips.DEFAULT_CLIP_TEXTS[k] for k in clips.VERIFIED_KINDS} == {
        "ask_id": ["To verify your identity, please key in your phone ID, then hash."], "ask_pin": ["Now your PIN, then hash."],
        "not_matched": ["That didn't match. Please try again."],
        "verified": ["Hello! How can I help?"]}


# --- the list ---

async def test_lines_lists_what_i_manage_and_what_my_projects_are_on(as_user, db_conn, world):
    free = await make_line(db_conn, world, name="Free", managers=["m"])
    on_a = await make_line(db_conn, world, name="On A", project=world["A"])
    on_b = await make_line(db_conn, world, name="On B", managers=["m"], project=world["B"])
    got = (await as_user(world["m"]).get(f"{URL}/lines")).json()
    assert {ln["id"]: ln["can"] for ln in got} == {   # (a test's lines share one created_at, so no order)
        free.id: {"manage": True, "attach": True, "changeAttachment": False, "detach": False},
        on_b.id: {"manage": True, "attach": False, "changeAttachment": False, "detach": True}}
    assert all("snippet" not in ln for ln in got)
    # P maintains A: sees the line on A, may change its attachment and take it off, but doesn't manage it
    [mine] = (await as_user(world["p"]).get(f"{URL}/lines")).json()
    assert mine["id"] == on_a.id and mine["can"] == {"manage": False, "attach": False, "changeAttachment": True,
                                                     "detach": True}
    assert (await as_user(world["r"]).get(f"{URL}/lines")).json() == []         # a reader sees nothing
    assert len((await as_user(world["admin"]).get(f"{URL}/lines")).json()) == 3  # an admin manages every line


# --- a manager's edits ---

async def test_a_manager_edits_the_welcome_and_limits_not_the_model(as_user, db_conn, world, renders):
    line = await make_line(db_conn, world, managers=["m"], project=world["A"])
    url = f"{URL}/lines/{line.id}"
    m = as_user(world["m"])
    assert (await m.patch(url, json={"model": "other"})).status_code == 422
    assert (await m.patch(url, json={"name": "Other"})).status_code == 422
    assert (await m.patch(url, json={"greeting": None})).status_code == 422
    before = len(renders)
    r = await m.patch(url, json={"greeting": "Hi", "maxCallS": 300, "maxCalls": 3})
    assert r.status_code == 200, r.text
    assert (r.json()["greeting"], r.json()["maxCallS"], r.json()["maxCalls"], r.json()["model"]) == (
        "Hi", 300, 3, "ollama:m1")
    assert len(renders) - before == 1 + sum(len(t) for t in clips.DEFAULT_CLIP_TEXTS.values())   # all re-rendered
    assert [c.text for c in await store.load_clips(db_conn, line.id) if c.kind == "greeting"] == ["Hi"]
    # a change that touches neither the welcome nor the voice records nothing
    before = len(renders)
    assert (await m.patch(url, json={"maxCalls": 2})).status_code == 200
    assert len(renders) == before


async def test_a_manager_stays_within_the_admins_engine(as_user, db_conn, world):
    line = await make_line(db_conn, world, managers=["m"], project=world["A"])          # a kokoro line
    m = as_user(world["m"])
    refusal(await m.patch(f"{URL}/lines/{line.id}", json={"voice": {"voice": "Aoede", "accent": None}}),
            422, "unknown_voice")
    refusal(await m.patch(f"{URL}/lines/{line.id}", json={"voice": {"voice": "ef_dora", "accent": None}}),
            422, "unknown_voice")                                     # Spanish: not a line's voice
    assert (await m.patch(f"{URL}/lines/{line.id}", json={"voice": {"engine": "chirp", "voice": "Aoede"}})
            ).status_code == 422                                      # the engine isn't theirs to name
    r = await m.patch(f"{URL}/lines/{line.id}", json={"voice": {"voice": "bf_emma", "accent": "en-GB"}})
    assert r.status_code == 200 and r.json()["voice"] == {"engine": "kokoro", "voice": "bf_emma", "accent": None}
    assert (await store.get_line(db_conn, line.id)).voice == LineVoice("kokoro", "bf_emma", None)


async def test_a_non_manager_cannot_patch(as_user, db_conn, world):
    line = await make_line(db_conn, world, managers=["m"], project=world["A"])
    url = f"{URL}/lines/{line.id}"
    refusal(await as_user(world["p"]).patch(url, json={"greeting": "Hi"}), 403, "not_manager")   # sees it, may not
    assert (await as_user(world["r"]).patch(url, json={"greeting": "Hi"})).status_code == 404    # doesn't see it
    assert (await as_user(world["m"]).patch(f"{URL}/lines/{STRANGER}", json={"greeting": "Hi"})).status_code == 404
    assert (await store.get_line(db_conn, line.id)).greeting == GREETING


async def test_a_manager_cannot_switch_on_a_free_line(as_user, db_conn, world):
    line = await make_line(db_conn, world, managers=["m"])
    refusal(await as_user(world["m"]).patch(f"{URL}/lines/{line.id}", json={"enabled": True}), 422, "no_project")


async def test_a_manager_hears_the_welcome_and_lists_the_voices(as_user, db_conn, world):
    line = await make_line(db_conn, world, managers=["m"], project=world["A"])
    m = as_user(world["m"])
    r = await m.get(f"{URL}/lines/{line.id}/clips/greeting")
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav" and r.content[:4] == b"RIFF"
    got = (await m.get(f"{URL}/lines/{line.id}/voices")).json()
    assert got == {"engine": "kokoro", "label": chat_voice.LABELS["kokoro"], "voices": ["af_heart", "bf_emma"]}
    chirp = await make_line(db_conn, world, name="Chirp", managers=["m"], engine="chirp")
    assert "accents" in (await m.get(f"{URL}/lines/{chirp.id}/voices")).json()
    p = as_user(world["p"])
    refusal(await p.get(f"{URL}/lines/{line.id}/clips/greeting"), 403, "not_manager")
    refusal(await p.get(f"{URL}/lines/{line.id}/voices"), 403, "not_manager")


# --- the project on a line ---

async def test_attach_needs_manager_and_maintainer(as_user, db_conn, world):
    line = await make_line(db_conn, world, managers=["m"])
    body = {"projectId": world["A"], "profileId": None, "access": "anyone"}
    url = f"{URL}/lines/{line.id}/attachment"
    assert (await as_user(world["m"]).put(url, json=body)).status_code == 403      # a manager, only a reader of A
    refusal(await as_user(world["p"]).put(url, json=body), 403, "not_manager")      # maintains A, doesn't manage it
    assert (await store.get_line(db_conn, line.id)).project_id is None
    await db_conn.execute("UPDATE project_members SET role = 'maintainer' WHERE project_id = %s AND user_id = %s",
                          (world["A"], world["ids"]["m"]))
    r = await as_user(world["m"]).put(url, json=body)
    assert r.status_code == 200, r.text
    assert r.json()["project"] == {"id": world["A"], "name": "Project A"}
    assert r.json()["attachedBy"]["id"] == world["ids"]["m"] and r.json()["access"] == "anyone"
    assert r.json()["projectAccess"] is True                     # the line's user joined the project
    assert (await as_user(world["m"]).get(f"{URL}/lines")).json()[0]["can"]["changeAttachment"] is True


async def test_no_people_response_carries_the_dialplan_snippet(as_user, db_conn, world, renders):
    """The snippet is the admin's plumbing: a manager's PATCH, a maintainer's PUT and DELETE of the attachment, and the
    list all answer without it."""
    line = await make_line(db_conn, world, managers=["m"], project=world["A"])
    free = await make_line(db_conn, world, name="Free desk", managers=["m"])
    assert "snippet" not in (await as_user(world["m"]).patch(f"{URL}/lines/{line.id}", json={"maxCalls": 3})).json()
    body = {"projectId": world["A"], "profileId": None, "access": "verified"}
    assert "snippet" not in (await as_user(world["p"]).put(f"{URL}/lines/{line.id}/attachment", json=body)).json()
    assert "snippet" not in (await as_user(world["p"]).delete(f"{URL}/lines/{line.id}/attachment")).json()
    await db_conn.execute("UPDATE project_members SET role = 'maintainer' WHERE project_id = %s AND user_id = %s",
                          (world["A"], world["ids"]["m"]))
    body["access"] = "anyone"
    assert "snippet" not in (await as_user(world["m"]).put(f"{URL}/lines/{free.id}/attachment", json=body)).json()
    assert all("snippet" not in v for v in (await as_user(world["m"]).get(f"{URL}/lines")).json())


async def test_an_attach_to_a_project_i_cannot_see_is_404(as_user, db_conn, world):
    line = await make_line(db_conn, world, managers=["m"])
    body = {"projectId": world["B"], "profileId": None, "access": "anyone"}
    assert (await as_user(world["m"]).put(f"{URL}/lines/{line.id}/attachment", json=body)).status_code == 404
    assert (await as_user(world["m"]).put(f"{URL}/lines/{STRANGER}/attachment", json=body)).status_code == 404
    body = {"projectId": STRANGER, "profileId": None, "access": "anyone"}
    assert (await as_user(world["m"]).put(f"{URL}/lines/{line.id}/attachment", json=body)).status_code == 404


async def test_an_admin_follows_the_same_rule(as_user, db_conn, world):
    line = await make_line(db_conn, world)
    body = {"projectId": world["A"], "profileId": None, "access": "anyone"}
    admin = as_user(world["admin"])
    assert (await admin.put(f"{URL}/lines/{line.id}/attachment", json=body)).status_code == 404   # not in A
    assert (await store.get_line(db_conn, line.id)).project_id is None
    await seed.add_member(db_conn, world["A"], world["ids"]["admin"], "maintainer")
    assert (await admin.put(f"{URL}/lines/{line.id}/attachment", json=body)).status_code == 200


async def test_a_maintainer_changes_access_without_managing(as_user, db_conn, world):
    line = await make_line(db_conn, world, project=world["A"])
    profile = await profile_library.create_profile(db_conn, name="Hotel", description="", text="You help guests.",
                                                   updated_by=None)
    body = {"projectId": world["A"], "profileId": profile.id, "access": "verified"}
    r = await as_user(world["p"]).put(f"{URL}/lines/{line.id}/attachment", json=body)
    assert r.status_code == 200, r.text
    assert (r.json()["access"], r.json()["profile"]["id"]) == ("verified", profile.id)
    assert r.json()["attachedBy"]["id"] == world["ids"]["owner"]          # who attached it first stays
    # a reader of A can't see the line at all (R22b): 404, not a hint that it exists
    assert (await as_user(world["r"]).put(f"{URL}/lines/{line.id}/attachment", json=body)).status_code == 404


async def test_another_projects_line_is_taken(as_user, db_conn, world):
    line = await make_line(db_conn, world, managers=["m"], project=world["B"])
    await db_conn.execute("UPDATE project_members SET role = 'maintainer' WHERE project_id = %s AND user_id = %s",
                          (world["A"], world["ids"]["m"]))
    body = {"projectId": world["A"], "profileId": None, "access": "anyone"}
    refusal(await as_user(world["m"]).put(f"{URL}/lines/{line.id}/attachment", json=body), 409, "line_taken")
    assert (await store.get_line(db_conn, line.id)).project_id == world["B"]


async def test_the_profile_must_exist_and_be_on(as_user, db_conn, world):
    line = await make_line(db_conn, world, project=world["A"])
    url = f"{URL}/lines/{line.id}/attachment"
    p = as_user(world["p"])
    body = {"projectId": world["A"], "profileId": str(uuid.uuid4()), "access": "anyone"}
    refusal(await p.put(url, json=body), 422, "unknown_profile")
    await profile_library.create_profile(db_conn, name="Default", description="", text="z", updated_by=None)
    first = await profile_library.create_profile(db_conn, name="First", description="", text="x", updated_by=None)
    second = await profile_library.create_profile(db_conn, name="Second", description="", text="y", updated_by=None)
    await db_conn.execute("UPDATE assistant_profiles SET enabled = FALSE WHERE id = %s", (second.id,))
    refusal(await p.put(url, json={**body, "profileId": second.id}), 422, "unknown_profile")
    assert (await p.put(url, json={**body, "profileId": first.id})).status_code == 200
    # R18: the profile the line already has stays, even after it was switched off
    await db_conn.execute("UPDATE assistant_profiles SET enabled = FALSE WHERE id = %s", (first.id,))
    r = await p.put(url, json={**body, "profileId": first.id, "access": "verified"})
    assert r.status_code == 200 and r.json()["access"] == "verified"


async def test_verified_renders_the_keypad_clips_first(as_user, db_conn, world, renders, phase1_line):
    assert not set(clips.VERIFIED_KINDS) & await store.clip_kinds(db_conn, phase1_line.id)
    body = {"projectId": world["A"], "profileId": None, "access": "verified"}
    r = await as_user(world["p"]).put(f"{URL}/lines/{phase1_line.id}/attachment", json=body)
    assert r.status_code == 200, r.text            # the render itself checks that no connection was held
    assert r.json()["access"] == "verified"
    assert set(clips.VERIFIED_KINDS) <= await store.clip_kinds(db_conn, phase1_line.id)
    spoken = {text for text, _ in renders}
    assert {t[0] for k, t in clips.DEFAULT_CLIP_TEXTS.items() if k in clips.VERIFIED_KINDS} <= spoken
    # a line that has them renders nothing again
    before = len(renders)
    assert (await as_user(world["p"]).put(f"{URL}/lines/{phase1_line.id}/attachment", json=body)).status_code == 200
    assert len(renders) == before


async def test_verified_render_failure_saves_nothing(as_user, db_conn, world, phase1_line, failing_render):
    body = {"projectId": world["A"], "profileId": None, "access": "verified"}
    r = await as_user(world["p"]).put(f"{URL}/lines/{phase1_line.id}/attachment", json=body)
    refusal(r, 502, "voice_failed")
    assert (await store.get_line(db_conn, phase1_line.id)).access == "anyone"
    assert not set(clips.VERIFIED_KINDS) & await store.clip_kinds(db_conn, phase1_line.id)
    # access "anyone" needs no keypad clips, so the same line still saves
    assert (await as_user(world["p"]).put(f"{URL}/lines/{phase1_line.id}/attachment",
                                          json={**body, "access": "anyone"})).status_code == 200


async def test_detach_while_a_call_is_live_is_409(as_user, db_conn, world, phase1_line, live_call):
    url = f"{URL}/lines/{phase1_line.id}/attachment"
    refusal(await as_user(world["m"]).delete(url), 409, "call_in_progress")
    assert (await store.get_line(db_conn, phase1_line.id)).project_id == world["A"]
    await store.close_call(db_conn, live_call, end_reason="caller", turns=0, stats=[])
    r = await as_user(world["p"]).delete(url)                       # a maintainer of the project may, too
    assert r.status_code == 200 and r.json()["project"] is None and r.json()["enabled"] is False
    assert (await as_user(world["r"]).delete(url)).status_code == 404


# --- calls ---

async def test_call_rows_follow_the_calls_project(as_user, db_conn, world):
    line = await make_line(db_conn, world, managers=["m"], project=world["A"])
    call_id = await _call(db_conn, line.id, "s-a-call")
    await store.detach(db_conn, world["owner"], line.id)
    await store.attach(db_conn, world["b_owner"], line.id, project_id=world["B"], profile_id=None, access="anyone")
    b_call = await _call(db_conn, line.id, "s-b-call")
    url = f"{URL}/lines/{line.id}/calls"
    # P maintains A, whose call this was: the line is on B now, but the row is P's to see
    assert [c["id"] for c in (await as_user(world["p"]).get(url)).json()] == [call_id]
    assert (await as_user(world["p"]).get(f"{URL}/calls/{call_id}")).status_code == 200
    # B's maintainer sees B's call, and not A's
    assert [c["id"] for c in (await as_user(world["b_maint"]).get(url)).json()] == [b_call]
    assert (await as_user(world["b_maint"]).get(f"{URL}/calls/{call_id}")).status_code == 404
    # the manager sees every row
    assert {c["id"] for c in (await as_user(world["m"]).get(url)).json()} == {call_id, b_call}
    # a reader of A has no say over A's calls, and can't tell the line exists
    assert (await as_user(world["r"]).get(url)).status_code == 404
    assert (await as_user(world["r"]).get(f"{URL}/calls/{call_id}")).status_code == 404
    assert (await as_user(world["m"]).get(f"{URL}/lines/{STRANGER}/calls")).status_code == 404
    assert (await as_user(world["m"]).get(f"{URL}/calls/{STRANGER}")).status_code == 404


async def test_anonymous_words_for_maintainers_and_member_managers(as_user, db_conn, world):
    line = await make_line(db_conn, world, managers=["m", "loner"], project=world["A"])
    call_id = await _call(db_conn, line.id, "s-words")
    for who in ("p", "m", "admin"):      # a maintainer; a manager who is a member of A; an admin
        r = await as_user(world[who]).get(f"{URL}/calls/{call_id}")
        assert r.status_code == 200 and r.json()["transcript"] is True, who
        assert [m["content"] for m in r.json()["messages"]][1:] == ["When do you open?", "We open at nine."], who
    # a manager who isn't in A sees the row, not the words (R17: and `transcript` says so)
    r = await as_user(world["loner"]).get(f"{URL}/calls/{call_id}")
    assert r.status_code == 200 and r.json()["messages"] == [] and r.json()["transcript"] is False
    [row] = (await as_user(world["loner"]).get(f"{URL}/lines/{line.id}/calls")).json()
    assert row["id"] == call_id and row["transcript"] is False
    [row] = (await as_user(world["p"]).get(f"{URL}/lines/{line.id}/calls")).json()
    assert row["transcript"] is True


async def test_verified_words_for_nobody_here(as_user, db_conn, world, verified_row):
    for who in ("admin", "m", "p"):
        r = await as_user(world[who]).get(f"{URL}/calls/{verified_row}")
        assert r.status_code == 200, who
        assert r.json()["messages"] == [] and r.json()["transcript"] is False, who
        assert r.json()["caller"]["name"] == "Jane", who
    line_id = (await store.get_call(db_conn, verified_row))["line_id"]
    [row] = (await as_user(world["admin"]).get(f"{URL}/lines/{line_id}/calls")).json()
    assert row["transcript"] is False and row["caller"]["name"] == "Jane"


async def test_a_manager_deletes_a_call_a_maintainer_cannot(as_user, db_conn, world, verified_row):
    line_id = (await store.get_call(db_conn, verified_row))["line_id"]
    anonymous = await _call(db_conn, line_id, "s-del")
    refusal(await as_user(world["p"]).delete(f"{URL}/calls/{anonymous}"), 403, "not_manager")
    assert (await as_user(world["r"]).delete(f"{URL}/calls/{anonymous}")).status_code == 404
    r = await as_user(world["m"]).delete(f"{URL}/calls/{anonymous}")
    assert r.status_code == 200 and r.json() == {"transcripts": 1}
    r = await as_user(world["m"]).delete(f"{URL}/calls/{verified_row}")
    assert r.status_code == 200 and r.json() == {"transcripts": 0}
    assert await store.get_call(db_conn, verified_row) is None
    cur = await db_conn.execute("SELECT count(*) FROM chat_sessions WHERE id = 'v-chat'")
    assert (await cur.fetchone())[0] == 1                       # the caller's own chat stays


async def test_a_live_call_is_not_deleted(as_user, db_conn, world, phase1_line, live_call):
    refusal(await as_user(world["m"]).delete(f"{URL}/calls/{live_call}"), 409, "call_in_progress")
    assert await store.get_call(db_conn, live_call) is not None


# --- /v1/auth/me ---

async def test_me_says_manages_lines(db_conn, world):
    async def asks(principal):
        return (await _get(_app(db_conn, principal=principal), "/v1/auth/me")).json()["manages_lines"]

    assert await asks(world["admin"]) is False                    # an admin, and there is no line yet
    await make_line(db_conn, world, managers=["m"])
    assert await asks(world["admin"]) is True
    assert await asks(world["m"]) is True
    assert await asks(world["p"]) is False                        # a maintainer sees lines on their project, not a page


# --- fix round 1 ---

async def test_a_token_without_reader_is_refused_everywhere(as_user, db_conn, world, verified_row):
    """A scoped token that lost `reader` (read_aloud, chat) is refused on a read route and on a write route, even for
    a line's manager: it can't do through here what the project routes refuse it."""
    line_id = (await store.get_call(db_conn, verified_row))["line_id"]
    token = deps.Principal(user_id=world["ids"]["m"], email="m@x.io", role="member", capabilities=frozenset({"chat"}),
                           scopes=frozenset({"chat"}))
    c = as_user(token)
    assert (await c.get(f"{URL}/lines")).status_code == 403
    assert (await c.get(f"{URL}/calls/{verified_row}")).status_code == 403
    assert (await c.patch(f"{URL}/lines/{line_id}", json={"enabled": True})).status_code == 403
    body = {"projectId": world["A"], "profileId": None, "access": "anyone"}
    assert (await c.put(f"{URL}/lines/{line_id}/attachment", json=body)).status_code == 403
    assert (await c.delete(f"{URL}/lines/{line_id}/attachment")).status_code == 403
    assert (await c.delete(f"{URL}/calls/{verified_row}")).status_code == 403


async def test_the_words_follow_the_calls_project_after_the_line_moves(as_user, db_conn, world):
    line = await make_line(db_conn, world, managers=["m", "loner"], project=world["A"])
    await seed.add_member(db_conn, world["B"], world["ids"]["loner"], "reader")    # a manager in B only
    call_id = await _call(db_conn, line.id, "s-moved")
    await store.detach(db_conn, world["owner"], line.id)
    await store.attach(db_conn, world["b_owner"], line.id, project_id=world["B"], profile_id=None, access="anyone")
    loner = as_user(world["loner"])
    got = (await loner.get(f"{URL}/calls/{call_id}")).json()       # a manager sees A's row, not A's words
    assert got["messages"] == [] and got["transcript"] is False
    [row] = (await loner.get(f"{URL}/lines/{line.id}/calls")).json()
    assert row["transcript"] is False
    got = (await as_user(world["p"]).get(f"{URL}/calls/{call_id}")).json()    # A's maintainer still reads them
    assert got["transcript"] is True and len(got["messages"]) == 3


async def test_a_line_i_cannot_see_is_404_whatever_i_ask(as_user, db_conn, world):
    on_a = await make_line(db_conn, world, managers=["m"], project=world["A"])
    body = {"projectId": world["B"], "profileId": None, "access": "anyone"}
    # B's maintainer is no manager of the line and has no role in A: the line isn't theirs to know about (R22b)
    b = as_user(world["b_maint"])
    assert (await b.put(f"{URL}/lines/{on_a.id}/attachment", json=body)).status_code == 404
    assert (await b.delete(f"{URL}/lines/{on_a.id}/attachment")).status_code == 404
    assert (await b.patch(f"{URL}/lines/{on_a.id}", json={"maxCalls": 3})).status_code == 404
    assert (await b.get(f"{URL}/lines/{on_a.id}/voices")).status_code == 404
    # a manager of a line on another project still learns that it is taken
    on_b = await make_line(db_conn, world, name="On B", managers=["m"], project=world["B"])
    await db_conn.execute("UPDATE project_members SET role = 'maintainer' WHERE project_id = %s AND user_id = %s",
                          (world["A"], world["ids"]["m"]))
    refusal(await as_user(world["m"]).put(f"{URL}/lines/{on_b.id}/attachment", json={**body, "projectId": world["A"]}),
            409, "line_taken")


async def test_many_to_many_requires_both_roles(as_user, db_conn, world):
    manager = as_user(world["p"])
    await db_conn.execute("UPDATE users SET capabilities = '{reader,chat}' WHERE id = %s", (world["ids"]["m"],))
    await seed.add_member(db_conn, world["B"], world["ids"]["p"], "maintainer")
    lines = [await make_line(db_conn, world, managers=["m", "p"]) for _ in range(2)]
    for line in lines:
        path = f"{URL}/lines/{line.id}"
        assert (await manager.patch(path, json={"routing": "assigned"})).status_code == 200
        assert (await manager.patch(path, json={"enabled": True})).status_code == 422
        for project in ("A", "B"):
            url = f"{path}/projects/{world[project]}"
            assert (await manager.put(url)).status_code == 200
            assert (await manager.put(url)).status_code == 200
        assert (await manager.patch(path, json={"enabled": True})).status_code == 200
        assert (await manager.patch(path, json={"routing": "general"})).status_code == 422
        url = f"{path}/projects/{world['A']}"
        for user in ("owner", "m"):
            assert (await as_user(world[user]).put(url)).status_code == 403
            assert (await as_user(world[user]).delete(url)).status_code == 403
        assert (await as_user(world["admin"]).put(url)).status_code == 404
        assert [name for _, name in await store.caller_projects(db_conn, line.id, world["ids"]["m"])] == ["Project A"]
    views = (await manager.get(f"{URL}/lines")).json()
    assert all(len(v["assignedProjects"]) == 2 for v in views)
    assert (await manager.delete(url)).status_code == 200
    assert (await store.get_line(db_conn, line.id)).enabled
    assert (await manager.delete(f"{path}/projects/{world['B']}")).status_code == 200
    assert not (await store.get_line(db_conn, line.id)).enabled
    assert len((await store.get_line(db_conn, lines[0].id)).assigned_ids) == 2


async def test_general_line_without_project(as_user, db_conn, world):
    line = await make_line(db_conn, world, managers=["m"])
    path = f"{URL}/lines/{line.id}"
    client = as_user(world["m"])
    profile = await profile_library.create_profile(db_conn, name="General", description="", text="x", updated_by=None)
    response = await client.patch(path, json={"routing": "general", "enabled": True, "lineProfile": profile.id})
    assert response.json()["profile"]["id"] == str(profile.id)
    assert response.status_code == 200, response.text
    assert response.json()["project"] is None and response.json()["access"] == "verified"
    assert response.json()["closedReason"] is None
    assert not (await client.get(f"{URL}/lines")).json()[0]["can"]["attach"]
