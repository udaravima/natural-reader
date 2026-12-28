"""Every chat read and write a turn makes (spec §5.5, §7.3).

Each function opens its own SHORT pooled connection: a reply can stream for
minutes, and holding a pooled connection that long would drain the pool.
Writes aimed at a session that was deleted mid-turn simply match no rows.
"""
from __future__ import annotations

import base64
import logging
import secrets
import time
from dataclasses import dataclass, field
from typing import Any

from psycopg.types.json import Jsonb

from ..db import get_pool
from ..llm.types import Attachment

logger = logging.getLogger(__name__)

HEARTBEAT_S = 15.0     # a running turn refreshes its claim this often (seconds)
STALE_AFTER_S = 60     # a claim older than this belongs to a dead worker (seconds)
FLUSH_EVERY_S = 2.0    # partial content is saved at most this often (seconds)
KEEP = object()        # begin_turn: leave the session's project scope as it is (ruling R5)


class NotOwner(Exception):
    """The session exists and belongs to someone else."""


class TurnInProgress(Exception):
    """Another turn holds this session's claim and its heartbeat is fresh."""


class TooManyTurns(Exception):
    """This person already has as many replies being written, in other chats, as the caller allows."""


@dataclass(frozen=True)
class NewAttachment:
    kind: str
    mime: str
    name: str
    data: bytes = field(repr=False)   # never let a stray repr/f-string dump image bytes into logs
    client_id: str | None = None
    masked: bool = False   # text only: secret values were hidden in the browser
    real_values: bool = False   # text only: the person chose to send real values, for the model of this turn

    @property
    def size(self) -> int:
        return len(self.data)


@dataclass(frozen=True)
class TurnClaim:
    session_id: str
    user_message_id: str
    assistant_message_id: str
    created_session: bool

    @property
    def turn_id(self) -> str:
        # ruling R8: the claim IS the streaming assistant message's id
        return self.assistant_message_id


@dataclass(frozen=True)
class StoredMessage:
    id: str
    role: str
    content: str
    attachments: list[dict[str, Any]]   # metadata with "ordinal" (C1 rows only)
    model: str | None = None            # the canonical model id the message was written for (begin_turn's model_id)
    tool_exchanges: list[dict[str, Any]] = field(default_factory=list)


@dataclass(frozen=True)
class SessionInfo:
    owner_id: str
    pins: list[dict[str, Any]]


def now_ms() -> int:
    return int(time.time() * 1000)


def new_message_id(prefix: str) -> str:
    return f"{prefix}-{now_ms()}-{secrets.token_hex(4)}"


def title_from_prompt(text: str) -> str:
    """The SPA's old titleFromPrompt: one line, at most 60 characters."""
    one = " ".join((text or "").split())
    if not one:
        return "New chat"
    return one if len(one) <= 60 else one[:59] + "…"


# Clears claims whose heartbeat stopped and marks their message aborted.
# %(sid)s NULL = every session (the startup pass); otherwise just that one.
_RECOVER_SQL = """
WITH stale AS (
    SELECT id, active_turn_id FROM chat_sessions
    WHERE active_turn_id IS NOT NULL
      AND active_turn_heartbeat_at < now() - make_interval(secs => %(stale_s)s::double precision)
      AND (%(sid)s::text IS NULL OR id = %(sid)s::text)
    FOR UPDATE
), cleared AS (
    UPDATE chat_sessions s SET active_turn_id = NULL, active_turn_heartbeat_at = NULL
    FROM stale WHERE s.id = stale.id
    RETURNING stale.active_turn_id AS turn_id
), aborted AS (
    UPDATE chat_messages m SET status = 'aborted', finish_reason = 'aborted'
    FROM cleared WHERE m.id = cleared.turn_id AND m.status = 'streaming'
    RETURNING m.id
)
SELECT (SELECT count(*) FROM cleared), (SELECT count(*) FROM aborted)
"""


async def _recover(conn, session_id: str | None) -> tuple[int, int]:
    cur = await conn.execute(_RECOVER_SQL, {"stale_s": STALE_AFTER_S, "sid": session_id})
    claims, aborted = await cur.fetchone()
    return claims, aborted


