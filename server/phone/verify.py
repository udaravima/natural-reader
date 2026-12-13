"""Checking a caller on a members-only line (spec 5.2 step 5, 5.4): do the phone id and PIN they keyed in let them in?

The caller hears one of two things: they're in, or "That didn't match." An unknown id, a wrong PIN, a locked id, a
paused line, and a right PIN whose owner may not use the line (inactive, no `chat`, not a member, over budget) all
get the same mismatch, after the same work, so neither the reply nor its timing tells a stranger which ids exist,
which are locked, or that a guessed PIN was right. Every attempt:
1. reads, on a short connection, the identity by phone id with its user, and the line's pause;
2. runs one scrypt off the event loop, against the stored hash or the dummy one;
3. reads the project role and the budget, of the person or of DUMMY_USER_ID;
4. writes, in one transaction, the counters and any notice;
5. waits out what is left of VERIFY_MIN_S.

Counting (the plan's "Counting" choice, with the Task 7 review's ruling): every mismatch counts once for the line,
a right PIN that is refused included, so the line's count, and with it the line's pause, can't tell a refusal from a
wrong PIN. Only a wrong PIN counts for the person. During a line's pause nothing counts. A right PIN resets the
person's count, refused or not, and a success never touches the line's. A refusal also goes to the person's inbox,
once per call. Each window is fixed and starts at its first failure; a lock or pause that ran out starts a new
count. Each count is one UPDATE ... RETURNING that leaves a locked id or paused line alone and reports whether
it began the lock or pause, so two calls failing at the same moment both count and only one of them sends the notice.

Nothing here logs, stores or sends a phone id or a PIN, and no statement can raise a constraint error (Postgres would
log the key): the reads and the counters touch no unique column, and the notices are ON CONFLICT DO UPDATE."""
from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Literal

from ..auth import authz
from ..services import inference_budget, notifications
from . import identity
from .store import Line

logger = logging.getLogger(__name__)

PERSON_FAILURES, PERSON_WINDOW_S, PERSON_LOCK_S = 5, 900, 900
LINE_FAILURES, LINE_WINDOW_S, LINE_PAUSE_S = 20, 600, 600
VERIFY_MIN_S = 0.5                      # every check takes at least this long, whatever its outcome
DUMMY_USER_ID = "00000000-0000-0000-0000-000000000000"   # nobody: step 3 reads for it when no one matched

LOCK_NOTICE = "Someone keyed your phone id with a wrong PIN; phone sign-in is paused for 15 minutes"


@dataclass(frozen=True)
class Check:
    outcome: Literal["verified", "mismatch"]   # a right PIN that fails a check is a "mismatch" too
    user_id: str | None = None                 # set only for "verified"


MISMATCH = Check("mismatch")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


async def warm() -> None:
    """Build the dummy hash before the first call, so no caller's check pays for it. Every check fetches the dummy
    anyway, so a check that runs before this still costs the same whatever its answer."""
    await asyncio.to_thread(identity.dummy_hash)


@dataclass(frozen=True)
class _Found:
    """Step 1's read. `user_id` and `pin_hash` are set only for a person with a PIN: an unknown id, an id with no PIN
    and an identity whose user isn't a person are all no one."""
    paused: bool
    user_id: str | None
    pin_hash: str | None
    locked: bool
    active: bool
    chat: bool


_READ = (
    "SELECT l.verify_paused_until > %(now)s, i.user_id::text, i.pin_hash, i.locked_until > %(now)s, "
    "u.kind = 'person', u.status = 'active', 'chat' = ANY(u.capabilities) "
    "FROM phone_lines l "
    "LEFT JOIN phone_identities i ON i.phone_id = %(phone_id)s::text "   # text: "042137" is not 42137
    "LEFT JOIN users u ON u.id = i.user_id "
    "WHERE l.id = %(line_id)s")


def _found(row) -> _Found:
    paused, user_id, pin_hash, locked, person, active, chat = row or (None,) * 7
    someone = bool(user_id and person and pin_hash)
    return _Found(paused=bool(paused), user_id=user_id if someone else None, pin_hash=pin_hash if someone else None,
                  locked=bool(locked), active=bool(active), chat=bool(chat))


def _failure_sql(table: str, key: str, count: str, since: str, until: str) -> str:
    """One failure, counted in one statement. It leaves a row alone while `until` is in the future (a locked id or a
    paused line: the WHERE, re-checked on the newest row when another call updated it first), restarts the count when
    the window has run out or a lock ran out, and sets `until` when the new count reaches the limit. Every SET
    expression sees the row as it was, so the new count is written out again inside the `until` CASE. RETURNING is
    true only when this statement began the lock: any row it updated had no lock in force."""
    restart = f"({since} IS NULL OR {since} <= %(window_start)s OR {until} IS NOT NULL)"
    counted = f"CASE WHEN {restart} THEN 1 ELSE {count} + 1 END"
    return (f"UPDATE {table} SET {count} = {counted}, "
            f"{since} = CASE WHEN {restart} THEN %(now)s ELSE {since} END, "
            f"{until} = CASE WHEN {counted} >= %(limit)s THEN %(until)s END "
            f"WHERE {key} = %(key)s AND ({until} IS NULL OR {until} <= %(now)s) "
            f"RETURNING {until} IS NOT NULL")


