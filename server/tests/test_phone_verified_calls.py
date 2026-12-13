"""Verified calls, end to end (members-only lines, Task 10; spec 5.2, 5.4, 5.7, 5.8). A call to a "verified users
only" line keys in a phone id and a PIN; on a match the call becomes the caller's own chat, run and charged as them.
Until it matches, nothing answers: no chat, no turn.

The real service, keypad phase, check (scrypt and all), CallSession, chat store and chat engine, on a real pool over
this module's own scratch database. The model, the voice and the recognizer are test_phone_service.py's fakes
(`real_call`). The caller is a `Keyer`: it keys each try as AudioSocket key events (0x03) once the line asks for it,
then says what the test hands it. Where a test waits for one of the spec's timers (10 s with no key, the 60 s cap),
the timer is shortened; test_phone_keypad.py pins their real values.

The 40 ms contract is checked on test_phone_call.py's virtual clock, through the service itself with its database and
its check faked (they take virtual time instead). On the real clock, with the real check, the bound is 80 ms (R37)."""
import asyncio
import dataclasses
import logging
import re
from contextlib import asynccontextmanager

import httpx
import numpy as np
import pytest
from fastapi import FastAPI
from httpx import ASGITransport
from psycopg import sql

from server import db
from server.auth import deps, users
from server.chat import store as chat_store
from server.chat.config import get_chat_config
from server.chat.orchestrator import first_request
from server.phone import keypad, service, store, verify
from server.phone.call import CallDeps, turn_request
from server.phone.config import PhoneConfig
from server.phone.media import Digit, HungUp
from server.phone.verify import Check
from server.routers import chat_sessions
from server.services import console_settings, deployment_settings, inference_budget
from server.tests.phone_fixtures import pool, scratch_url, seed_caller   # noqa: F401  (fixtures)
from server.tests.test_phone_call import (CLIPS as CALL_CLIPS, FINISH, LINE as CALL_LINE, SETTINGS, FakeChat,
                                          FakeEars as CallEars, FakeLine, FakeVoice as CallVoice,
                                          ScriptedHearing as CallHearing, run_virtual, says, tone as call_tone,
                                          words)
from server.tests.test_phone_keypad import digits
from server.tests.test_phone_service import (  # noqa: F401  (ears, real_call, router, sessions: fixtures)
    CFG, END, GREETING, KEYPAD_TONES, QUESTION, START, TONES, FakeMedia, calls_of, clip_rows, ears, keypad_rows,
    make_line, make_line_with_hours, messages_of, no_audio_after_the_hang_up, real_call, refused, router, sessions,
    until)
from server.tests.test_phone_verify import line_state, notices, person_state
from server.tests.test_project_members import _p

ASK_ID, ASK_PIN, NOT_MATCHED, VERIFIED = (KEYPAD_TONES[k] for k in ("ask_id", "ask_pin", "not_matched", "verified"))
GREETED, BUSY, CLOSED, GOODBYE, SORRY = (TONES[k] for k in ("greeting", "busy", "closed", "goodbye", "sorry"))
TITLE = "Phone call · Front desk"
REFUSED = "A call to Front desk couldn't start: "
WRONG = "2468"                                   # nobody's PIN here: seed_caller's default is 1357
ANSWER = "We open at nine."                      # what real_call's model says


# --- the caller ---

class Keyer(FakeMedia):
    """A caller on a members-only line. Each of `tries` ((phone id, PIN) pairs) is keyed as key events, `#` after
    each: its id once the line has started asking for it (`ask_id`, once per try) and its PIN once `ask_pin` has,
    KEY_S apart. After the keys it says what the test hands `speak()` (the VAD's markers), until it hangs up. It also
    notes the task that sent each frame (`senders`), so two pacers sending at once would show."""
    KEY_S = 0.03

    def __init__(self, line_id: str, tries=()) -> None:
        super().__init__(line_id)
        self.tries = list(tries)
        self.senders: list[asyncio.Task] = []
        self._words: asyncio.Queue = asyncio.Queue()

    def speak(self, *events) -> None:
        for event in events:
            self._words.put_nowait(event)

    async def send(self, frame: bytes) -> None:
        self.senders.append(asyncio.current_task())
        await super().send(frame)

    DRAIN_S = 0.1

    async def hang_up(self) -> None:
        """As the AudioSocket adapter's: the 0x00 goes out, then the line stays up while it drains (up to 1 s there,
        DRAIN_S here) before the call's events end. A sender still running then puts frames after the 0x00; it can't
        count on hearing the hang-up first."""
        self.hang_ups += 1
        if not self.gone.is_set():
            await asyncio.sleep(self.DRAIN_S)
        self._end()

    def starts(self, value: int) -> int:
        """How many times a clip of `value` has started going down the line."""
        return played(self).count(value)

    async def events(self):
        for n, (phone_id, pin) in enumerate(self.tries, 1):
            for prompt, keys in ((ASK_ID, phone_id), (ASK_PIN, pin)):
                while self.starts(prompt) < n and not self.gone.is_set():
                    await asyncio.sleep(0.02)
                for key in keys + "#":
                    if self.gone.is_set():
                        break
                    yield Digit(key)
                    await asyncio.sleep(self.KEY_S)
        while not self.gone.is_set():
            word = asyncio.ensure_future(self._words.get())
            gone = asyncio.ensure_future(self.gone.wait())
            await asyncio.wait({word, gone}, return_when=asyncio.FIRST_COMPLETED)
            gone.cancel()
            if word.done():
                yield word.result()
            else:
                word.cancel()
        yield HungUp("caller")



def played(media) -> list[int]:
    """Each clip that started going down the line, in order (each clip is one constant tone; silence is 0). `media`
    is a `Keyer` (frames) or a `TracedLine` ((time, frame) pairs)."""
    out, last = [], 0
    for frame in media.frames:
        value = int(np.frombuffer(frame[1] if isinstance(frame, tuple) else frame, dtype="<i2")[0])
        if value and value != last:
            out.append(value)
        last = value
    return out


def answered(media) -> bool:
    """The answer's voice went down the line: the fake voice's tones are 100 and up."""
    return any(value >= 100 for value in media.heard())