async def recover_stale(session_id: str | None = None) -> int:
    """Clear claims whose worker stopped heartbeating, and abort their reply
    if it was still streaming. Safe with WORKERS > 1: a live turn's heartbeat
    is never older than HEARTBEAT_S (spec §5.5). Returns the claims cleared."""
    async with get_pool().connection() as conn:
        claims, aborted = await _recover(conn, session_id)
    if claims:
        logger.warning("Cleared %d stale chat claim(s); %d streaming repl(ies) marked aborted",
                       claims, aborted)
    return claims


async def session_info(session_id: str) -> SessionInfo | None:
    async with get_pool().connection() as conn:
        cur = await conn.execute("SELECT user_id, pins FROM chat_sessions WHERE id = %s", (session_id,))
        row = await cur.fetchone()
    return SessionInfo(str(row[0]), row[1] or []) if row else None


async def session_scope(session_id: str, user_id: str) -> str | None:
    """The project the user's session is scoped to (C2.1 spec §5.1), or None."""
    async with get_pool().connection() as conn:
        cur = await conn.execute(
            "SELECT scope_project_id FROM chat_sessions WHERE id = %s AND user_id = %s", (session_id, user_id))
        row = await cur.fetchone()
    return str(row[0]) if row and row[0] is not None else None


async def set_session_scope(session_id: str, user_id: str, project_id: str | None) -> None:
    """Scope the user's session to a project, or (None) to none. Another
    user's session, or a missing one, is left alone."""
    async with get_pool().connection() as conn:
        await conn.execute("UPDATE chat_sessions SET scope_project_id = %s WHERE id = %s AND user_id = %s",
                           (project_id, session_id, user_id))


async def set_session_profile(session_id: str, profile_id: str | None, profile_name: str) -> None:
    """Record the profile the chat's turn used (chat/profile_text.py), so the chat keeps it when the default moves.
    A turn with no library profile (none, or the file's) leaves the chat as it was."""
    if profile_id is None:
        return
    async with get_pool().connection() as conn:
        await conn.execute(
            "UPDATE chat_sessions SET profile_id = %s, profile_name = %s "
            "WHERE id = %s AND (profile_id IS DISTINCT FROM %s OR profile_name IS DISTINCT FROM %s)",
            (profile_id, profile_name, session_id, profile_id, profile_name))


@dataclass(frozen=True)
class Heard:
    """How much of a reply the person heard before cutting in: its first `chars` characters."""
    message_id: str
    chars: int


async def request_stop(session_id: str, user_id: str, turn_id: str) -> bool:
    """Address the exact active reply. A delayed Stop must never end the next turn."""
    async with get_pool().connection() as conn:
        cur = await conn.execute(
            "UPDATE chat_messages m SET finish_reason = 'stop_requested' FROM chat_sessions s "
            "WHERE s.id = %s AND s.user_id = %s AND s.active_turn_id = %s "
            "AND m.session_id = s.id AND m.id = s.active_turn_id AND m.status = 'streaming' "
            "AND m.finish_reason IS DISTINCT FROM 'stop_requested' RETURNING m.id",
            (session_id, user_id, turn_id))
        return await cur.fetchone() is not None


async def stop_requested(claim: TurnClaim) -> bool:
    async with get_pool().connection() as conn:
        cur = await conn.execute(
            "SELECT finish_reason FROM chat_messages WHERE session_id = %s AND id = %s",
            (claim.session_id, claim.turn_id))
        row = await cur.fetchone()
        return row is None or row[0] == "stop_requested"


class RetryUnavailable(Exception):
    """Only the latest failed or interrupted reply can be replaced."""


