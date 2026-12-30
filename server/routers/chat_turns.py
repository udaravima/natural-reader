"""POST /v1/chat/sessions/{id}/turns — one chat turn, streamed as SSE (spec §6, §7).

Everything that can refuse does so BEFORE the first byte, as an ordinary HTTP
refusal (§7.2): 503 no_providers, 413 too_large, 422 invalid_request /
invalid_attachment / empty_message / model_not_allowed / attachment_unsupported,
404 not_found (the chat, or a project chat's project: C2.1 spec §5.1),
429 budget_exhausted, 409 turn_in_progress. After the first byte, failures
arrive as an `error` event.
"""
from __future__ import annotations

import asyncio
import base64
import binascii
import inspect
import json
import logging
import os
from typing import Annotated, Any, AsyncGenerator, AsyncIterator, Awaitable, Callable, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path as PathParam, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from starlette.types import Receive, Scope, Send

from ..auth.authz import require_project_role
from ..auth.capabilities import may_talk
from ..auth.deps import Principal, check_capability, require_capability
from ..chat import store
from ..chat.config import get_chat_config
from ..chat.orchestrator import TurnRequest, abandon_turn, run_turn
from ..db import get_pool, is_ready
from ..http_body import COUNTS_ITS_OWN, read_capped_body
from ..http_errors import refusal
from ..llm.router import get_router
from ..llm.types import Attachment, CallSettings, Capabilities
from ..services import inference_budget, model_router, model_settings, user_defaults

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/v1/chat/sessions", tags=["chat-turns"])

SessionId = Annotated[str, PathParam(pattern=r"^[A-Za-z0-9._-]{1,128}$")]
NOT_FOUND = "This chat doesn't exist or you don't have access."
INTERNAL_ERROR_MESSAGE = "Something went wrong on the server."
# Seconds of silence (a tool running, a long prompt evaluation before the
# first token) after which an SSE comment frame is sent, so a proxy's idle
# timeout (nginx proxy_read_timeout 60 s, Cloudflare 100 s) doesn't cut a
# legitimate reply (final review I4). readEvents drops frames with no `data:`.
SSE_KEEPALIVE_S = 15.0
KEEPALIVE_FRAME = b": keep-alive\n\n"
_STOPPING: set[asyncio.Future] = set()   # run_turn steps finishing their cleanup after a hang-up


class AttachmentIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str | None = Field(default=None, max_length=100)
    kind: Literal["image", "audio", "text"]
    mime: str = Field(min_length=3, max_length=100)
    name: str = Field(default="", max_length=255)
    size: int = Field(default=0, ge=0)
    base64: str
    masked: bool = False   # text only: the browser hid secret values before sending
    real_values: bool = False   # text only: the person chose "Send real values" for this model, with something masked


TEXT_FILE_MAX_BYTES = 65_536       # one text file, UTF-8 bytes
TEXT_MESSAGE_MAX_BYTES = 131_072   # all the text files of one message


class MessageIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: str = Field(default="", max_length=100_000)
    attachments: list[AttachmentIn] = Field(default_factory=list, max_length=10)


class SettingsIn(BaseModel):
    """Legacy wire format. Validated for compatibility, never forwarded to a provider."""
    model_config = ConfigDict(extra="forbid")
    think: Literal["off", "on", "low", "medium", "high"] = "off"
    num_ctx: int | None = Field(default=None, ge=256, le=2_097_152)
    keep_alive: str | int | None = None
    num_predict: int | None = Field(default=None, ge=1, le=1_000_000)


class WebIn(BaseModel):
    """The user's yes to a web search (C2.1 spec 5.8), for this turn only: the query they typed, or read on the
    offer card. The app runs it before the model's first step."""
    model_config = ConfigDict(extra="forbid")
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]


class DiagramFixIn(BaseModel):
    """The details of a diagram that failed to draw (Fix diagram): sent to the model as fenced data."""
    model_config = ConfigDict(extra="forbid")
    source: str = Field(min_length=1, max_length=20000)
    error: str = Field(min_length=1, max_length=1000)


class ContextIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    doc_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    # C2.1 (ruling R5): a project scopes the chat; null clears its scope;
    # left out, the chat keeps the scope it has.
    project_id: UUID | None = None
    # Explicit on every turn. Never widen a stored session's scope implicitly.
    project_files: dict[UUID, list[UUID]] | None = None
    project_ids: list[UUID] | None = Field(default=None, min_length=1)
    library: bool = Field(default=False, strict=True)
    timezone: str | None = Field(default=None, max_length=64)
    web: WebIn | None = None
    diagram_fix: DiagramFixIn | None = None
    spoken: bool = False   # the reply will be read aloud in the speech window
    # The profile picked for this chat (profile library spec): one that is gone or off is not an error, the turn
    # uses the chat's own or the default, and its `start` event says which.
    profile_id: str | None = Field(default=None, max_length=64)

    def requested_scope(self) -> Any:
        """The scope this turn asks for: a project id, None, or store.KEEP."""
        if self.library or self.project_ids:
            return None  # clear a previously stored project
        if "project_id" not in self.model_fields_set:
            return store.KEEP
        return str(self.project_id) if self.project_id is not None else None


class NewSessionIn(BaseModel):
    """Ruling R4: used only when this turn creates the session."""
    model_config = ConfigDict(extra="forbid")
    pins: list[dict[str, Any]] = Field(default_factory=list, max_length=6)


class HeardIn(BaseModel):
    """How much of an earlier reply was played before the person cut in (store.Heard)."""
    model_config = ConfigDict(extra="forbid")
    message_id: str = Field(min_length=1, max_length=100)
    chars: int = Field(ge=0)


class TurnIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: MessageIn
    background: bool = False
    retry_of: str | None = Field(default=None, min_length=1, max_length=100)
    model: str = Field(min_length=1, max_length=300)
    settings: SettingsIn = Field(default_factory=SettingsIn)
    # The thinking level the person picked; left out, the admin's default. Never above what the admin allows
    # (user_defaults.allowed_think). Not `settings.think`: older browsers send "off" there without anyone choosing it.
    think: Literal["off", "on", "low", "medium", "high"] | None = None
    context: ContextIn = Field(default_factory=ContextIn)
    session: NewSessionIn | None = None
    heard: HeardIn | None = None


def _decode(attachments: list[AttachmentIn]) -> list[store.NewAttachment]:
    out = []
    text_total = 0
    for a in attachments:
        label = a.name or "An attachment"
        if not a.mime.startswith(f"{a.kind}/"):
            raise refusal(422, "invalid_attachment", f"{label} is not a valid {a.kind} file.")
        try:
            data = base64.b64decode(a.base64, validate=True)
        except (binascii.Error, ValueError):
            data = b""
        if not data:
            raise refusal(422, "invalid_attachment", f"{label} could not be read.")
        if a.real_values and a.kind != "text":
            raise refusal(422, "invalid_attachment", f"{label} can't carry real values: only text files do.")
        if a.kind == "text":
            # The decoded bytes decide, never the client's `size`.
            if b"\x00" in data or not _is_utf8(data):
                raise refusal(422, "invalid_attachment", f"{label} isn't a text file.")
            if len(data) > TEXT_FILE_MAX_BYTES:
                raise refusal(422, "invalid_attachment", f"{label} is over 64 KB.")
            text_total += len(data)
            if text_total > TEXT_MESSAGE_MAX_BYTES:
                raise refusal(422, "invalid_attachment", "The attached text is over 128 KB.")
        out.append(store.NewAttachment(kind=a.kind, mime=a.mime, name=a.name, data=data, client_id=a.id,
                                       masked=a.masked and a.kind == "text",
                                       real_values=a.real_values and a.kind == "text"))
    return out


def _is_utf8(data: bytes) -> bool:
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return False
    return True


async def _budget_state_if_over(user_id: str, budget: int | None) -> dict | None:
    try:
        async with get_pool().connection() as conn:
            if await inference_budget.over_budget(conn, user_id, budget):
                return await inference_budget.budget_state(conn, user_id, budget)
    except Exception:
        # Fail open — chat must survive a Postgres hiccup here (today's gateway rule).
        logger.warning("Budget pre-check failed (fail-open)", exc_info=True)
    return None