def one_sender_at_a_time(media) -> bool:
    """Every frame came from one sender at a time: a sender that stopped never sent again, so no two pacers ever
    sent at once (R35)."""
    seen, last = [], None
    for sender in media.senders:
        if sender is not last:
            if any(sender is s for s in seen):
                return False
            seen.append(sender)
            last = sender
    return True


async def a_verified_call(svc, line, caller) -> Keyer:
    """A call on `line` that keys in as `caller`, asks the question once let in, hears the answer and hangs up."""
    media = Keyer(line.id, [(caller.phone_id, caller.pin)])
    running = asyncio.create_task(svc.handle(media))
    await until(lambda: VERIFIED in media.heard())
    media.speak(START, END)                      # after the keys: the question must still be heard (R46)
    await until(lambda: answered(media))
    media.caller_hangs_up()
    await asyncio.wait_for(running, 5)
    return media


# --- what was written ---

async def one(pool, query: str, *params):
    async with pool.connection() as conn:
        cur = await conn.execute(query, params)
        return await cur.fetchone()


async def chat_count(pool) -> int:
    return (await one(pool, "SELECT count(*) FROM chat_sessions"))[0]


async def stored_text(pool, table: str) -> str:
    """Every text, JSON and array column of every row of `table`, as one string."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() "
            "AND table_name = %s AND data_type IN ('text', 'character varying', 'json', 'jsonb', 'ARRAY')", (table,))
        columns = [row[0] for row in await cur.fetchall()]
        assert columns, f"{table} has no text column"
        cur = await conn.execute(sql.SQL("SELECT concat_ws(' ', {}) FROM {}").format(
            sql.SQL(", ").join(sql.SQL("{}::text").format(sql.Identifier(c)) for c in columns),
            sql.Identifier(table)))
        return "\n".join(row[0] or "" for row in await cur.fetchall())


def sessions_client(user_id: str) -> httpx.AsyncClient:
    """The chat list's route, signed in as `user_id` with the `chat` capability."""
    app = FastAPI()
    app.include_router(chat_sessions.router)
    app.dependency_overrides[deps.get_current_user] = lambda: deps.Principal(
        user_id=user_id, email=f"{user_id}@x.io", role="member", capabilities=frozenset({"reader", "chat"}))
    return httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://t")


# --- the line and the people ---

@pytest.fixture
async def line(pool):
    """A "verified users only" line named Front desk, on a project of its own, with every clip recorded."""
    return await make_line(pool, access="verified", keypad=True)


@pytest.fixture
async def member(pool, line):
    """A reader of the line's project, with `chat`, a phone id and the PIN 1357."""
    async with pool.connection() as conn:
        return await seed_caller(conn, line.project_id)


@pytest.fixture
async def outsider(pool):
    """A person with `chat`, a phone id and a PIN, who is a member of no project."""
    async with pool.connection() as conn:
        return await seed_caller(conn, None)


# --- a verified call ---

async def test_personal_welcome_after_verification(pool, real_call, line, member, monkeypatch):
    async with pool.connection() as conn:
        await conn.execute("UPDATE users SET first_name = 'Ana', display_name = 'A. Perera' WHERE id = %s",
                           (member.user_id,))
        intro = "Hello, I'm an automated assistant."
        await conn.execute("UPDATE phone_lines SET greeting = %s WHERE id = %s",
                           (intro + " How can I help?", line.id))
    verified_at = []
    run = keypad.KeypadPhase.run

    async def timed(self):
        result = await run(self)
        verified_at.append(asyncio.get_running_loop().time())
        return result

    monkeypatch.setattr(keypad.KeypadPhase, "run", timed)
    spoken = []

    async def render(text, voice):
        if text == intro:
            spoken.append(text)
            return next(c.pcm for c in clip_rows() if c.kind == "greeting")
        spoken.append(text)
        if text.startswith("Hello,"):
            return next(c.pcm for c in keypad_rows() if c.kind == "verified")
        return await real_call.voice(text, voice)

    monkeypatch.setattr(service.voice, "render", render)
    media = await a_verified_call(service.PhoneService(CFG), line, member)
    assert played(media)[:4] == [GREETED, ASK_ID, ASK_PIN, VERIFIED]
    first = next(t for t, frame in zip(media.sent_at, media.frames)
                 if np.frombuffer(frame, dtype="<i2")[0] == VERIFIED)
    assert first - verified_at[0] >= 1.0
    assert spoken[:2] == [intro, "Hello, Ana! How can I help?"]


async def test_a_verified_call_is_the_callers_chat(pool, real_call, line, member):
    media = await a_verified_call(service.PhoneService(CFG), line, member)
    await no_audio_after_the_hang_up(media)
    heard = played(media)
    assert heard[:4] == [GREETED, ASK_ID, ASK_PIN, VERIFIED] and heard[4] >= 100      # then the answer
    assert heard.count(GREETED) == 1                     # the keypad phase welcomed them; the conversation didn't
    [call] = await calls_of(pool, line.id)
    assert (call["caller_user_id"], call["project_id"], call["end_reason"], call["turns"]) == (
        member.user_id, line.project_id, "caller", 1)
    sid = call["session_id"]
    assert await one(pool, "SELECT user_id::text, channel, title, scope_project_id::text FROM chat_sessions "
                           "WHERE id = %s", sid) == (member.user_id, "phone", TITLE, line.project_id)
    assert await messages_of(pool, sid) == [("assistant", GREETING, "complete"), ("user", QUESTION, "complete"),
                                            ("assistant", ANSWER, "complete")]
    async with pool.connection() as conn:
        spent_by_member = await inference_budget.spent_today(conn, member.user_id)
        spent_by_line = await inference_budget.spent_today(conn, line.service_user_id)
    assert all(n > 0 for n in spent_by_member) and spent_by_line == (0, 0)     # the caller's budget is charged
    # The member's own chat list: the call is there, marked as a phone call for the sidebar.
    async with sessions_client(member.user_id) as c:
        listed = (await c.get("/v1/chat/sessions")).json()
        activity = (await c.get("/v1/chat/sessions/phone/activity")).json()
        assert activity == {"count": 1, "latest": listed[0]["updatedAt"]}
    async with sessions_client(line.service_user_id) as c:
        assert (await c.get("/v1/chat/sessions/phone/activity")).json() == {"count": 0, "latest": None}
    assert [(s["id"], s["channel"], s["title"]) for s in listed] == [(sid, "phone", TITLE)]


