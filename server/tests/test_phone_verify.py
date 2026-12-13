"""Checking a caller on a members-only line (server/phone/verify.py; spec 5.2 step 5, 5.4; Task 7). A phone id and a
PIN either let the caller in, or get the one reply everyone gets, after the same work; failures lock the id for a
while and pause the line for a while, and the inbox hears about it.

Every test but two runs on a fake clock (`clock`): its `now` is the time the SQL sees, and its sleep only adds to its
monotonic time, so a 15-minute lock takes no time to test and a check's measured length still includes the pad it
asked for. The two real-time tests are the equal timing of an unknown id and a wrong PIN, and the scrypt staying off
the event loop. All of them run on a real pool over this module's own scratch database (phone_fixtures.py), so the
counters are written and raced for real."""
import asyncio
import inspect
import logging
import re
import secrets
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

import pytest

from server.auth import authz, users
from server.phone import identity, verify
from server.phone.verify import DUMMY_USER_ID, VERIFY_MIN_S, Check, check_caller
from server.services import inference_budget, notifications
from server.tests.phone_fixtures import pool, scratch_url, seed_caller   # noqa: F401  (fixtures)
from server.tests.test_phone_service import make_line
from server.tests.test_project_members import _user

MISMATCH = Check("mismatch")
WRONG = "2468"                                   # nobody's PIN here: seed_caller's default is 1357
LOCK_NOTICE = "Someone keyed your phone id with a wrong PIN; phone sign-in is paused for 15 minutes"
PAUSE_NOTICE = "Phone line Front desk: sign-in paused for 10 minutes after 20 wrong PINs"
REFUSED = "A call to Front desk couldn't start: "


class FakeClock:
    """`now` is what a check passes to SQL; `monotonic` is the real clock plus every fake sleep, so the pad a check
    asks for counts in its length without the test waiting for it."""

    def __init__(self) -> None:
        self.at = datetime(2026, 11, 30, 9, 0, tzinfo=timezone.utc)
        self.slept = 0.0
        self.sleeps: list[float] = []

    def now(self) -> datetime:
        return self.at

    def monotonic(self) -> float:
        return time.monotonic() + self.slept

    async def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.slept += seconds

    def advance(self, seconds: float) -> None:
        self.at += timedelta(seconds=seconds)


@pytest.fixture
def clock():
    return FakeClock()


@pytest.fixture
async def line(pool):
    """A line named "Front desk" on a project of its own (each test gets its own, so counts never carry over)."""
    return await make_line(pool)


@pytest.fixture
async def member(pool, line):
    """A reader of the line's project, with `chat`, a phone id and the PIN 1357."""
    async with pool.connection() as conn:
        return await seed_caller(conn, line.project_id)


@pytest.fixture
async def member_042137(pool, line):
    async with pool.connection() as conn:
        return await seed_caller(conn, line.project_id, phone_id="042137")


@pytest.fixture
async def outsider(pool):
    """A person with `chat` and a PIN who is a member of no project."""
    async with pool.connection() as conn:
        return await seed_caller(conn, None)


@pytest.fixture
async def admin(pool):
    async with pool.connection() as conn:
        uid = await _user(conn, f"admin-{secrets.token_hex(4)}")
        await users.set_capabilities(conn, uid, ["admin", "reader", "chat"])
    return uid


@pytest.fixture
def spy(monkeypatch):
    """How many times each step's collaborator ran: the scrypt, the dummy hash, the membership and the budget reads."""
    calls = {"pin_matches": 0, "dummy_hash": 0, "project_role": 0, "over_budget": 0}

    def count(module, name):
        real = getattr(module, name)
        if inspect.iscoroutinefunction(real):
            async def counted(*a, **k):
                calls[name] += 1
                return await real(*a, **k)
        else:
            def counted(*a, **k):
                calls[name] += 1
                return real(*a, **k)
        monkeypatch.setattr(module, name, counted)

    count(identity, "pin_matches")
    count(identity, "dummy_hash")
    count(authz, "project_role")
    count(inference_budget, "over_budget")
    return calls