async def _turn_settings(spoken: bool, think: str | None) -> tuple[model_settings.ModelsSettings, CallSettings]:
    """The admin's model settings and the turn's thinking level (`think`: the person's pick), read once per turn on a
    short connection of its own (this route streams, so it holds none). Fail-open: if the row can't be read, the
    environment's values apply, with thinking off."""
    try:
        async with get_pool().connection() as conn:
            models = await model_settings.load_models_settings(conn, os.environ)
            if spoken:
                return models, CallSettings(think="off")
            try:
                defaults = await user_defaults.effective(conn)
                return models, CallSettings(think=user_defaults.allowed_think(defaults["values"], think))
            except Exception:
                logger.warning("Unable to read thinking policy, using off", exc_info=True)
                return models, CallSettings()
    except Exception:  # noqa: BLE001 — chat must survive a Postgres hiccup here
        logger.warning("The model settings couldn't be read: using the environment's", exc_info=True)
        return model_settings.from_env(), CallSettings()


async def _check_project(session_id: str, principal: Principal, project_id: str, session_exists: bool) -> None:
    """Spec §5.1, every project turn: the same check as the project document
    routes (a non-member admin is refused too). Refused, the chat falls back
    to general chat: its stored scope is cleared, and the 404 is raised."""
    try:
        async with get_pool().connection() as conn:
            await require_project_role(conn, principal, project_id, None, admin_ok=False)
    except HTTPException as e:
        if e.status_code == 404 and session_exists:
            await store.set_session_scope(session_id, principal.user_id, None)
        raise


async def _capabilities(llm: Any, model_id: str) -> Capabilities:
    try:
        return await llm.capabilities(model_id)
    except Exception:  # noqa: BLE001 — unknown means nothing is refused
        logger.warning("Capability lookup failed for %s (fail-open)", model_id, exc_info=True)
        return Capabilities()


def _frame(ev: dict) -> bytes:
    return f"data: {json.dumps(ev, ensure_ascii=False, separators=(',', ':'))}\n\n".encode()


async def _stop(pending: asyncio.Future | None, events: AsyncGenerator[dict, None]) -> None:
    """Close run_turn as a disconnect does: a hang-up saves `aborted`.

    `pending` is the __anext__ still in flight, if any. Cancelling it raises
    CancelledError inside run_turn where it waits, and run_turn's own finally
    saves `aborted` and releases the claim; then it is closed. Otherwise
    run_turn is suspended at a yield (or already finished) and aclose() does
    the same from there. Trap: a cancelled request scope (anyio) re-cancels
    every await. If that interrupts the wait below, run_turn is still running
    its own cleanup in `pending`; calling aclose() on it then would raise
    "already running", so the cancellation propagates instead and `pending`
    finishes the cleanup on its own."""
    if pending is not None:
        if not pending.done():
            pending.cancel()
            _STOPPING.add(pending)   # a strong reference, in case the wait below is interrupted
            pending.add_done_callback(_STOPPING.discard)
            await asyncio.wait({pending})
        if not pending.cancelled():
            pending.exception()   # retrieved: an unread failure would log "never retrieved"
    await events.aclose()