async def retry_input(session_id: str, user_id: str, reply_id: str):
    """Recover the saved prompt and exact file bytes, including masking choices, after a reload."""
    async with get_pool().connection() as conn:
        cur = await conn.execute(
            "SELECT m.id, m.role, m.content, m.attachments, m.model, m.status, m.finish_reason "
            "FROM chat_messages m JOIN chat_sessions s ON s.id = m.session_id "
            "WHERE s.id = %s AND s.user_id = %s ORDER BY m.timestamp DESC, m.created_at DESC LIMIT 2",
            (session_id, user_id))
        rows = await cur.fetchall()
        if len(rows) != 2:
            return None
        reply, question = rows
        if (reply[0] != reply_id or reply[1] != "assistant" or question[1] != "user"
                or not (reply[5] in ("aborted", "error") or reply[6] in ("max-steps", "length", "interrupted"))):
            return None
        cur = await conn.execute(
            "SELECT ordinal, kind, mime, name, data FROM chat_attachments WHERE message_id = %s ORDER BY ordinal",
            (question[0],))
        files = await cur.fetchall()
        meta = question[3] or []
        if len(files) != len(meta):
            return None
        attachments = []
        for index, (ordinal, kind, mime, name, data) in enumerate(files):
            if ordinal != index:
                return None
            a = meta[index]
            attachments.append(NewAttachment(kind, mime, name, bytes(data), a.get("id"),
                                             bool(a.get("masked")), bool(a.get("real_values"))))
        return question[0], question[2], attachments, question[4]


async def begin_turn(*, session_id: str, user_id: str, model_id: str, text: str,
                     attachments: list[NewAttachment],
                     new_session_pins: list[dict] | None, scope_project_id: Any = KEEP,
                     heard: Heard | None = None, retry_of: str | None = None,
                     retry_user: str | None = None, max_active: int | None = None) -> TurnClaim:
    """Create the session if new, claim it, and write the user message (with
    attachment bytes) and the streaming assistant message — one transaction,
    committed before the first byte streams (spec §7.3). `scope_project_id`
    (a project id, or None to clear it) is saved with the claim; KEEP leaves
    the session's scope as it is. The caller checked access to it. `heard` cuts an
    earlier reply of this chat to what was played, in this transaction: a reply is
    usually saved long before it finishes playing, so sooner than this races nothing,
    and what never played must not stay in what the model remembers saying.
    `max_active` refuses the turn when that many of the person's other chats have a
    reply being written (None or 0: no limit)."""
    user_mid, asst_mid = new_message_id("u"), new_message_id("a")
    title = title_from_prompt(text)
    async with get_pool().connection() as conn:
        async with conn.transaction():
            if max_active:
                # One at a time per person, or turns arriving together would each count the others as not there yet.
                await conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"chat_turns:{user_id}",))
                cur = await conn.execute(
                    "SELECT count(*) FROM chat_sessions WHERE user_id = %s AND id <> %s AND active_turn_id IS NOT NULL "
                    "AND active_turn_heartbeat_at >= now() - make_interval(secs => %s::double precision)",
                    (user_id, session_id, STALE_AFTER_S))
                if (await cur.fetchone())[0] >= max_active:
                    raise TooManyTurns(user_id)
            cur = await conn.execute(
                # The cut title is marked 'cut': the helper's title after the first reply may replace it (§6).
                "INSERT INTO chat_sessions (id, title, title_source, model, pins, user_id) "
                "VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (id) DO NOTHING RETURNING id",
                (session_id, title, "default" if title == "New chat" else "cut", model_id,
                 Jsonb(new_session_pins or []), user_id))
            created = await cur.fetchone() is not None
            cur = await conn.execute("SELECT user_id FROM chat_sessions WHERE id = %s FOR UPDATE", (session_id,))
            row = await cur.fetchone()
            if row is None or str(row[0]) != str(user_id):
                raise NotOwner(session_id)
            await _recover(conn, session_id)
            scope_sql, scope_params = ("", []) if scope_project_id is KEEP else (
                ", scope_project_id = %s", [scope_project_id])
            cur = await conn.execute(
                "UPDATE chat_sessions SET active_turn_id = %s, active_turn_heartbeat_at = now(), "
                f"model = %s, updated_at = now(){scope_sql} WHERE id = %s AND active_turn_id IS NULL RETURNING id",
                [asst_mid, model_id, *scope_params, session_id])
            if await cur.fetchone() is None:
                raise TurnInProgress(session_id)
            if heard is not None:
                await conn.execute(
                    "UPDATE chat_messages SET content = left(content, %s), finish_reason = 'interrupted' "
                    "WHERE id = %s AND session_id = %s AND role = 'assistant' AND status <> 'streaming'",
                    (heard.chars, heard.message_id, session_id))
            # Monotonic timestamps: the UI sorts by them, and two fast turns can
            # land in the same millisecond.
            cur = await conn.execute(
                "SELECT COALESCE(MAX(timestamp), 0) FROM chat_messages WHERE session_id = %s", (session_id,))
            ts = max(now_ms(), (await cur.fetchone())[0] + 1)
            if retry_of:
                # The session lock serializes competing retries. Recheck the pair
                # after the model, budget and project checks, before replacing it.
                cur = await conn.execute(
                    "SELECT id FROM chat_messages WHERE session_id = %s "
                    "ORDER BY timestamp DESC, created_at DESC LIMIT 2", (session_id,))
                if [row[0] for row in await cur.fetchall()] != [retry_of, retry_user]:
                    raise RetryUnavailable()
                user_mid = retry_user
                await conn.execute("DELETE FROM chat_messages WHERE session_id = %s AND id = %s",
                                   (session_id, retry_of))
            else:
                meta = [{"id": a.client_id or f"att-{i}", "kind": a.kind, "name": a.name,
                         "mimeType": a.mime, "size": a.size, "ordinal": i,   # ruling R11
                         **({"masked": a.masked, "real_values": a.real_values} if a.kind == "text" else {})}
                        for i, a in enumerate(attachments)]
                await conn.execute(
                    "INSERT INTO chat_messages (id, session_id, role, content, attachments, timestamp, status, model) "
                    "VALUES (%s, %s, 'user', %s, %s, %s, 'complete', %s)",
                    (user_mid, session_id, text, Jsonb(meta), ts, model_id))
                for i, a in enumerate(attachments):
                    await conn.execute(
                        "INSERT INTO chat_attachments (message_id, ordinal, kind, mime, name, size, data) "
                        "VALUES (%s, %s, %s, %s, %s, %s, %s)",
                        (user_mid, i, a.kind, a.mime, a.name, a.size, a.data))
            await conn.execute(
                "INSERT INTO chat_messages (id, session_id, role, content, timestamp, status, model) "
                "VALUES (%s, %s, 'assistant', '', %s, 'streaming', %s)",
                (asst_mid, session_id, ts + 1, model_id))
    return TurnClaim(session_id, user_mid, asst_mid, created)