async def attempt(pool, line, phone_id, pin, *, clock, told=None, budget=None, open_conn=None) -> Check:
    return await check_caller(open_conn or pool.connection, line, phone_id, pin, deployment_budget=budget,
                              told=set() if told is None else told, now=clock.now, monotonic=clock.monotonic,
                              sleep=clock.sleep)


async def person_state(pool, user_id) -> tuple:
    """(failures, failures_since, locked_until) of the person's phone identity."""
    async with pool.connection() as conn:
        cur = await conn.execute("SELECT failures, failures_since, locked_until FROM phone_identities "
                                 "WHERE user_id = %s", (user_id,))
        return await cur.fetchone()


async def line_state(pool, line_id) -> tuple:
    """(verify_failures, verify_failures_since, verify_paused_until) of the line."""
    async with pool.connection() as conn:
        cur = await conn.execute("SELECT verify_failures, verify_failures_since, verify_paused_until FROM phone_lines "
                                 "WHERE id = %s", (line_id,))
        return await cur.fetchone()


async def notices(pool, kind, user_id) -> list[tuple]:
    """(title, repeats, key) of the person's notices of `kind`, oldest first."""
    async with pool.connection() as conn:
        cur = await conn.execute("SELECT title, repeats, key FROM notifications WHERE kind = %s AND user_id = %s "
                                 "ORDER BY id", (kind, user_id))
        return await cur.fetchall()


async def pause_notices(pool, line_id) -> list[tuple]:
    """(user id, title, repeats) of every notice about this line's pause."""
    async with pool.connection() as conn:
        cur = await conn.execute("SELECT user_id::text, title, repeats FROM notifications WHERE kind = "
                                 "'phone.line_paused' AND key = %s ORDER BY user_id", (f"phone.line_paused:{line_id}",))
        return await cur.fetchall()


async def active_admins(pool) -> list[str]:
    async with pool.connection() as conn:
        return sorted(await notifications.admin_ids(conn))


async def free_ids(pool, n: int) -> list[str]:
    """`n` six-digit phone ids nobody in this database has."""
    async with pool.connection() as conn:
        cur = await conn.execute("SELECT phone_id FROM phone_identities")
        taken = {r[0] for r in await cur.fetchall()}
    ids: list[str] = []
    while len(ids) < n:
        candidate = f"{secrets.randbelow(10**6):06d}"
        if candidate not in taken and candidate not in ids:
            ids.append(candidate)
    return ids


# --- the kinds the inbox knows ---

def test_the_three_phone_notice_kinds():
    assert notifications.KINDS["phone.locked"] == notifications.Kind("info", "Phone sign-in was paused {n} times")
    assert notifications.KINDS["phone.line_paused"] == notifications.Kind(
        "info", "Phone sign-in was paused on lines {n} times")
    assert notifications.KINDS["phone.refused"] == notifications.Kind("info", "{n} phone calls couldn't start")


# --- who gets in ---

async def test_right_pin_member_is_verified(pool, line, member, clock):
    got = await attempt(pool, line, member.phone_id, member.pin, clock=clock)
    assert got == Check("verified", member.user_id) and isinstance(got.user_id, str)
    # The check padded itself: one sleep, for what was left of the floor.
    assert len(clock.sleeps) == 1 and 0 < clock.sleeps[0] <= VERIFY_MIN_S


async def test_unknown_id_and_wrong_pin_look_the_same(pool, line, member, spy):
    """Real clock. The same reply, the same length, and the same work: one scrypt, one membership read and one budget
    read each (against the dummy hash and DUMMY_USER_ID for the unknown id)."""
    async def timed(phone_id, pin):
        before = dict(spy)
        start = time.monotonic()
        got = await check_caller(pool.connection, line, phone_id, pin, deployment_budget=None, told=set())
        took = time.monotonic() - start
        return got, took, {name: spy[name] - before[name] for name in spy}

    [unknown_id] = await free_ids(pool, 1)
    unknown = await timed(unknown_id, member.pin)
    wrong = await timed(member.phone_id, WRONG)
    for got, took, ran in (unknown, wrong):
        assert got == MISMATCH
        assert VERIFY_MIN_S <= took < VERIFY_MIN_S + 0.5
        assert ran == {"pin_matches": 1, "dummy_hash": 1, "project_role": 1, "over_budget": 1}
    assert abs(unknown[1] - wrong[1]) < 0.1