async def _sse(events: AsyncGenerator[dict, None]) -> AsyncIterator[bytes]:
    """Frame each orchestrator event as one SSE `data:` line, always ending
    with `[DONE]` (ruling R5). `error` is terminal in `events` itself, but if
    the orchestrator raises OUT of its own handling (a bug, not a refusal) we
    still owe the client a terminal frame instead of a bare disconnect — never
    the exception's text, only a generic internal_error (spec §10).

    Keep-alive (final review I4): after SSE_KEEPALIVE_S seconds with no event,
    a comment frame. Trap: the wait for the next event must never be
    cancelled by that timer, because cancelling an async generator's pending
    __anext__ closes the generator, i.e. ends the turn. So each __anext__ runs
    as its own task, and a timeout just waits on the SAME task again. The
    first event is awaited directly: run_turn reaches its first yield without
    suspending, so once _sse has started, run_turn has too, and its own finally
    owns the end of the turn (see _EagerCloseStreamingResponse)."""
    seq = 0
    pending: asyncio.Future | None = None
    try:
        try:
            ev = await events.__anext__()
            while True:
                seq = ev.get("seq", seq + 1)
                yield _frame(ev)
                pending = asyncio.ensure_future(events.__anext__())
                while not (await asyncio.wait({pending}, timeout=SSE_KEEPALIVE_S))[0]:
                    yield KEEPALIVE_FRAME
                step, pending = pending, None
                try:
                    ev = step.result()
                except StopAsyncIteration:
                    break
        finally:
            # A client that hangs up closes run_turn too, which saves `aborted`.
            await _stop(pending, events)
    except StopAsyncIteration:
        pass   # run_turn ended before its first event (it never does today)
    except Exception:
        logger.exception("Chat turn stream failed unexpectedly")
        yield _frame({"type": "error", "seq": seq + 1, "code": "internal_error",
                      "message": INTERNAL_ERROR_MESSAGE})
    yield b"data: [DONE]\n\n"


class _EagerCloseStreamingResponse(StreamingResponse):
    """Controller ruling: Starlette 0.52.1's StreamingResponse never acloses
    its body_iterator on a client disconnect. On disconnect it cancels a task
    group racing `listen_for_disconnect` against `stream_response` (or, on
    newer ASGI spec versions, lets a failed `send` raise OSError) — and ASGI
    delivers the disconnect on its own schedule, independent of what the SSE
    generator happens to be doing at that instant. Land it while
    `stream_response` is between chunks (awaiting `send`, not awaiting the
    generator's own `__anext__`) and the generator is simply abandoned,
    still suspended at its last `yield`, with nothing left to resume `_sse` /
    `run_turn` and release the turn's claim — until CPython's GC happens to
    finalize the orphaned generator, which is unbounded, and long enough in
    practice that every later message in that chat gets 409 turn_in_progress
    meanwhile (the heartbeat task keeps the claim looking alive). Force it
    deterministically instead: whatever `__call__` returns through (normal
    completion, the disconnect race described above, or another exception),
    close the body iterator ourselves. A second close (`_sse` already closed
    run_turn) is a no-op on an exhausted or already-closed async generator.

    Final review I1: the disconnect can also land before `_sse` ever starts
    (while `http.response.start` is being sent). Closing a generator that
    never started runs none of its body, so run_turn never starts either and
    nothing would release the claim begin_turn already committed. If run_turn
    is still unstarted after the close, `abandon` ends the turn instead.
    Never both: once run_turn has started, its own finally owns that.
    """

    def __init__(self, content: AsyncIterator[bytes], *, turn: AsyncGenerator[dict, None],
                 abandon: Callable[[], Awaitable[None]], **kwargs: Any) -> None:
        super().__init__(content, **kwargs)
        self._turn = turn
        self._abandon = abandon

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            await self.body_iterator.aclose()
            if inspect.getasyncgenstate(self._turn) == inspect.AGEN_CREATED:
                await self._turn.aclose()   # so nothing can start it later
                await self._abandon()


# Browser text turns outlive the streaming HTTP response. Talk and older
# clients retain disconnect-to-cancel semantics. The database remains the
# source of truth for a reopened chat, including on another worker.
_WRITERS: dict[str, asyncio.Task] = {}


async def stop_background_replies() -> None:
    """Give detached turns a chance to persist partial answers before shutdown."""
    tasks = list(_WRITERS.values())
    for task in tasks:
        if not task.cancelling():
            task.cancel()
    if tasks:
        _, pending = await asyncio.wait(tasks, timeout=5)
        if pending:
            logger.warning("%d background replies still stopping at shutdown", len(pending))