_PERSON_FAILURE = _failure_sql("phone_identities", "user_id", "failures", "failures_since", "locked_until")
_LINE_FAILURE = _failure_sql("phone_lines", "id", "verify_failures", "verify_failures_since", "verify_paused_until")
# A right PIN: the person's count starts again. No row means the id was locked since step 1 (a call on another line).
_PERSON_RESET = ("UPDATE phone_identities SET failures = 0, failures_since = NULL, locked_until = NULL "
                 "WHERE user_id = %(key)s AND (locked_until IS NULL OR locked_until <= %(now)s) RETURNING true")


async def _returned(conn, sql: str, params: dict) -> bool | None:
    """The statement's RETURNING value, or None when it updated no row."""
    cur = await conn.execute(sql, params)
    row = await cur.fetchone()
    return row[0] if row else None


async def _count(conn, sql: str, key: str, at: datetime, limit: int, window_s: int, hold_s: int) -> bool:
    """Count one failure; True when this one began the lock or pause."""
    return bool(await _returned(conn, sql, {"key": key, "now": at, "limit": limit,
                                            "window_start": at - timedelta(seconds=window_s),
                                            "until": at + timedelta(seconds=hold_s)}))


def _refusal(found: _Found, role: str | None, over: bool, *, routing: str) -> str | None:
    """Why a right PIN still can't start the call, the first that fails in the plan's order; None when it can."""
    if not found.active:
        return "your account isn't active"
    if not found.chat:
        return "your account can't use chat"
    if routing != "general" and not authz.role_at_least(role, "reader"):
        return "you have no projects to choose from" if routing == "assigned" else "you aren't a member of its project"
    if over:
        return "your daily limit is used up"
    return None


async def _settle(conn, line: Line, found: _Found, right: bool, refusal: str | None, at: datetime,
                  told: set[str]) -> Check:
    """Step 4: the counters and the notices, in the caller's transaction. Every way to a mismatch ends at the
    line's count, a refusal too: a refusal that skipped it would show, on a line one short of its pause, that a guessed
    PIN was right. The person's row is always written before the line's, so two checks never wait on each other's
    rows."""
    if found.paused:
        return MISMATCH                          # nothing counts while the line is paused
    user = found.user_id
    if right and not found.locked and await _returned(conn, _PERSON_RESET, {"key": user, "now": at}):
        if refusal is None:
            return Check("verified", user)
        if user not in told:
            await notifications.send(conn, [user], "phone.refused",
                                     title=f"A call to {line.name} couldn't start: {refusal}")
            told.add(user)
    elif user and not right and not found.locked and await _count(
            conn, _PERSON_FAILURE, user, at, PERSON_FAILURES, PERSON_WINDOW_S, PERSON_LOCK_S):
        await notifications.send(conn, [user], "phone.locked", title=LOCK_NOTICE, key=f"phone.locked:{user}")
    if await _count(conn, _LINE_FAILURE, line.id, at, LINE_FAILURES, LINE_WINDOW_S, LINE_PAUSE_S):
        await notifications.send_admins(
            conn, "phone.line_paused",
            title=f"Phone line {line.name}: sign-in paused for 10 minutes after 20 wrong PINs",
            key=f"phone.line_paused:{line.id}")
    return MISMATCH


async def check_caller(open_conn, line: Line, phone_id: str, pin: str, *, deployment_budget: int | None,
                       told: set[str], now: Callable[[], datetime] = utcnow,
                       monotonic: Callable[[], float] = time.monotonic,
                       sleep: Callable[[float], Awaitable[None]] = asyncio.sleep) -> Check:
    """Whether `phone_id` and `pin` let the caller onto `line`. `open_conn()` opens a short connection that commits
    when its block ends. `told` holds the user ids this call has already sent a refusal notice to; the service makes
    one set per call. `deployment_budget` is the default daily budget for a person without their own. `now` is the
    time the SQL sees; `monotonic` and `sleep` time the pad. A database error propagates (the call ends `error`)."""
    started = monotonic()
    at = now()
    dummy = await asyncio.to_thread(identity.dummy_hash)
    async with open_conn() as conn:
        cur = await conn.execute(_READ, {"now": at, "phone_id": phone_id, "line_id": line.id})
        found = _found(await cur.fetchone())
    matched = await asyncio.to_thread(identity.pin_matches, pin, found.pin_hash or dummy)
    right = matched and found.user_id is not None
    subject = found.user_id if right else DUMMY_USER_ID
    async with open_conn() as conn:
        if line.general_chat and line.access == "verified":
            role = None  # No project is opened. Account, chat and budget checks still apply.
        elif line.caller_projects and line.access == "verified":
            cur = await conn.execute(
                "SELECT m.role FROM project_members m JOIN phone_project_routes r ON r.project_id = m.project_id "
                "WHERE r.line_id = %s AND m.user_id = %s LIMIT 1", (line.id, subject))
            row = await cur.fetchone()
            role = row[0] if row else None
        else:
            role = await authz.project_role(conn, subject, line.project_id)
        over = await inference_budget.over_budget(conn, subject, deployment_budget)
        async with conn.transaction():
            refusal = _refusal(found, role, over, routing=line.routing)
            check = await _settle(conn, line, found, right, refusal, at, told)
    if check.outcome == "verified":
        logger.info("phone line %s: verified as %s", line.id, check.user_id)
    else:
        logger.info("phone line %s: verification failed", line.id)
    left = VERIFY_MIN_S - (monotonic() - started)
    if left > 0:
        await sleep(left)
    return check