async def test_the_unknown_id_is_checked_against_the_dummy_user(pool, line, monkeypatch, clock):
    seen = []
    real = authz.project_role

    async def role(conn, user_id, project_id, **kw):
        seen.append(user_id)
        return await real(conn, user_id, project_id, **kw)

    monkeypatch.setattr(authz, "project_role", role)
    [unknown_id] = await free_ids(pool, 1)
    assert await attempt(pool, line, unknown_id, "1357", clock=clock) == MISMATCH
    assert seen == [DUMMY_USER_ID]


async def test_a_leading_zero_id_matches_as_text(pool, line, member_042137, clock):
    """Review Focus 2: "042137" is the id; "42137" (the same number) is not."""
    caller = member_042137
    assert await attempt(pool, line, "042137", caller.pin, clock=clock) == Check("verified", caller.user_id)
    assert await attempt(pool, line, "42137", caller.pin, clock=clock) == MISMATCH


async def test_an_id_without_a_pin_or_of_a_line_counts_only_for_the_line(pool, line, clock):
    """No PIN set, or an identity whose user isn't a person (a line's own user): like an unknown id, the line counts
    the try and the person never does."""
    async with pool.connection() as conn:
        no_pin = await seed_caller(conn, line.project_id, pin=None)
        line_user = await identity.set_pin(conn, line.service_user_id, "1357")
    for _ in range(5):
        assert await attempt(pool, line, no_pin.phone_id, "1357", clock=clock) == MISMATCH
    assert await attempt(pool, line, line_user.phone_id, "1357", clock=clock) == MISMATCH
    assert (await person_state(pool, no_pin.user_id))[0::2] == (0, None)
    assert (await line_state(pool, line.id))[0] == 6


# --- the person's lock ---

async def test_five_failures_lock_for_15_minutes_and_notify_once(pool, line, member, clock):
    for _ in range(4):
        assert await attempt(pool, line, member.phone_id, WRONG, clock=clock) == MISMATCH
    assert (await person_state(pool, member.user_id))[0::2] == (4, None)
    assert await notices(pool, "phone.locked", member.user_id) == []

    assert await attempt(pool, line, member.phone_id, WRONG, clock=clock) == MISMATCH
    failures, since, locked_until = await person_state(pool, member.user_id)
    assert failures == 5 and since == clock.at and locked_until == clock.at + timedelta(minutes=15)
    locked = [(LOCK_NOTICE, 1, f"phone.locked:{member.user_id}")]
    assert await notices(pool, "phone.locked", member.user_id) == locked

    clock.advance(60)
    assert await attempt(pool, line, member.phone_id, member.pin, clock=clock) == MISMATCH   # locked: right PIN too
    for _ in range(2):
        assert await attempt(pool, line, member.phone_id, WRONG, clock=clock) == MISMATCH
    assert await person_state(pool, member.user_id) == (5, since, locked_until)   # not counted, not extended
    assert await notices(pool, "phone.locked", member.user_id) == locked          # no second notice
    assert (await line_state(pool, line.id))[0] == 8                              # the line counted every try

    clock.advance(14 * 60)   # 15 minutes after the lock began
    assert await attempt(pool, line, member.phone_id, member.pin, clock=clock) == Check("verified", member.user_id)
    assert await person_state(pool, member.user_id) == (0, None, None)


async def test_failures_past_15_minutes_start_a_new_count(pool, line, member, clock):
    for _ in range(4):
        await attempt(pool, line, member.phone_id, WRONG, clock=clock)
    clock.advance(15 * 60)
    await attempt(pool, line, member.phone_id, WRONG, clock=clock)
    assert await person_state(pool, member.user_id) == (1, clock.at, None)
    # The new window starts at its first failure and is fixed: the fifth inside it locks.
    for _ in range(3):
        await attempt(pool, line, member.phone_id, WRONG, clock=clock)
    clock.advance(15 * 60 - 1)
    await attempt(pool, line, member.phone_id, WRONG, clock=clock)
    assert await person_state(pool, member.user_id) == (5, clock.at - timedelta(seconds=15 * 60 - 1),
                                                        clock.at + timedelta(minutes=15))