async def test_a_verified_call_logs_its_step_timings_without_the_pin_or_the_caller(pool, real_call, line, caplog):
    """Admin → Deployment → Log step timings on a members-only line: the call's lines name its chat session and
    times, never the phone id, the PIN, the caller or the line. (A long id and PIN of its own: a short PIN could turn
    up inside a timestamp or a figure by chance, and the canary's are test_the_canary_is_nowhere's.)"""
    async with pool.connection() as conn:
        member = await seed_caller(conn, line.project_id, pin="59173084", phone_id="640281")
    async def switch(on):
        async with pool.connection() as conn:
            await console_settings.save(conn, deployment_settings.SECTION, {"step_timings": on},
                                        updated_by=users.SEED_ADMIN_ID)

    caplog.set_level(logging.INFO)
    await switch(True)
    try:
        await a_verified_call(service.PhoneService(CFG), line, member)
    finally:
        await switch(None)
    [call] = await calls_of(pool, line.id)
    timing = [r.getMessage() for r in caplog.records if r.getMessage().startswith("timing ")]
    phone = [m for m in timing if m.startswith("timing phone turn ")]
    assert len(phone) == len(call["stats"]) == 1
    assert phone[0].startswith(f"timing phone turn session={call['session_id']} n=1 turn=a-")
    for private in (member.pin, member.phone_id, member.user_id, line.id, line.service_user_id):
        assert not [m for m in timing if private in m], private


async def test_the_read_ahead_matches_the_callers_turn(pool, real_call):
    # The line's prompt is read ahead as the line's user, before anyone keyed in; the caller's turns run as them. So
    # nothing about the caller may be in the prompt's opening part (spec 5.2): the same messages and the same tools,
    # on a project whose document is on its map.
    line = await make_line_with_hours(pool)
    async with pool.connection() as conn:
        member = await seed_caller(conn, line.project_id)
    sid, cfg = service.new_session_id(), get_chat_config()
    as_line = await first_request(turn_request(line, sid, CFG, ""), router=real_call.router, cfg=cfg)
    as_member = await first_request(turn_request(line, sid, CFG, "", user_id=member.user_id),
                                    router=real_call.router, cfg=cfg)
    assert turn_request(line, sid, CFG, "").user_id == line.service_user_id
    assert as_member.messages == as_line.messages and as_member.tools == as_line.tools
    assert as_member.settings == as_line.settings
    assert "Front desk hours" in as_line.messages[0].content and as_line.tools     # something real to compare


async def test_a_verified_call_reads_the_prompt_ahead(pool, real_call, line, member):
    # R19.2 holds on a verified line: the prompt is read once, as the call takes its slot, so it is read while the
    # welcome and the keypad prompts play; and the read is the prefix of the caller's first turn.
    loop = asyncio.get_running_loop()
    read_at: list[float] = []
    real_read = real_call.router.read_prompt

    async def noted(*args):
        read_at.append(loop.time())
        return await real_read(*args)
    real_call.router.read_prompt = noted
    media = await a_verified_call(service.PhoneService(CFG), line, member)
    first_verified = media.sent_at[next(i for i, f in enumerate(media.frames)
                                        if np.frombuffer(f, dtype="<i2")[0] == VERIFIED)]
    assert len(read_at) == 1 and read_at[0] < first_verified          # before the keypad phase ended
    [read] = real_call.router.prereads
    [turn] = real_call.router.calls
    assert turn["messages"][0] == read["messages"][0] and turn["tools"] == read["tools"]


async def test_a_verified_line_ignores_the_lines_budget(pool, real_call):
    # The line's own user is out of tokens: on an "anyone" line that closes the line, but here each caller's budget
    # applies (spec 5.2), so the call goes through and is charged to the caller.
    line = await make_line(pool, access="verified", keypad=True, daily_tokens=10)
    async with pool.connection() as conn:
        await inference_budget.record_usage(conn, line.service_user_id, 6, 4, model=line.model_id, kind="chat",
                                            estimated=False)
        member = await seed_caller(conn, line.project_id)
    await a_verified_call(service.PhoneService(CFG), line, member)
    [call] = await calls_of(pool, line.id)
    assert (call["end_reason"], call["caller_user_id"], call["turns"]) == ("caller", member.user_id, 1)
    async with pool.connection() as conn:
        assert all(n > 0 for n in await inference_budget.spent_today(conn, member.user_id))


async def test_an_anyone_line_is_unchanged(pool, real_call):
    # Phase 1's line, even with the keypad clips recorded: no keypad, and the chat is the line user's.
    line = await make_line(pool, keypad=True)
    media = Keyer(line.id)
    running = asyncio.create_task(service.PhoneService(CFG).handle(media))
    await until(lambda: GREETED in media.heard())
    media.speak(START, END)
    await until(lambda: answered(media))
    media.caller_hangs_up()
    await asyncio.wait_for(running, 5)
    assert not {ASK_ID, ASK_PIN, NOT_MATCHED, VERIFIED} & media.heard()
    [call] = await calls_of(pool, line.id)
    assert (call["caller_user_id"], call["end_reason"], call["turns"]) == (None, "caller", 1)
    owner, channel, title = await one(pool, "SELECT user_id::text, channel, title FROM chat_sessions WHERE id = %s",
                                      call["session_id"])
    assert (owner, channel) == (line.service_user_id, "phone") and title.startswith("Call ")


# --- refused, and never answered without the keypad ---

REFUSED_CLIPS = [GREETED, ASK_ID, ASK_PIN, NOT_MATCHED, ASK_ID, ASK_PIN, NOT_MATCHED, ASK_ID, ASK_PIN, GOODBYE]