class _BackgroundReply(StreamingResponse):
    def __init__(self, events, claim: store.TurnClaim, **kwargs):
        self.frames: asyncio.Queue[bytes | None] = asyncio.Queue(maxsize=256)
        self.attached = True
        super().__init__(self._read(), **kwargs)
        self.headers["X-Chat-Turn"] = claim.turn_id
        task = asyncio.create_task(self._write(events, claim))
        _WRITERS[claim.turn_id] = task
        task.add_done_callback(lambda _: _WRITERS.pop(claim.turn_id, None))

    def _publish(self, frame: bytes | None):
        if not self.attached:
            return
        if self.frames.full():
            # A stalled connection falls back to polling the saved reply.
            self.attached = False
            self.frames.get_nowait()
            frame = None
        self.frames.put_nowait(frame)

    async def _write(self, events, claim):
        writer = asyncio.current_task()

        async def watch_stop():
            while True:
                await asyncio.sleep(store.FLUSH_EVERY_S)
                try:
                    if await store.stop_requested(claim) and not writer.cancelling():
                        writer.cancel()
                        return
                except Exception:
                    logger.warning("Could not check stop request for %s", claim.turn_id, exc_info=True)

        watch = asyncio.create_task(watch_stop())
        try:
            async for frame in _sse(events):
                self._publish(frame)
        finally:
            watch.cancel()
            self._publish(None)
            await asyncio.gather(watch, return_exceptions=True)

    async def _read(self):
        while (frame := await self.frames.get()) is not None:
            yield frame

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.attached = False


@router.post("/{session_id}/turns/{turn_id}/stop")
async def stop_turn(session_id: SessionId, turn_id: str,
                    principal: Principal = Depends(require_capability("chat"))):
    if not await store.request_stop(session_id, principal.user_id, turn_id):
        raise refusal(404, "not_found", NOT_FOUND)
    task = _WRITERS.get(turn_id)
    if task and not task.cancelling():
        task.cancel()
    return {"stopping": True}