async def test_a_failure_after_a_lock_ran_out_starts_a_new_count(pool, line, member, clock):
    for _ in range(5):
        await attempt(pool, line, member.phone_id, WRONG, clock=clock)
    clock.advance(15 * 60)
    assert await attempt(pool, line, member.phone_id, WRONG, clock=clock) == MISMATCH
    assert await person_state(pool, member.user_id) == (1, clock.at, None)


# --- the line's pause ---

async def test_twenty_failures_pause_the_line_and_tell_admins_once(pool, line, member, admin, clock):
    ids = await free_ids(pool, 22)
    for phone_id in ids[:19]:
        assert await attempt(pool, line, phone_id, "1357", clock=clock) == MISMATCH
    assert (await line_state(pool, line.id))[0::2] == (19, None)
    assert await pause_notices(pool, line.id) == []

    assert await attempt(pool, line, ids[19], "1357", clock=clock) == MISMATCH
    assert await line_state(pool, line.id) == (20, clock.at, clock.at + timedelta(minutes=10))
    told = await pause_notices(pool, line.id)
    assert sorted(uid for uid, _, _ in told) == await active_admins(pool) and admin in [uid for uid, _, _ in told]
    assert {(title, repeats) for _, title, repeats in told} == {(PAUSE_NOTICE, 1)}

    # Paused: every reply is the mismatch, and nothing counts, for the person or the line.
    clock.advance(60)
    assert await attempt(pool, line, member.phone_id, member.pin, clock=clock) == MISMATCH
    assert await attempt(pool, line, member.phone_id, WRONG, clock=clock) == MISMATCH
    for phone_id in ids[20:]:
        assert await attempt(pool, line, phone_id, "1357", clock=clock) == MISMATCH
    assert (await person_state(pool, member.user_id))[0] == 0
    assert await line_state(pool, line.id) == (20, clock.at - timedelta(seconds=60),
                                               clock.at - timedelta(seconds=60) + timedelta(minutes=10))
    assert await pause_notices(pool, line.id) == told

    clock.advance(9 * 60)   # 10 minutes after the pause began
    assert await attempt(pool, line, member.phone_id, member.pin, clock=clock) == Check("verified", member.user_id)


async def test_line_failures_past_10_minutes_start_a_new_count(pool, line, clock):
    for phone_id in await free_ids(pool, 19):
        await attempt(pool, line, phone_id, "1357", clock=clock)
    clock.advance(10 * 60)
    [phone_id] = await free_ids(pool, 1)
    await attempt(pool, line, phone_id, "1357", clock=clock)
    assert await line_state(pool, line.id) == (1, clock.at, None)


async def test_a_success_never_resets_the_lines_count(pool, line, member, clock):
    for phone_id in await free_ids(pool, 3):
        await attempt(pool, line, phone_id, "1357", clock=clock)
    await attempt(pool, line, member.phone_id, WRONG, clock=clock)
    assert (await person_state(pool, member.user_id))[0] == 1
    assert await attempt(pool, line, member.phone_id, member.pin, clock=clock) == Check("verified", member.user_id)
    assert (await person_state(pool, member.user_id))[0] == 0
    assert (await line_state(pool, line.id))[0] == 4


# --- a right PIN that fails a check ---

async def test_right_pin_non_member_is_a_mismatch_with_one_notice_per_call(pool, line, outsider, clock):
    told: set[str] = set()
    for _ in range(3):
        assert await attempt(pool, line, outsider.phone_id, outsider.pin, clock=clock, told=told) == MISMATCH
    title = REFUSED + "you aren't a member of its project"
    assert title == "A call to Front desk couldn't start: you aren't a member of its project"
    assert await notices(pool, "phone.refused", outsider.user_id) == [(title, 1, None)]
    assert told == {outsider.user_id}
    assert (await person_state(pool, outsider.user_id))[0] == 0
    assert (await line_state(pool, line.id))[0] == 3        # each refusal counts for the line, as any mismatch

    # The next call hands over a fresh set: it sends its own notice.
    assert await attempt(pool, line, outsider.phone_id, outsider.pin, clock=clock, told=set()) == MISMATCH
    assert await notices(pool, "phone.refused", outsider.user_id) == [(title, 1, None)] * 2
    assert (await line_state(pool, line.id))[0] == 4