async def test_three_mismatches_record_refused(pool, real_call, line, member):
    before = await chat_count(pool)
    media = Keyer(line.id, [(member.phone_id, WRONG)] * 3)
    await asyncio.wait_for(service.PhoneService(CFG).handle(media), 20)
    await no_audio_after_the_hang_up(media)
    assert played(media) == REFUSED_CLIPS
    [call] = await calls_of(pool, line.id)
    assert (call["end_reason"], call["session_id"], call["caller_user_id"], call["turns"], call["project_id"]) == (
        "refused", None, None, 0, line.project_id)
    assert call["ended_at"] > call["started_at"]          # a real length: the row was written at keypad start
    assert await chat_count(pool) == before and real_call.router.calls == []
    assert (await person_state(pool, member.user_id))[0] == 3 and (await line_state(pool, line.id))[0] == 3


async def test_a_right_pin_non_member_hears_not_matched_and_the_inbox_says_why(pool, real_call, line, outsider):
    # The right id and PIN, keyed three times by someone who isn't a member of the line's project: the same replies
    # as a stranger's, one notice in their inbox for the whole call (one `told` set per call), and per R32/R36 each
    # refusal counts for the line but never for the person.
    media = Keyer(line.id, [(outsider.phone_id, outsider.pin)] * 3)
    await asyncio.wait_for(service.PhoneService(CFG).handle(media), 20)
    await no_audio_after_the_hang_up(media)
    assert played(media) == REFUSED_CLIPS
    [call] = await calls_of(pool, line.id)
    assert (call["end_reason"], call["caller_user_id"], call["session_id"]) == ("refused", None, None)
    assert await notices(pool, "phone.refused", outsider.user_id) == [
        ("A call to Front desk couldn't start: you aren't a member of its project", 1, None)]
    failures, _, locked_until = await person_state(pool, outsider.user_id)
    assert (failures, locked_until) == (0, None)
    assert (await line_state(pool, line.id))[0] == 3


async def test_a_right_pin_over_budget_hears_not_matched_and_the_inbox_says_why(pool, real_call, line, member):
    async with pool.connection() as conn:
        await users.set_inference_budget(conn, member.user_id, 10)
        await inference_budget.record_usage(conn, member.user_id, 8, 8, model=line.model_id, kind="chat",
                                            estimated=False)
    media = Keyer(line.id, [(member.phone_id, member.pin)] * 3)
    await asyncio.wait_for(service.PhoneService(CFG).handle(media), 20)
    await no_audio_after_the_hang_up(media)
    assert played(media) == REFUSED_CLIPS
    [call] = await calls_of(pool, line.id)
    assert (call["end_reason"], call["caller_user_id"], call["session_id"]) == ("refused", None, None)
    assert await notices(pool, "phone.refused", member.user_id) == [(REFUSED + "your daily limit is used up", 1, None)]
    failures, _, locked_until = await person_state(pool, member.user_id)
    assert (failures, locked_until) == (0, None)
    assert (await line_state(pool, line.id))[0] == 3


async def test_a_verified_line_never_answers_without_the_keypad(pool, real_call, line, monkeypatch):
    # R45, the reason this task exists: a caller who keys nothing and just talks is never answered. The prompt
    # again after the wait, then goodbye: `idle`, with no chat and no turn.
    monkeypatch.setattr(keypad, "KEY_WAIT_S", 0.3)
    before = await chat_count(pool)
    media = Keyer(line.id)
    media.speak(START, END)
    await asyncio.wait_for(service.PhoneService(CFG).handle(media), 10)
    await no_audio_after_the_hang_up(media)
    assert played(media) == [GREETED, ASK_ID, ASK_ID, GOODBYE]
    [call] = await calls_of(pool, line.id)
    assert (call["end_reason"], call["session_id"], call["caller_user_id"], call["turns"]) == ("idle", None, None, 0)
    assert await chat_count(pool) == before
    assert real_call.router.calls == [] and real_call.ears.calls == []       # no turn, and nothing was transcribed
    # The model's only contact is the prompt read-ahead at the slot (spec 5.2 step 1, R19.2), which carries nothing
    # of the caller's; it may still be running, and be given up, when the call ends.
    assert len(real_call.router.prereads) <= 1


async def test_a_verified_result_naming_no_one_never_answers(pool, real_call, line, member, monkeypatch, caplog):
    # R45 fails closed: a "verified" check that names no one is refused before any chat is written (busy, an
    # `error` row), never run as the line's own user.
    caplog.set_level(logging.WARNING, logger="server.phone.service")

    async def no_one(*args, **kwargs):
        return Check("verified", None)
    monkeypatch.setattr(verify, "check_caller", no_one)
    opened, begun = [], []
    real_open, real_begin = store.open_call, chat_store.begin_turn

    async def open_spy(*args, **kwargs):
        opened.append(kwargs)
        return await real_open(*args, **kwargs)

    async def begin_spy(*args, **kwargs):
        begun.append(kwargs)
        return await real_begin(*args, **kwargs)
    monkeypatch.setattr(store, "open_call", open_spy)
    monkeypatch.setattr(chat_store, "begin_turn", begin_spy)
    before = await chat_count(pool)
    media = Keyer(line.id, [(member.phone_id, member.pin)])
    media.speak(START, END)
    running = asyncio.create_task(service.PhoneService(CFG).handle(media))
    await until(lambda: media.hang_ups >= 1 or VERIFIED in media.heard())
    media.caller_hangs_up()                      # only needed if the call was answered: the test then fails fast
    await asyncio.wait_for(running, 10)
    await no_audio_after_the_hang_up(media)
    assert played(media) == [GREETED, ASK_ID, ASK_PIN, BUSY]
    [call] = await calls_of(pool, line.id)
    assert (call["end_reason"], call["session_id"], call["caller_user_id"]) == ("error", None, None)
    assert await chat_count(pool) == before
    assert opened == [] and begun == []          # refused by the call itself, before the store is asked
    assert any("a verified result named no one" in r.getMessage() for r in caplog.records)


async def test_a_line_missing_its_keypad_clips_is_closed(pool, sessions, caplog):
    # Review Focus 3: a phase-1 line switched to "verified users only" by hand, and one missing a single keypad clip.
    # Never a silent keypad phase: the gate closes it, the caller hears `closed`, and the log says why.
    caplog.set_level(logging.INFO)
    svc = service.PhoneService(CFG)
    phase1 = await make_line(pool, access="verified")
    one_short = await make_line(pool, access="verified", clips=False)
    async with pool.connection() as conn:
        await store.save_clips(conn, one_short.id, clip_rows() + [c for c in keypad_rows() if c.kind != "verified"])
    for line in (phase1, one_short):
        media = Keyer(line.id)
        await refused(svc, media)
        assert media.heard() == {CLOSED} and media.hang_ups == 1
        assert [(c["end_reason"], c["session_id"]) for c in await calls_of(pool, line.id)] == [("closed", None)]
        assert any(line.id in r.getMessage() and "(clips)" in r.getMessage() for r in caplog.records)
    assert sessions == []