async def heartbeat(session_id: str, turn_id: str) -> bool:
    """False when this turn no longer holds the claim (taken over, or the chat was deleted)."""
    async with get_pool().connection() as conn:
        cur = await conn.execute(
            "UPDATE chat_sessions SET active_turn_heartbeat_at = now() "
            "WHERE id = %s AND active_turn_id = %s RETURNING id", (session_id, turn_id))
        return await cur.fetchone() is not None


def _json_or_null(value: Any) -> Jsonb | None:
    return Jsonb(value) if value else None


async def save_progress(message_id: str, *, content: str, thinking: str,
                        tool_calls: list | None, doc_context: dict | None,
                        tool_exchanges: list | None = None) -> None:
    async with get_pool().connection() as conn:
        await conn.execute(
            "UPDATE chat_messages SET content = %s, thinking = %s, tool_calls = %s, doc_context = %s, "
            "tool_exchanges = %s WHERE id = %s",
            (content, thinking or None, _json_or_null(tool_calls), _json_or_null(doc_context),
             _json_or_null(tool_exchanges), message_id))


async def finish_turn(claim: TurnClaim, *, status: str, finish_reason: str | None, content: str,
                      thinking: str, tool_calls: list | None, doc_context: dict | None,
                      stats: dict | None, tool_exchanges: list | None = None) -> None:
    async with get_pool().connection() as conn:
        async with conn.transaction():
            # Session before message, always — begin_turn's claim (SELECT ...
            # FOR UPDATE on the session, then _recover's message update),
            # recover_stale's CTE, and a chat DELETE's cascade all take that
            # same order. Taking message-then-session here would invert it and
            # deadlock against any of those under concurrency.
            await conn.execute(
                "UPDATE chat_sessions SET active_turn_id = NULL, active_turn_heartbeat_at = NULL, "
                "updated_at = now() WHERE id = %s AND active_turn_id = %s",
                (claim.session_id, claim.turn_id))
            # If the claim was already taken over, the UPDATE above matches
            # nothing — but this write is still this turn's own message, and
            # its content is still truthful, so writing it late is fine; it
            # just won't touch a claim that has since moved on.
            await conn.execute(
                "UPDATE chat_messages SET status = %s, finish_reason = %s, content = %s, thinking = %s, "
                "tool_calls = %s, doc_context = %s, stats = %s, tool_exchanges = %s WHERE id = %s",
                (status, finish_reason, content, thinking or None, _json_or_null(tool_calls),
                 _json_or_null(doc_context), _json_or_null(stats), _json_or_null(tool_exchanges),
                 claim.assistant_message_id))