async def test_right_pin_over_budget_is_a_mismatch_with_the_reason_in_the_inbox(pool, line, member, clock):
    async with pool.connection() as conn:
        await users.set_inference_budget(conn, member.user_id, 10)
        await inference_budget.record_usage(conn, member.user_id, 8, 8, model="ollama:test-model", kind="chat",
                                            estimated=False)
    await attempt(pool, line, member.phone_id, WRONG, clock=clock)
    assert (await person_state(pool, member.user_id))[0] == 1
    assert await attempt(pool, line, member.phone_id, member.pin, clock=clock) == MISMATCH
    assert await notices(pool, "phone.refused", member.user_id) == [(REFUSED + "your daily limit is used up", 1, None)]
    assert (await person_state(pool, member.user_id))[0] == 0      # a refusal resets the person's count
    assert (await line_state(pool, line.id))[0] == 2               # and counts for the line, as any mismatch


async def test_the_deployment_budget_applies_to_a_person_without_their_own(pool, line, member, clock):
    async with pool.connection() as conn:
        await inference_budget.record_usage(conn, member.user_id, 8, 8, model="ollama:test-model", kind="chat",
                                            estimated=False)
    assert await attempt(pool, line, member.phone_id, member.pin, clock=clock, budget=10) == MISMATCH
    assert await notices(pool, "phone.refused", member.user_id) == [(REFUSED + "your daily limit is used up", 1, None)]
    assert await attempt(pool, line, member.phone_id, member.pin, clock=clock) == Check("verified", member.user_id)


async def test_right_pin_without_chat_or_inactive_names_that_reason(pool, line, clock):
    async with pool.connection() as conn:
        no_chat = await seed_caller(conn, line.project_id, capabilities=("reader",))
        disabled = await seed_caller(conn, line.project_id, status="disabled")
        # Fails every check: the notice names the first, in the plan's order.
        pending_outsider = await seed_caller(conn, None, status="pending", capabilities=())
    for caller, why in ((no_chat, "your account can't use chat"), (disabled, "your account isn't active"),
                        (pending_outsider, "your account isn't active")):
        assert await attempt(pool, line, caller.phone_id, caller.pin, clock=clock) == MISMATCH
        assert await notices(pool, "phone.refused", caller.user_id) == [(REFUSED + why, 1, None)]


@pytest.mark.parametrize("way", ["refusal", "wrong PIN"])
async def test_a_refusal_pauses_a_line_at_19_as_a_wrong_pin_does(pool, line, member, outsider, admin, clock, way):
    """Ruling (fix round 1): a right PIN that is refused counts for the line like any mismatch. Otherwise a line at
    19 would pause on a wrong guess and not on a right one, and anyone who can then key their own PIN on it would learn
    the guess was right: the one fact the shared mismatch hides (spec 5.2 step 5, 5.4)."""
    async with pool.connection() as conn:
        await conn.execute("UPDATE phone_lines SET verify_failures = 19, verify_failures_since = %s WHERE id = %s",
                           (clock.at, line.id))
    caller, pin = (outsider, outsider.pin) if way == "refusal" else (member, WRONG)
    assert await attempt(pool, line, caller.phone_id, pin, clock=clock) == MISMATCH
    assert await line_state(pool, line.id) == (20, clock.at, clock.at + timedelta(minutes=10))
    assert {(title, repeats) for _, title, repeats in await pause_notices(pool, line.id)} == {(PAUSE_NOTICE, 1)}
    if way == "refusal":   # still not a failure for the person, and still one notice to them
        assert (await person_state(pool, outsider.user_id))[0] == 0
        assert await notices(pool, "phone.refused", outsider.user_id) == [
            (REFUSED + "you aren't a member of its project", 1, None)]


MISMATCHES = ["unknown id", "no PIN", "not a person", "wrong PIN", "locked, wrong PIN", "locked, right PIN",
              "refused: inactive", "refused: no chat", "refused: not a member", "refused: over budget",
              "refused again in the same call"]