# --- keys are never recorded ---

CANARY_ID, CANARY_PIN = "731864", "86420975"
CONTROL = "verified-call-capture-control-48213"


async def test_the_canary_is_nowhere(pool, real_call, line, caplog, monkeypatch):
    # Spec 5.4 "never recorded": a phone id and a PIN keyed on two calls (a wrong try then a match, and a right-PIN
    # refusal on a line whose project they aren't in) reach no log line at any level, no stored chat, call row (its
    # stats included), notice, or model request. phone_identities holds the id by design and is left out.
    caplog.set_level(logging.DEBUG)                                  # the root logger, so every logger is heard
    logging.getLogger("server.phone.service").debug("a deliberate control line %s", CONTROL)
    assert CONTROL in caplog.text                                    # the capture works, down to DEBUG
    caplog.clear()
    async with pool.connection() as conn:
        await seed_caller(conn, line.project_id, pin=CANARY_PIN, phone_id=CANARY_ID)
    elsewhere = await make_line(pool, access="verified", keypad=True)
    closed: list[dict] = []
    real_close = store.close_call

    async def noted(conn, call_id, **kw):
        closed.append(kw)
        return await real_close(conn, call_id, **kw)
    monkeypatch.setattr(store, "close_call", noted)
    svc = service.PhoneService(CFG)

    media = Keyer(line.id, [(CANARY_ID, WRONG), (CANARY_ID, CANARY_PIN)])
    running = asyncio.create_task(svc.handle(media))
    await until(lambda: VERIFIED in media.heard())
    media.speak(START, END)
    await until(lambda: answered(media))
    media.caller_hangs_up()
    await asyncio.wait_for(running, 5)
    refused_there = Keyer(elsewhere.id, [(CANARY_ID, CANARY_PIN)])
    running = asyncio.create_task(svc.handle(refused_there))
    await until(lambda: NOT_MATCHED in refused_there.heard())
    refused_there.caller_hangs_up()
    await asyncio.wait_for(running, 10)

    assert "verified as" in caplog.text and "verification failed" in caplog.text     # the check logged, and was heard
    assert [kw["end_reason"] for kw in closed] == ["caller", "caller"] and closed[0]["stats"]
    stored = {table: await stored_text(pool, table)
              for table in ("chat_sessions", "chat_messages", "phone_calls", "notifications")}
    assert QUESTION in stored["chat_messages"] and REFUSED in stored["notifications"]   # the dump reads what's there
    for canary in (CANARY_ID, CANARY_PIN):
        found = re.compile(rf"\b{canary}\b")
        assert not found.search(caplog.text)
        for table, text in stored.items():
            assert not found.search(text), f"{table} holds a key"
        assert not found.search(repr(closed))                            # the close_call stats (R38)
        assert not found.search(repr(real_call.router.calls) + repr(real_call.router.prereads))


# --- the line's pace ---

def first_frame_of(media, value_from: int) -> float:
    """When the first frame of a tone of `value_from` or more went out."""
    return media.sent_at[next(i for i, f in enumerate(media.frames) if np.frombuffer(f, dtype="<i2")[0] >= value_from)]


async def test_no_gap_over_80_ms_from_connect_to_the_answer(pool, real_call, line, member):
    # The real clock, the real check (scrypt off the loop, the database, the 0.5 s floor): from connect, through the
    # keep-alive, the keypad, the check and open_call, to the answer's first frame (R37: <= 80 ms here; the 40 ms
    # contract is checked on the virtual clock below).
    loop = asyncio.get_running_loop()
    media = Keyer(line.id, [(member.phone_id, member.pin)])
    connected = loop.time()
    running = asyncio.create_task(service.PhoneService(CFG).handle(media))
    await until(lambda: VERIFIED in media.heard())
    media.speak(START, END)
    await until(lambda: answered(media))
    media.caller_hangs_up()
    await asyncio.wait_for(running, 5)
    answer_at = first_frame_of(media, 100)
    times = [connected, *(at for at in media.sent_at if at <= answer_at)]
    gaps = [b - a for a, b in zip(times, times[1:])]
    assert len(times) > 50 and max(gaps) <= 0.080


async def test_another_call_keeps_its_pace_while_one_verifies(pool, real_call, line, member, monkeypatch):
    # The check's scrypt runs off the event loop: a call already talking on another line never stalls meanwhile.
    loop = asyncio.get_running_loop()
    checks: list[tuple[float, float]] = []
    real_check = verify.check_caller

    async def timed(*args, **kwargs):
        began = loop.time()
        try:
            return await real_check(*args, **kwargs)
        finally:
            checks.append((began, loop.time()))
    monkeypatch.setattr(verify, "check_caller", timed)
    other = await make_line(pool)
    svc = service.PhoneService(CFG)
    talking = FakeMedia(other.id)
    keying = Keyer(line.id, [(member.phone_id, member.pin)])
    running = [asyncio.create_task(svc.handle(talking))]
    await until(lambda: GREETED in talking.heard())
    running.append(asyncio.create_task(svc.handle(keying)))
    await until(lambda: VERIFIED in keying.heard())
    for media in (talking, keying):
        media.caller_hangs_up()
    await asyncio.wait_for(asyncio.gather(*running), 5)
    [(began, ended)] = checks
    during = [at for at in talking.sent_at if began - 0.1 <= at <= ended + 0.1]
    gaps = [b - a for a, b in zip(during, during[1:])]
    assert len(during) >= 25 and max(gaps) <= 0.080


# --- the virtual clock: the 40 ms contract through the service's hand-overs ---

class TracedLine(FakeLine):
    """test_phone_call.py's scripted caller, noting the task that sent each frame."""

    def __init__(self, script: list) -> None:
        super().__init__(script)
        self.senders: list[asyncio.Task] = []

    async def send(self, frame: bytes) -> None:
        self.senders.append(asyncio.current_task())
        await super().send(frame)