async def add_event(session_id: str, kind: str, message: str) -> None:
    """One line of the chat's event log (the sidebar's Log). Written by the
    server now that the browser no longer saves whole sessions."""
    async with get_pool().connection() as conn:
        await conn.execute(
            "INSERT INTO chat_events (session_id, kind, message, ts) "
            "SELECT %s, %s, %s, %s WHERE EXISTS (SELECT 1 FROM chat_sessions WHERE id = %s)",
            (session_id, kind, message, now_ms(), session_id))


async def load_turn_context(session_id: str, *, exclude: tuple[str, ...]
                            ) -> tuple[list[dict], list[StoredMessage]]:
    """The session's pins and its finished history, oldest first, without the
    current turn's own two messages. Attachment METADATA only; bytes are
    fetched later for the attachments that survive trimming (spec §5.2)."""
    async with get_pool().connection() as conn:
        cur = await conn.execute("SELECT pins FROM chat_sessions WHERE id = %s", (session_id,))
        row = await cur.fetchone()
        pins = (row[0] if row else None) or []
        cur = await conn.execute(
            "SELECT id, role, content, attachments, model, tool_exchanges FROM chat_messages "
            "WHERE session_id = %s AND role IN ('user', 'assistant') AND status <> 'streaming' "
            "AND NOT (id = ANY(%s)) "
            "ORDER BY timestamp, CASE role WHEN 'user' THEN 1 ELSE 3 END, created_at, id",
            (session_id, list(exclude)))
        rows = await cur.fetchall()
    history: list[StoredMessage] = []
    for mid, role, content, atts, model, exchanges in rows:
        if role == "assistant" and not (content or "").strip():
            continue   # a failed or empty reply adds nothing the model can use
        meta = [a for a in (atts or []) if isinstance(a, dict) and "ordinal" in a]
        ex = [e for e in (exchanges or []) if isinstance(e, dict) and isinstance(e.get("calls"), list)]
        history.append(StoredMessage(mid, role, content or "", meta, model, ex))
    return pins, history


async def load_attachment_bytes(wanted: list[tuple[str, int]]) -> dict[tuple[str, int], Attachment]:
    if not wanted:
        return {}
    async with get_pool().connection() as conn:
        cur = await conn.execute(
            "SELECT a.message_id, a.ordinal, a.kind, a.mime, a.name, a.data FROM chat_attachments a "
            "JOIN unnest(%s::text[], %s::int[]) AS w(mid, ord) "
            "ON a.message_id = w.mid AND a.ordinal = w.ord",
            ([w[0] for w in wanted], [w[1] for w in wanted]))
        rows = await cur.fetchall()
    return {(mid, ordinal): Attachment(kind, mime, base64.b64encode(bytes(data)).decode("ascii"), name)
            for mid, ordinal, kind, mime, name, data in rows}