async def a_try(pool, line, way: str, at: datetime) -> tuple[str, str, set[str]]:
    """(phone id, PIN, told) for one way of keying in on `line`: one of MISMATCHES, or "verified"."""
    if way == "unknown id":
        [phone_id] = await free_ids(pool, 1)
        return phone_id, "1357", set()
    async with pool.connection() as conn:
        if way == "not a person":
            return (await identity.set_pin(conn, line.service_user_id, "1357")).phone_id, "1357", set()
        caller = await seed_caller(
            conn, None if way in ("refused: not a member", "refused again in the same call") else line.project_id,
            pin=None if way == "no PIN" else "1357",
            status="disabled" if way == "refused: inactive" else "active",
            capabilities=("reader",) if way == "refused: no chat" else ("reader", "chat"))
        if way.startswith("locked"):
            await conn.execute("UPDATE phone_identities SET failures = 5, failures_since = %s, locked_until = %s "
                               "WHERE user_id = %s", (at, at + timedelta(minutes=15), caller.user_id))
        if way == "refused: over budget":
            await users.set_inference_budget(conn, caller.user_id, 10)
            await inference_budget.record_usage(conn, caller.user_id, 8, 8, model="ollama:test-model", kind="chat",
                                                estimated=False)
    pin = WRONG if way in ("wrong PIN", "locked, wrong PIN") else "1357"
    return caller.phone_id, pin, {caller.user_id} if way == "refused again in the same call" else set()


@pytest.mark.parametrize("paused", [False, True], ids=["open", "paused"])
@pytest.mark.parametrize("way", MISMATCHES + ["verified"])
async def test_every_mismatch_moves_the_lines_count_the_same_way(pool, line, clock, way, paused):
    """Every mismatch adds one to the line's count, whatever lies behind it, so the count can't tell them apart;
    during a pause nothing counts; a verified caller (who hears that they're in anyway) adds nothing."""
    if paused:
        async with pool.connection() as conn:
            await conn.execute("UPDATE phone_lines SET verify_failures = 20, verify_failures_since = %s, "
                               "verify_paused_until = %s WHERE id = %s",
                               (clock.at, clock.at + timedelta(minutes=10), line.id))
    phone_id, pin, told = await a_try(pool, line, way, clock.at)
    before = (await line_state(pool, line.id))[0]
    got = await attempt(pool, line, phone_id, pin, clock=clock, told=told)
    if paused or way != "verified":
        assert got == MISMATCH
    else:
        assert got.outcome == "verified"
    assert (await line_state(pool, line.id))[0] - before == (0 if paused or way == "verified" else 1)


async def test_a_refusal_takes_as_long_as_a_wrong_pin(pool, line, member, outsider, clock):
    """The floor covers the refusal's extra write: work plus pad is VERIFY_MIN_S for both."""
    async def took(phone_id, pin):
        start = clock.monotonic()
        got = await attempt(pool, line, phone_id, pin, clock=clock)
        return got, clock.monotonic() - start

    refusal = await took(outsider.phone_id, outsider.pin)
    wrong = await took(member.phone_id, WRONG)
    assert await notices(pool, "phone.refused", outsider.user_id) != []
    for got, length in (refusal, wrong):
        assert got == MISMATCH and length >= VERIFY_MIN_S
    assert abs(refusal[1] - wrong[1]) < 0.1


# --- two lines at the same moment (Review Focus 5) ---

class _Watching:
    """A connection that notes whether an UPDATE ran on it."""

    def __init__(self, conn) -> None:
        self._conn, self.updated = conn, False

    def __getattr__(self, name):
        return getattr(self._conn, name)

    async def execute(self, query, *args, **kwargs):
        self.updated = self.updated or str(query).lstrip().upper().startswith("UPDATE")
        return await self._conn.execute(query, *args, **kwargs)


class HeldWrites:
    """An `open_conn` whose connection, once it has run an UPDATE, keeps its transaction open (its row locks held,
    nothing committed) until `release` is set. A check started meanwhile reads the old counts and then has to wait on
    the row: the race of two lines at the same moment, made certain."""

    def __init__(self, pool) -> None:
        self.pool, self.wrote, self.release = pool, asyncio.Event(), asyncio.Event()

    @asynccontextmanager
    async def connection(self):
        async with self.pool.connection() as conn:
            watched = _Watching(conn)
            yield watched
            if watched.updated:
                self.wrote.set()
                await self.release.wait()