CALLER = "5b0a8c1e-0000-4000-8000-00000000c0de"
VIRTUAL_CLIPS = {**CALL_CLIPS, "ask_id": [call_tone(21, 0.4)], "ask_pin": [call_tone(22, 0.4)],
                 "not_matched": [call_tone(23, 0.4)]}


def verified_on_the_virtual_clock(monkeypatch, *, open_fails: bool = False):
    """One verified call through `PhoneService.handle`, on the virtual clock. The gate, the store and the check are
    faked, each taking virtual time (the row 0.3 s, the check 0.5 s, the chat 0.4 s); the keypad phase, the shared
    media and the CallSession are real, with test_phone_call.py's fake chat, ears and voice. The caller keys from
    1.2 s, the check runs 1.9 to 2.4 s, open_call 2.4 to 2.8 s; then the question at 3.5 s, and the hang-up at 8 s."""
    async def main():
        loop = asyncio.get_running_loop()
        line = dataclasses.replace(CALL_LINE, access="verified")
        written: dict[str, list] = {"open": [], "close": []}

        class NoPool:
            @asynccontextmanager
            async def connection(self, timeout=None):
                yield None

        async def start_call(conn, line):
            await asyncio.sleep(0.3)
            return "call-1"

        async def open_call(conn, line, **kw):
            written["open"].append(kw)
            await asyncio.sleep(0.4)
            if open_fails:
                raise OSError("the database went away")
            return kw["call_id"]

        async def close_call(conn, call_id, **kw):
            written["close"].append((call_id, kw))

        async def check_caller(open_conn, line, phone_id, pin, *, deployment_budget, told):
            await asyncio.sleep(0.5)
            return Check("verified", CALLER)

        monkeypatch.setattr(db, "_pool", NoPool())
        monkeypatch.setattr(store, "start_call", start_call)
        monkeypatch.setattr(store, "open_call", open_call)
        monkeypatch.setattr(store, "close_call", close_call)
        monkeypatch.setattr(verify, "check_caller", check_caller)
        cfg = PhoneConfig(listen=None, allow=(), pbx_address=None, model_keep_alive_s=0)   # no read-ahead
        svc = service.PhoneService(cfg)

        async def gate(line_id):
            return service._Gate(line, None, VIRTUAL_CLIPS, None, None)
        svc._gate = gate
        chat, ears_, voice_ = FakeChat([[*says(ANSWER), FINISH]]), CallEars([words("When do you open?")]), CallVoice()
        svc._deps = lambda line, gate: CallDeps(transcribe=ears_, begin=chat.begin, run=chat.run, render=voice_,
                                                clock=loop.time, sleep=asyncio.sleep, settings=SETTINGS, cfg=cfg,
                                                hearing=CallHearing)
        media = TracedLine(digits(1.2, "123456#", every=0.05) + digits(1.7, "1357#", every=0.05)
                           + [(3.5, START), (4.0, END), (8.0, HungUp("caller"))])
        await svc.handle(media)
        # FakeLine notices our hang-up at its next scripted event (3.5 s when `busy` ended the call), and only then
        # ends its events and the shared media's pump; a sender left running would still be running then.
        await asyncio.sleep(1.0)
        leftover = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]
        assert not leftover, f"the call left tasks running: {leftover}"
        return media, written, chat, voice_

    return run_virtual(main())


def test_never_a_gap_over_40_ms_from_connect_to_the_answer(monkeypatch):
    media, written, chat, voice_ = verified_on_the_virtual_clock(monkeypatch)
    assert played(media) == [GREETED, ASK_ID, ASK_PIN, VERIFIED, voice_.ids[ANSWER]]
    times = [at for at, _ in media.frames]
    assert times[0] == 0.0
    assert max(b - a for a, b in zip(times, times[1:])) <= 0.040
    assert sum(2.4 <= at <= 2.8 for at in times) >= 19          # the keypad's pacer held the line during open_call
    assert one_sender_at_a_time(media) and media.late_sends == 0
    [opened] = written["open"]
    assert (opened["call_id"], opened["caller_user_id"]) == ("call-1", CALLER)
    [(call_id, closed)] = written["close"]
    assert (call_id, closed["end_reason"], closed["turns"]) == ("call-1", "caller", 1)
    assert closed["stats"][0]["stopped_at"] == pytest.approx(3.3)          # counted from connect: the call's start
    assert [b["user_id"] for b in chat.begins] == [CALLER]


def test_open_call_failing_after_a_match_never_runs_two_pacers(monkeypatch):
    # R35: the keypad's pacer stops before `busy` plays, and that clip's pacer before the hang-up.
    media, written, chat, _ = verified_on_the_virtual_clock(monkeypatch, open_fails=True)
    assert played(media) == [GREETED, ASK_ID, ASK_PIN, BUSY]
    times = [at for at, _ in media.frames]
    assert max(b - a for a, b in zip(times, times[1:])) <= 0.040
    assert one_sender_at_a_time(media) and media.late_sends == 0
    assert written["close"] == [("call-1", {"end_reason": "error", "turns": 0, "stats": []})]
    assert chat.begins == []


# --- the chat, while and after ---

async def test_a_web_turn_during_the_call_is_sorry_not_a_crash(pool, real_call, line, member):
    # Review Focus 4: the caller types into the same chat in the web app while the call runs. The phone's turn
    # can't claim the chat: the caller hears `sorry`, and the call goes on.
    media = Keyer(line.id, [(member.phone_id, member.pin)])
    running = asyncio.create_task(service.PhoneService(CFG).handle(media))
    await until(lambda: VERIFIED in media.heard())
    [call] = await calls_of(pool, line.id)
    sid = call["session_id"]
    web = await chat_store.begin_turn(session_id=sid, user_id=member.user_id, model_id=line.model_id,
                                      text="Typed in the web app", attachments=[], new_session_pins=None)
    media.speak(START, END)
    await until(lambda: SORRY in media.heard())
    await chat_store.finish_turn(web, status="complete", finish_reason="stop", content="A typed answer.",
                                 thinking="", tool_calls=None, doc_context=None, stats=None)
    media.speak(START, END)
    await until(lambda: answered(media))
    media.caller_hangs_up()
    await asyncio.wait_for(running, 5)
    [call] = await calls_of(pool, line.id)
    assert (call["end_reason"], call["turns"]) == ("caller", 1)
    assert [s["error"] for s in call["stats"]] == ["begin", None]
    assert [m[1] for m in await messages_of(pool, sid)] == [GREETING, "Typed in the web app", "A typed answer.",
                                                            QUESTION, ANSWER]