@router.post("/{session_id}/turns", max_body_size=COUNTS_ITS_OWN)
async def post_turn(session_id: SessionId, request: Request,
                    principal: Principal = Depends(require_capability("chat"))):
    if not is_ready():
        raise refusal(503, "db_unavailable", "Chat is offline: the database is unavailable.")
    llm = get_router()
    if not llm.has_providers():
        raise refusal(503, "no_providers", "No model provider is configured.")
    cfg = get_chat_config()
    raw = await read_capped_body(request, cfg.max_request_mb)
    try:
        body = TurnIn.model_validate_json(raw)
    except ValidationError as e:
        raise refusal(422, "invalid_request", "The request is malformed.",
                      errors=e.errors(include_url=False, include_input=False, include_context=False))
    selected = tuple(dict.fromkeys(body.context.project_ids or ()))
    filters = body.context.project_files or {}
    if not set(filters).issubset(selected) or any(not ids for ids in filters.values()):
        raise refusal(422, "invalid_request", "Select files only within selected projects.")
    if selected:
        check_capability(principal, "reader")
        if body.context.library or body.context.project_id or body.context.doc_id:
            raise refusal(422, "invalid_request", "Choose one document scope.")
    if body.context.library:
        check_capability(principal, "reader")
        if body.context.project_id is not None:
            raise refusal(422, "invalid_request", "Choose a project or the whole library.")
    if body.context.spoken and not may_talk(principal.capabilities):
        raise HTTPException(status_code=403, detail={"error": "missing_capability", "capability": "talk"})

    # Ruling R4/ownership order: session_info() only informs refusals BEFORE
    # begin_turn; begin_turn's own NotOwner (below) is the actual authority,
    # so a non-owner never learns whether the chat exists either way.
    info = await store.session_info(session_id)
    if info is not None and info.owner_id != principal.user_id:
        raise refusal(404, "not_found", NOT_FOUND)
    retry_user = None
    if body.retry_of:
        prior = await store.retry_input(session_id, principal.user_id, body.retry_of)
        if prior is None:
            raise refusal(409, "retry_unavailable", "This reply has changed. Reopen the chat to see the latest reply.")
        retry_user, text, attachments, original_model = prior
        if any(a.real_values for a in attachments) and original_model != llm.canonical_id(body.model):
            raise refusal(422, "invalid_request", "Choose the original model to retry with unmasked values.")
    else:
        text = body.message.content
        attachments = _decode(body.message.attachments)
    pins = info.pins if info is not None else (body.session.pins if body.session else [])
    if not text.strip() and not attachments and not pins:
        raise refusal(422, "empty_message", "Type a message or attach something first.")
    # The environment's list, the console's narrowing of it, then the provider's own list: the checks a phone call
    # and a line's save make too (model_settings.model_refusal, R10.10).
    models, settings = await _turn_settings(body.context.spoken, body.think)
    why = await model_settings.model_refusal(models, body.model, llm)
    if why == "not_listed":
        raise refusal(422, "model_not_allowed", "This model isn't available.")
    if why is not None:
        raise refusal(422, "model_not_allowed", "That model isn't available on this server.")
    model_id = llm.canonical_id(body.model)
    caps = await _capabilities(llm, model_id)
    for kind, flag, word in (("image", caps.vision, "images"), ("audio", caps.audio, "audio")):
        if flag is False and any(a.kind == kind for a in attachments):
            raise refusal(422, "attachment_unsupported", f"This model can't read {word}.", kind=kind)
    budget = model_router.get_config().daily_token_budget
    state = await _budget_state_if_over(principal.user_id, budget)
    if state is not None:
        raise refusal(429, "budget_exhausted", "Daily inference budget exhausted.", **state)
    # The project scope, checked before anything is written (spec §5.1, §5.10).
    if selected:
        async with get_pool().connection() as conn:
            row = await (await conn.execute(
                "SELECT count(*) FROM project_members WHERE user_id=%s AND project_id=ANY(%s)",
                (principal.user_id, list(selected)))).fetchone()
            if row[0] != len(selected):
                raise refusal(404, "not_found", "A selected project is unavailable. Choose projects again.")
    requested = body.context.requested_scope()
    project_id = requested if requested is not store.KEEP else (
        await store.session_scope(session_id, principal.user_id) if info is not None else None)
    if project_id is not None:
        await _check_project(session_id, principal, project_id, session_exists=info is not None)
    try:
        claim = await store.begin_turn(
            session_id=session_id, user_id=principal.user_id, model_id=model_id,
            text=text, attachments=attachments,
            retry_of=body.retry_of, retry_user=retry_user,
            heard=store.Heard(body.heard.message_id, body.heard.chars) if body.heard else None,
            new_session_pins=body.session.pins if body.session else None, scope_project_id=requested,
            max_active=cfg.max_active_turns)
    except store.TooManyTurns:
        n = cfg.max_active_turns
        raise refusal(429, "too_many_turns",
                      f"You already have {n} {'reply' if n == 1 else 'replies'} being written. "
                      "Wait for one to finish, or stop one.", limit=n)
    except store.RetryUnavailable:
        raise refusal(409, "retry_unavailable", "This reply has changed. Reopen the chat to see the latest reply.")
    except store.NotOwner:
        raise refusal(404, "not_found", NOT_FOUND)
    except store.TurnInProgress:
        raise refusal(409, "turn_in_progress", "A reply is still being written in this chat.")

    req = TurnRequest(
        user_id=principal.user_id, session_id=session_id, model_id=model_id, text=text,
        attachments=tuple(Attachment(a.kind, a.mime, base64.b64encode(a.data).decode("ascii"), a.name)
                          for a in attachments),
        real_values=any(a.real_values for a in attachments),
        settings=settings,
        doc_id=body.context.doc_id, timezone=body.context.timezone, project_id=project_id,
        library=body.context.library, project_ids=tuple(map(str, selected)),
        project_files={str(k): frozenset(map(str, v)) for k, v in filters.items()},
        interactive=body.background,
        web_query=body.context.web.query if body.context.web else None, spoken=body.context.spoken,
        diagram_fix=(body.context.diagram_fix.source, body.context.diagram_fix.error)
        if body.context.diagram_fix else None,
        profile_id=body.context.profile_id)
    events = run_turn(req, claim, router=llm, cfg=cfg, deployment_budget=budget)
    headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    if body.background and not body.context.spoken:
        return _BackgroundReply(events, claim, media_type="text/event-stream", headers=headers)
    return _EagerCloseStreamingResponse(_sse(events), turn=events, abandon=lambda: abandon_turn(req, claim),
                                        media_type="text/event-stream", headers=headers)