async def until_a_statement_waits_on_a_row(pool, timeout: float = 5.0) -> None:
    deadline = time.monotonic() + timeout
    while True:
        async with pool.connection() as conn:
            cur = await conn.execute("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                                     "AND wait_event_type = 'Lock'")
            if (await cur.fetchone())[0]:
                return
        assert time.monotonic() < deadline, "the second check never waited on the row: the race didn't happen"
        await asyncio.sleep(0.02)


async def race(pool, first, second) -> tuple[Check, Check]:
    """`first(open_conn)` writes and holds; `second()` starts, reads the old counts and waits on the row; then the
    first commits."""
    held = HeldWrites(pool)
    a = asyncio.create_task(first(held.connection))
    wrote = asyncio.create_task(held.wrote.wait())
    await asyncio.wait({a, wrote}, timeout=5, return_when=asyncio.FIRST_COMPLETED)
    wrote.cancel()
    if a.done():
        a.result()                       # the first check's own error, if it raised
    assert held.wrote.is_set(), "the first check never wrote"
    b = asyncio.create_task(second())
    await until_a_statement_waits_on_a_row(pool)
    held.release.set()
    return await asyncio.wait_for(a, 5), await asyncio.wait_for(b, 5)


@pytest.mark.parametrize("before", [3, 4])
async def test_racing_failures_lock_once(pool, line, member, clock, before):
    """Two wrong PINs on one id, from two lines, at the same moment. With room for both (3 before), both count and
    the second starts the lock; with room for one (4 before), the first locks and the second, which read the id as
    unlocked, neither counts nor notifies. Either way: locked once, at 5, with one notice."""
    other = await make_line(pool)
    for _ in range(before):
        await attempt(pool, line, member.phone_id, WRONG, clock=clock)
    got = await race(pool, lambda open_conn: attempt(pool, line, member.phone_id, WRONG, clock=clock,
                                                     open_conn=open_conn),
                     lambda: attempt(pool, other, member.phone_id, WRONG, clock=clock))
    assert got == (MISMATCH, MISMATCH)
    assert (await person_state(pool, member.user_id))[0::2] == (5, clock.at + timedelta(minutes=15))
    assert await notices(pool, "phone.locked", member.user_id) == [(LOCK_NOTICE, 1, f"phone.locked:{member.user_id}")]
    assert (await line_state(pool, line.id))[0] == before + 1 and (await line_state(pool, other.id))[0] == 1


@pytest.mark.parametrize("before", [18, 19])
async def test_racing_line_failures_pause_once(pool, line, admin, clock, before):
    async with pool.connection() as conn:
        await conn.execute("UPDATE phone_lines SET verify_failures = %s, verify_failures_since = %s WHERE id = %s",
                           (before, clock.at, line.id))
    a_id, b_id = await free_ids(pool, 2)
    got = await race(pool, lambda open_conn: attempt(pool, line, a_id, "1357", clock=clock, open_conn=open_conn),
                     lambda: attempt(pool, line, b_id, "1357", clock=clock))
    assert got == (MISMATCH, MISMATCH)
    assert await line_state(pool, line.id) == (20, clock.at, clock.at + timedelta(minutes=10))
    told = await pause_notices(pool, line.id)
    assert sorted(uid for uid, _, _ in told) == await active_admins(pool) and admin in [uid for uid, _, _ in told]
    assert {(title, repeats) for _, title, repeats in told} == {(PAUSE_NOTICE, 1)}


# --- nothing recorded, and the loop never waits ---

async def test_no_key_in_logs_or_notices(pool, line, caplog, clock):
    """Canary id and PIN through every path that writes a log line or a notice: verified, refused, locked, and the
    line's pause. Neither appears in any log line or any notice's text, key or target."""
    caplog.set_level(logging.DEBUG)
    other = await make_line(pool)                            # a line on a project the canary isn't a member of
    async with pool.connection() as conn:
        canary = await seed_caller(conn, line.project_id, phone_id="731864", pin="86420975")
    assert await attempt(pool, line, "731864", "86420975", clock=clock) == Check("verified", canary.user_id)
    assert await attempt(pool, other, "731864", "86420975", clock=clock) == MISMATCH          # refused
    for _ in range(5):
        await attempt(pool, line, "731864", "13579", clock=clock)                              # locked
    await attempt(pool, line, "731864", "86420975", clock=clock)                               # right PIN, locked
    for phone_id in await free_ids(pool, 14):
        await attempt(pool, line, phone_id, "86420975", clock=clock)                           # the line pauses
    assert (await line_state(pool, line.id))[2] is not None
    assert await notices(pool, "phone.locked", canary.user_id) and await notices(pool, "phone.refused",
                                                                                 canary.user_id)

    assert f"phone line {line.id}: verified as {canary.user_id}" in caplog.text
    assert f"phone line {line.id}: verification failed" in caplog.text
    canaries = re.compile(r"\b(731864|86420975)\b")
    assert not canaries.search(caplog.text)
    async with pool.connection() as conn:
        cur = await conn.execute("SELECT title, coalesce(body, ''), coalesce(key, ''), coalesce(target::text, '') "
                                 "FROM notifications")
        rows = await cur.fetchall()
    assert rows and not [r for r in rows if any(canaries.search(field) for field in r)]


async def test_scrypt_runs_off_the_event_loop(pool, line, member, monkeypatch):
    """Real clock. The scrypt here takes about 20 ms, too close to a tick to show, so each hash is slowed to 100 ms
    with a stand-in that then runs the real one; the dummy is rebuilt, so its scrypt is in the check too. A 20 ms
    ticker (the pacer's beat) never waits more than 80 ms: wide enough for a busy machine (R31), and a hash on the
    loop shows as 100 ms or more (130 and 146 ms measured)."""
    real_match, real_hash = identity.pin_matches, identity.hash_pin

    def slow_match(*a):
        time.sleep(0.1)
        return real_match(*a)

    def slow_hash(*a):
        time.sleep(0.1)
        return real_hash(*a)

    monkeypatch.setattr(identity, "pin_matches", slow_match)
    monkeypatch.setattr(identity, "hash_pin", slow_hash)
    identity.dummy_hash.cache_clear()
    gaps: list[float] = []
    done = asyncio.Event()

    async def ticker():
        last = time.monotonic()
        while not done.is_set():
            await asyncio.sleep(0.02)
            now = time.monotonic()
            gaps.append(now - last)
            last = now

    ticking = asyncio.create_task(ticker())
    await asyncio.sleep(0.05)
    got = await check_caller(pool.connection, line, member.phone_id, WRONG, deployment_budget=None, told=set())
    done.set()
    await ticking
    assert got == MISMATCH
    assert len(gaps) >= 10 and max(gaps) <= 0.08, f"the loop waited {max(gaps) * 1000:.0f} ms"


async def test_after_warm_a_check_runs_one_scrypt_whatever_the_answer(pool, line, member, monkeypatch, clock):
    """`warm()` builds the dummy hash before the first call. Before it, the first check builds it on every path, so
    the first answer costs the same whatever it is; after it, every check is one scrypt."""
    runs = []
    real = identity._scrypt

    def counted(*a, **k):
        runs.append(1)
        return real(*a, **k)

    monkeypatch.setattr(identity, "_scrypt", counted)
    [unknown_id] = await free_ids(pool, 1)
    for phone_id, pin in ((member.phone_id, member.pin), (unknown_id, member.pin)):
        identity.dummy_hash.cache_clear()
        runs.clear()
        await attempt(pool, line, phone_id, pin, clock=clock)
        assert len(runs) == 2                                   # the dummy's build, then the check's own
    identity.dummy_hash.cache_clear()
    await verify.warm()
    for phone_id, pin in ((member.phone_id, member.pin), (unknown_id, member.pin), (member.phone_id, WRONG)):
        runs.clear()
        await attempt(pool, line, phone_id, pin, clock=clock)
        assert len(runs) == 1


async def test_project_menu_refuses_a_caller_without_projects(pool, line, outsider, clock):
    from dataclasses import replace
    menu = replace(line, access="verified", caller_projects=True)
    assert await attempt(pool, menu, outsider.phone_id, outsider.pin, clock=clock) == MISMATCH
    assert await notices(pool, "phone.refused", outsider.user_id) == [
        (REFUSED + "you have no projects to choose from", 1, None)]