async def test_deleting_the_line_keeps_the_callers_chat(pool, real_call, line, member):
    # Spec 5.8: the call rows go with the line; the caller's chat stays, still a phone call, its title still naming
    # the line.
    await a_verified_call(service.PhoneService(CFG), line, member)
    [call] = await calls_of(pool, line.id)
    async with pool.connection() as conn:
        cur = await conn.execute("SELECT created_by::text FROM phone_lines WHERE id = %s", (line.id,))
        owner = (await cur.fetchone())[0]
        assert await store.delete_line(conn, _p(owner), line.id) == 0       # no transcript of the line's own
    assert await calls_of(pool, line.id) == []
    assert await one(pool, "SELECT user_id::text, channel, title FROM chat_sessions WHERE id = %s",
                     call["session_id"]) == (member.user_id, "phone", TITLE)
    assert len(await messages_of(pool, call["session_id"])) == 3


# --- endings of the keypad phase ---

@pytest.mark.parametrize("when", ["prompt", "check"])
async def test_a_stop_during_the_keypad_records_shutdown(pool, real_call, line, member, monkeypatch, when):
    # Phase 1's rules hold in the keypad phase: stop() records `shutdown`, not the keypad's own outcome, and its
    # hang-up stops the keypad's pacer too, so nothing follows the 0x00. A check under way when the app stops still
    # finishes, and its failure is counted (R34).
    loop = asyncio.get_running_loop()
    started: list[float] = []
    real_check = verify.check_caller

    async def noted(*args, **kwargs):
        started.append(loop.time())
        return await real_check(*args, **kwargs)
    monkeypatch.setattr(verify, "check_caller", noted)
    svc = service.PhoneService(CFG)
    media = Keyer(line.id, [(member.phone_id, WRONG)] if when == "check" else [])
    running = asyncio.create_task(svc.handle(media))
    await until((lambda: bool(started)) if when == "check" else (lambda: ASK_ID in media.heard()))
    await asyncio.wait_for(svc.stop(), 6)
    await asyncio.wait_for(running, 6)
    await no_audio_after_the_hang_up(media)
    assert one_sender_at_a_time(media)
    [call] = await calls_of(pool, line.id)
    assert (call["end_reason"], call["session_id"], call["caller_user_id"]) == ("shutdown", None, None)
    if when == "check":
        assert (await person_state(pool, member.user_id))[0] == 1 and (await line_state(pool, line.id))[0] == 1


@pytest.mark.parametrize("ending", ["refused", "idle", "limit", "error", "stop"])
async def test_no_audio_after_the_hang_up_on_keypad_endings(pool, real_call, line, member, monkeypatch, ending):
    tries, last = {"refused": ([(member.phone_id, WRONG)] * 3, GOODBYE), "idle": ([], GOODBYE),
                   "limit": ([], GOODBYE), "error": ([(member.phone_id, member.pin)], BUSY),
                   "stop": ([], ASK_ID)}[ending]
    if ending == "idle":
        monkeypatch.setattr(keypad, "KEY_WAIT_S", 0.3)
    if ending == "limit":
        monkeypatch.setattr(keypad, "KEYPAD_MAX_S", 0.8)

    async def broken(*args, **kwargs):
        raise RuntimeError("the database went away")
    if ending == "error":
        monkeypatch.setattr(verify, "check_caller", broken)
    before = await chat_count(pool)
    svc = service.PhoneService(CFG)
    media = Keyer(line.id, tries)
    running = asyncio.create_task(svc.handle(media))
    if ending == "stop":
        await until(lambda: ASK_ID in media.heard())
        await asyncio.wait_for(svc.stop(), 6)
    await asyncio.wait_for(running, 20)
    await no_audio_after_the_hang_up(media)
    assert one_sender_at_a_time(media) and played(media)[-1] == last
    [call] = await calls_of(pool, line.id)
    assert (call["end_reason"], call["session_id"]) == ("shutdown" if ending == "stop" else ending, None)
    assert await chat_count(pool) == before


@pytest.mark.parametrize("how", ["fails", "stalls"])
async def test_open_call_failing_after_a_match_says_busy(pool, real_call, line, member, monkeypatch, how):
    # R35: the keypad's pacer stops, `busy` plays, the hang-up follows with nothing after it, and the row closes
    # `error`. A stalled open_call is bounded at GATE_S, as phase 1's is. No chat is left behind.
    asked: list[dict] = []

    async def broken(conn, line, **kw):
        asked.append(kw)
        if how == "stalls":
            await asyncio.sleep(30)
        raise OSError("the database went away")
    monkeypatch.setattr(store, "open_call", broken)
    before = await chat_count(pool)
    svc = service.PhoneService(CFG)
    media = Keyer(line.id, [(member.phone_id, member.pin)])
    await asyncio.wait_for(svc.handle(media), service.GATE_S + 10)
    await no_audio_after_the_hang_up(media)
    assert played(media) == [GREETED, ASK_ID, ASK_PIN, BUSY] and one_sender_at_a_time(media)
    [call] = await calls_of(pool, line.id)
    assert (call["end_reason"], call["session_id"], call["caller_user_id"], call["turns"]) == ("error", None, None, 0)
    [kw] = asked
    assert (kw["call_id"], kw["caller_user_id"]) == (call["id"], member.user_id)
    assert await chat_count(pool) == before and svc.status()["active"] == 0


# --- stop() during the conversation, and while its chat is written ---

async def a_caller(pool, access: str) -> tuple:
    """A line that `access` callers may call, and a caller for it: one who keys in as a member on a verified line."""
    line = await make_line(pool, access=access, keypad=access == "verified")
    if access == "anyone":
        return line, Keyer(line.id)
    async with pool.connection() as conn:
        caller = await seed_caller(conn, line.project_id)
    return line, Keyer(line.id, [(caller.phone_id, caller.pin)])


async def hung_up(media) -> None:
    """Until our hang-up has begun: its 0x00 is out and the line is draining (Keyer.DRAIN_S)."""
    while not media.hang_ups:
        await asyncio.sleep(0.005)


@pytest.mark.parametrize("access", ["anyone", "verified"])
async def test_a_stop_mid_answer_sends_nothing_after_the_hang_up(pool, real_call, access):
    # Spec 5.2, R9.6: stop()'s hang-up stops the conversation's own pacer before the 0x00, as it stops the keep-alive
    # and the keypad's. The adapter's hang-up drains before the call's events end, so a pacer still running would put
    # frames after the 0x00.
    line, media = await a_caller(pool, access)
    svc = service.PhoneService(CFG)
    running = asyncio.create_task(svc.handle(media))
    await until(lambda: (VERIFIED if access == "verified" else GREETED) in media.heard())
    media.speak(START, END)
    await until(lambda: answered(media))                # the answer is going out
    await asyncio.wait_for(svc.stop(), 6)
    await asyncio.wait_for(running, 6)
    await no_audio_after_the_hang_up(media)
    assert one_sender_at_a_time(media)
    [call] = await calls_of(pool, line.id)
    assert call["end_reason"] == "shutdown"


@pytest.mark.parametrize("ends", ["fails", "succeeds"])
@pytest.mark.parametrize("access", ["anyone", "verified"])
async def test_a_stop_while_open_call_runs_sends_nothing_after_the_hang_up(pool, real_call, monkeypatch, access,
                                                                           ends):
    # stop() lands while the call's chat is written, and open_call returns (or fails) while the 0x00 drains: the
    # greeting's pacer never starts, `busy` is never played, and a row that exists closes `shutdown`. A failed
    # "anyone" open_call wrote no row.
    entered, release = asyncio.Event(), asyncio.Event()
    real_open = store.open_call

    async def held(*args, **kwargs):
        entered.set()
        await release.wait()
        if ends == "fails":
            raise OSError("the database went away")
        return await real_open(*args, **kwargs)
    monkeypatch.setattr(store, "open_call", held)
    line, media = await a_caller(pool, access)
    svc = service.PhoneService(CFG)
    running = asyncio.create_task(svc.handle(media))
    await asyncio.wait_for(entered.wait(), 10)
    stopping = asyncio.create_task(svc.stop())
    await asyncio.wait_for(hung_up(media), 5)
    release.set()
    await asyncio.wait_for(stopping, 6)
    await asyncio.wait_for(running, 6)
    await no_audio_after_the_hang_up(media)
    assert BUSY not in played(media)
    rows = [c["end_reason"] for c in await calls_of(pool, line.id)]
    assert rows == ([] if (access, ends) == ("anyone", "fails") else ["shutdown"])


@pytest.mark.parametrize("standalone", [True, False])
async def test_voice_project_choice(pool, real_call, line, outsider, standalone):
    from server.tests import seed
    from server.tests.test_phone_service import SaysInTurn

    async with pool.connection() as conn:
        if standalone:
            await conn.execute("UPDATE phone_lines SET project_id = NULL WHERE id = %s", (line.id,))
        await conn.execute("UPDATE phone_lines SET caller_projects = TRUE WHERE id = %s", (line.id,))
        pid = await seed.make_project(conn, outsider.user_id, "Harbor Budget")
        await seed.make_project(conn, outsider.user_id, "Roads")
        await seed.make_project(conn, outsider.user_id, "Unassigned")
        await conn.execute("INSERT INTO phone_line_projects (line_id, project_id) "
                           "SELECT %s, p.id FROM projects p JOIN project_members m ON p.id = m.project_id "
                           "WHERE m.user_id = %s AND p.name <> 'Unassigned'", (line.id, outsider.user_id))
        options = await store.caller_projects(conn, line.id, outsider.user_id)
        assert [name for _, name in options] == ["Harbor Budget", "Roads"]
    real_call.ears = SaysInTurn(["Harbor", "Yes.", QUESTION])
    media = Keyer(line.id, [(outsider.phone_id, outsider.pin)])
    running = asyncio.create_task(service.PhoneService(CFG).handle(media))
    try:
        await until(lambda: 101 in media.heard())
        assert "Which project" in real_call.voice.calls[0][1]
        media.speak(START, END)
        await until(lambda: 102 in media.heard())
        assert "Harbor Budget" in real_call.voice.calls[1][1]
        assert not real_call.router.calls
        assert (await calls_of(pool, line.id))[0]["session_id"] is None
        media.speak(START, END)
        await until(lambda: 103 in media.heard())
        assert real_call.voice.calls[2][1] == "How can I help?"
        media.speak(START, END)
        await until(lambda: 104 in media.heard())
    finally:
        media.caller_hangs_up()
        await asyncio.wait_for(running, 5)
    [call] = await calls_of(pool, line.id)
    assert call["project_id"] == pid and call["turns"] == 1
    assert await one(pool, "SELECT scope_project_id::text, user_id::text FROM chat_sessions WHERE id = %s",
                     call["session_id"]) == (pid, outsider.user_id)
    assert [text for role, text, _ in await messages_of(pool, call["session_id"]) if role == "user"] == [QUESTION]
    async with pool.connection() as conn:
        await conn.execute("DELETE FROM project_members WHERE project_id = %s AND user_id = %s",
                           (pid, outsider.user_id))
        assert not await store.project_allowed(conn, line.id, outsider.user_id, pid)


async def test_general_call_without_membership(pool, real_call, line, outsider):
    async with pool.connection() as conn:
        await conn.execute("UPDATE phone_lines SET project_id = NULL, general_chat = TRUE WHERE id = %s", (line.id,))
    await a_verified_call(service.PhoneService(CFG), line, outsider)
    [call] = await calls_of(pool, line.id)
    assert call["project_id"] is None and call["turns"] == 1
    assert await one(pool, "SELECT scope_project_id, user_id::text FROM chat_sessions WHERE id = %s",
                     call["session_id"]) == (None, outsider.user_id)
