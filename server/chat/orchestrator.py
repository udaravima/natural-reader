"""One chat turn, server-side (spec §5.1).

run_turn is an async generator of event dicts (spec §6); routers/chat_turns.py
frames them as SSE. Per step: stream one model call; if it asked for tools, run
them and go again; after CHAT_MAX_TOOL_ROUNDS rounds (CHAT_PROJECT_MAX_TOOL_ROUNDS
in a project chat), one last step with tools OFF, so the turn always ends in
an answer (the OpenAI Agents SDK max_turns idea). An offer to search the web
ends the turn; if its round wrote no text, the model first gets that same
tools-off step to write its answer, and the card follows the text (C2.1 Task
22). Provider and tool failures become an `error` event or a tool error the
model sees; they never escape. A
disconnect (the Stop button, a closed tab) arrives as cancellation: the
partial reply is saved `aborted` and the claim is released, even though the
task is being torn down (spec §5.4).
"""
from __future__ import annotations

import asyncio
import functools
import json
import logging
import math
import os
import re
import time
from contextlib import aclosing
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from typing import Any, AsyncIterator

from ..db import get_pool
from ..llm.router import UnknownModel
from ..llm.types import (Attachment, CallSettings, Capabilities, FeatureDropped, Finish, Message,
                         ProviderError, ProviderTimeout, ProviderUnavailable, ReasoningDelta,
                         TextDelta, ToolCall, ToolCallReady, ToolSpec, Usage)
from ..services import (app_identity, chat_options, chat_media, deployment_settings, doc_pipeline,
                        inference_budget, model_settings, user_memory)
from ..services.doc_outlines import Outline, load_outlines
from ..services.doc_search import ReadableDoc, readable_doc
from ..services.inference_limits import get_limits
from . import profile_text, store, titles
from .timings import TurnTimings
from .config import ChatConfig
from .context import TurnInput, build_context, history_real_values, today_text
from .evidence import EvidencePool
from .privacy import PrivacyEnvelope
from .pending_web import PendingWeb
from .project_map import ProjectMap, build_doc_outline_map, build_map
from .project_scope import ProjectScope, load_library_scope, load_project_scope, load_selected_scope
from .prompt import OUTLINE, document_tools_offered
from .strategies import pages_per_call_for
from .reader import BatchCall, ReaderConfig, get_reader_config, resolve_model
from .sources import answer_sources, sources_by_document, web_sources
from .store import TurnClaim, title_from_prompt
from .tools import ToolContext, ToolRun, TurnTools, available_tools, offered_on, result_text, tool_spec, with_message
from .tools.scope import scope_docs
from .web_consent import (APP_WEB_CALL_ID, app_web_search, clean_query, offer_note, search_possible,
                          web_offer)

logger = logging.getLogger(__name__)

ERROR_TEXT = {
    "provider_unavailable": "Can't reach the model provider.",
    "provider_timeout": "The model provider stopped responding.",
    "budget_exhausted": "Daily inference budget exhausted.",
    "model_not_allowed": "That model isn't available on this server.",
    "internal_error": "Something went wrong on the server.",
}
# Ruling R1: what today's toasts said when a model rejected a feature.
_FEATURE_NOTICE = {
    "tools": ("tools_unsupported", "This model rejected tools — answered without them."),
    "thinking": ("thinking_unsupported", "This model rejected thinking — answered without it."),
    "think_level": ("think_level_unsupported", "This model rejected the thinking level — used plain thinking."),
    "system": ("system_role_unsupported",
               "This model has no system role — its instructions were sent at the start of your message."),
}
_FEATURE_LOG = {"tools": "tool-fallback", "thinking": "think-fallback", "think_level": "think-fallback",
                "system": "system-fallback"}
# The notice sent when the daily budget keeps an offer turn from writing its answer (the card is still shown).
ANSWER_SKIPPED_NOTICE = "Daily inference budget exhausted — no written answer for this offer."
# A step whose reply was only a control token, when it isn't asked again (the turn's one retry is spent).
NO_ANSWER_NOTICE = "The model sent no answer. Try sending your message again."
# Added to the results of the last tool round (v2.3 Task A). Worded to match
# the rule in server/chat/prompt.py ("When the message says the tool rounds are
# over, answer from what you have"), and put in the result's "message" (with_message).
LAST_ROUND_NOTE = ("The tool rounds are over for this answer: answer now from what you found, "
                   "and say what you could not find.")

_BACKGROUND: set[asyncio.Task] = set()   # end-of-turn saves that outlive a cancelled request


async def drain_background(timeout: float) -> int:
    """Wait for the end-of-turn saves in `_BACKGROUND`, including ones added
    while waiting, until none are left or `timeout` seconds pass. Returns how
    many are still pending (used at shutdown, before the pool closes)."""
    deadline = time.monotonic() + timeout
    while _BACKGROUND:
        left = deadline - time.monotonic()
        if left <= 0:
            break
        await asyncio.wait(list(_BACKGROUND), timeout=left)
    return len(_BACKGROUND)


# A small model (llama3.2:3b) sometimes writes its tool call as reply text,
# `{"name": ..., "parameters": {...}}`, often in a ```json fence. A step's
# opening text is held while it could still be one, up to this many characters.
TEXT_TOOLCALL_PROBE_CHARS = 2000
_FENCE_OPEN = re.compile(r"```[\w+-]*")
_FENCED = re.compile(r"```[\w+-]*\s*(.*?)\s*(?:```)?", re.DOTALL)
# A model's own control token leaking as reply text (gemma4 at its default sampling sometimes answers a tool result
# with nothing but `<|tool_response>`): `<|name>`, `<|name|>` or `<name|>`. A reply made only of such tokens is
# dropped and its step retried once; it is never shown, saved or spoken.
_CONTROL_TOKEN = r"(?:<\|[a-z_]+\|?>|<[a-z_]+\|>)"
_CONTROL_ONLY = re.compile(rf"\s*{_CONTROL_TOKEN}(?:\s*{_CONTROL_TOKEN})*\s*")
_CONTROL_SO_FAR = re.compile(rf"\s*(?:{_CONTROL_TOKEN}\s*)*(?:<(?:\|(?:[a-z_]+\|?)?|[a-z_]+\|?)?)?")   # could still be only tokens
CONTROL_PROBE_CHARS = 64


@dataclass(frozen=True)
class TurnRequest:
    user_id: str
    session_id: str
    model_id: str                         # canonical provider:name
    text: str
    attachments: tuple[Attachment, ...]
    settings: CallSettings
    doc_id: str | None
    timezone: str | None
    # A project chat (C2.1 spec §5.1): access checked by the route this turn.
    # The document tools then read the project's documents, not the open one.
    project_id: str | None = None
    # The user said yes to this web search (context.web, C2.1 spec 5.8): the app runs it before the first step.
    web_query: str | None = None
    # Fix diagram: (source, error) of a diagram that failed to draw; the model sees it fenced, the stored message does not.
    diagram_fix: tuple[str, str] | None = None
    # A text file of this message was sent with its real values (the person's choice for THIS model).
    real_values: bool = False
    # The reply will be read aloud in the speech window.
    spoken: bool = False
    # Where the turn is happening: "chat" (the web client) or "phone" (a line's call, server/phone/).
    channel: str = "chat"
    # The profile the person picked for this turn (chat/profile_text.py); None: the chat's own, else the default.
    profile_id: str | None = None
    library: bool = False
    project_ids: tuple[str, ...] = ()
    project_files: dict[str, frozenset[str]] | None = None
    interactive: bool = False


@dataclass
class _State:
    content: str = ""
    thinking: str = ""
    tool_calls: list[dict] = field(default_factory=list)
    tool_exchanges: list[dict] = field(default_factory=list)
    hot_chars_used: int = 0
    doc_context: dict | None = None
    profile_id: str | None = None
    personalize: bool = False
    has_real_values: bool = False
    steps: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    estimated: bool = False
    last_usage: Usage | None = None
    last_finish: str = "stop"
    finish_reason: str = "stop"
    # The step currently in flight (fix round 1, item 2): a turn cut short by
    # cancellation or a provider failure never reaches the normal end-of-step
    # _record_usage call below, so its tokens would otherwise be free (spec
    # §5.6). _finalize charges this instead, once, from whichever of these is
    # freshest; step_recorded=True means there's nothing left to charge.
    pending_messages: list | None = None
    pending_output: str = ""
    pending_usage: Usage | None = None
    step_recorded: bool = True

    def add_note(self, note: dict[str, Any]) -> None:
        self.doc_context = {"notes": [*((self.doc_context or {}).get("notes") or []), note]}

    def add(self, usage: Usage, finish: str) -> None:
        self.prompt_tokens += usage.prompt_tokens
        self.completion_tokens += usage.completion_tokens
        self.estimated = self.estimated or usage.estimated
        self.last_usage, self.last_finish = usage, finish

    def usage_json(self) -> dict[str, Any]:
        return {"promptTokens": self.prompt_tokens, "completionTokens": self.completion_tokens,
                "estimated": self.estimated}

    def stats(self, model_id: str, started: float) -> dict[str, Any]:
        """The message's stats disclosure. Per-request figures are the LAST
        step's, as today (the truncation notice and tokens/s read them)."""
        u = self.last_usage
        d = u.detail if u else {}
        return {"model": model_id, "doneReason": self.last_finish if self.steps else None,
                "promptEvalCount": u.prompt_tokens if u else None,
                "evalCount": u.completion_tokens if u else None,
                "totalNs": int((time.monotonic() - started) * 1e9),
                "loadNs": d.get("load_duration"), "promptEvalNs": d.get("prompt_eval_duration"),
                "evalNs": d.get("eval_duration"), "steps": self.steps, "usageEstimated": self.estimated}


def _usage_json(u: Usage) -> dict[str, Any]:
    return {"promptTokens": u.prompt_tokens, "completionTokens": u.completion_tokens, "estimated": u.estimated}


class _TextProbe:
    """Holds a step's opening text while it could still be a tool call
    written as JSON: only whitespace so far, or `{`, or a code fence heading
    for `{`. Anything else (and anything past TEXT_TOOLCALL_PROBE_CHARS) is
    let through at once, so ordinary prose is never delayed.

    On every step, tools or not, it also holds the opening text while it
    could still be nothing but control tokens (`<|tool_response>`), for at
    most CONTROL_PROBE_CHARS: "<b" waits for its next piece, "<b>" goes."""

    def __init__(self, active: bool) -> None:
        self.active = active    # the JSON tool-call hold
        self.control = True     # the control-token hold
        self.held = ""

    def feed(self, delta: str) -> str:
        """The text to show now: "" while holding, else everything held so far."""
        if not (self.active or self.control):
            return delta
        self.held += delta
        if self.active and len(self.held) <= TEXT_TOOLCALL_PROBE_CHARS and _may_be_json_object(self.held):
            return ""
        if self.control and len(self.held) <= CONTROL_PROBE_CHARS and _CONTROL_SO_FAR.fullmatch(self.held):
            return ""
        return self.release()

    def stop_json(self) -> str:
        """The step's tools are gone: no JSON hold from here (the control-token hold stays)."""
        self.active = False
        return self.feed("")

    def release(self) -> str:
        self.active = self.control = False
        out, self.held = self.held, ""
        return out

    def lone_control_token(self) -> bool:
        """Is everything held one or more control tokens and nothing else?"""
        return bool(_CONTROL_ONLY.fullmatch(self.held))


def _may_be_json_object(text: str) -> bool:
    s = text.lstrip()
    if not s or s[0] == "{":
        return True
    if not s.startswith("```"):
        return "```".startswith(s)   # "`" or "``": maybe a fence yet
    rest = s[_FENCE_OPEN.match(s).end():].lstrip()   # past the fence and its language tag
    return not rest or rest[0] == "{"


def _text_tool_call(held: str, offered: list, step: int) -> ToolCall | None:
    """`held` as a call to one of this step's tools, if it is exactly one JSON
    object {"name": <tool>, "parameters" | "arguments": {...}} (an optional
    "type": "function" too), fenced or not; else None."""
    s = held.strip()
    if s.startswith("```"):
        s = _FENCED.fullmatch(s).group(1)
    try:
        obj = json.loads(s)
    except ValueError:
        return None
    if not isinstance(obj, dict) or obj.get("type", "function") != "function":
        return None
    arg_keys = [k for k in ("parameters", "arguments") if k in obj]
    if set(obj) - {"name", "parameters", "arguments", "type"} or len(arg_keys) != 1:
        return None
    name, args = obj.get("name"), obj[arg_keys[0]]
    if not isinstance(args, dict) or not isinstance(name, str) or name not in {t.name for t in offered}:
        return None
    return ToolCall(id=f"text_call_{step}", name=name, arguments=args)


async def run_turn(req: TurnRequest, claim: TurnClaim, *, router: Any, cfg: ChatConfig,
                   deployment_budget: int | None) -> AsyncIterator[dict[str, Any]]:
    seq = 0

    def ev(kind: str, **fields: Any) -> dict[str, Any]:
        nonlocal seq
        seq += 1
        return {"type": kind, "seq": seq, **fields}

    # Some adapters restart fallback IDs at call_0 on each step. Keep the
    # provider's IDs in its transcript but correlate browser events across steps.
    event_ids = set()

    def event_id(call_id):
        key = call_id
        while key in event_ids:
            key += "-next"
        event_ids.add(key)
        return key

    def tool_result(run: ToolRun, key: str) -> dict[str, Any]:
        if run.ok:
            return ev("tool-output-available", toolCallId=key, output=run.summary["result_summary"])
        return ev("tool-output-error", toolCallId=key, errorText=run.result["error"])

    pending = PendingWeb()

    async def finish_searches():
        # Replace provisional tool responses in place. Never feed a stale
        # "pending" instruction to a later turn or count a lookup twice.
        while pending.searches:
            search = pending.searches[0]
            run = await search.task
            elapsed = time.monotonic() - search.started
            if search.approved:
                timings.web_search_s = elapsed
                timings.web_search_failed = not run.ok
            else:
                timings.tool(run.name, offered, elapsed, run.ok)
            search.summary.update(run.summary)
            payload = result_text(run.result)
            if not search.approved or pending.overlapped:
                search.history.update(hot_result=_cap_hot_result(state, payload, cfg.history_hot_chars,
                                                                  len(pending.searches)),
                                      cold_digest=_cold_digest(run))
            if search.last_round:
                payload = result_text(with_message(run.result, LAST_ROUND_NOTE))
            messages[search.position] = replace(messages[search.position], content=payload)
            pending.searches.pop(0)
            yield tool_result(run, search.event_id)

    state = _State()
    started = time.monotonic()
    outcome = "error"   # complete | aborted | error
    beat = asyncio.create_task(_heartbeat(claim))
    timings = TurnTimings(claim.session_id, claim.turn_id, req.model_id, started)
    logger.info("chat turn start user=%s session=%s model=%s", req.user_id, req.session_id, req.model_id)
    try:
        # One small read per turn: right across several workers, and an admin's edit applies from the next
        # message, with no cache to clear. Before `start`, which tells the browser which profile the turn uses.
        async with get_pool().connection() as conn:
            profile = await profile_text.resolve(conn, session_id=claim.session_id, asked_id=req.profile_id)
            timings.on = await _step_timings(conn)
        await store.set_session_profile(claim.session_id, profile.id, profile.name)
        yield ev("start", runId=claim.turn_id, sessionId=claim.session_id,
                 userMessageId=claim.user_message_id, messageId=claim.assistant_message_id,
                 profileId=profile.id, profileName=profile.name)
        await _log_sent(claim, req)
        pins, history = await store.load_turn_context(
            claim.session_id, exclude=(claim.user_message_id, claim.assistant_message_id))
        options = await _chat_options()
        # What was approved is what the user saw: a query with hidden characters is cleaned first, and one with
        # nothing visible left is no approval (chat/web_consent.py).
        web_query = clean_query(req.web_query) if req.web_query else None
        if req.web_query and not web_query:
            logger.info("An approved web search was ignored: its query had nothing visible in it")   # never the query itself
        if web_query and (options.web_search == "off" or profile.web_mode == "off"):
            logger.info("An approved web search was ignored: web search is off")   # never the query itself
            web_query = None
        setup = await _setup(req, router=router, cfg=cfg, options=options, history=history, web_query=web_query,
                             profile=profile, session_id=claim.session_id)
        state.profile_id = profile.id
        state.personalize = bool(setup.tool_ctx.personalize)
        state.has_real_values = bool(setup.privacy and setup.privacy.has_real_values)
        timings.setup_done()
        project, doc, tool_ctx, offered = setup.project, setup.doc, setup.tool_ctx, setup.offered
        max_rounds, settings, project_map = setup.max_rounds, setup.settings, setup.project_map
        app_exchange = ()
        if web_query and setup.tools_on and search_possible():
            # Keep the normal context trimming path for fast approved searches.
            # A slower request keeps running during document prefetch and the first step.
            key = event_id(APP_WEB_CALL_ID)
            yield ev("tool-input-available", toolCallId=key, toolName="web_search",
                     input={"query": web_query}, round=0)
            approved = ToolCall(APP_WEB_CALL_ID, "web_search", {"query": web_query})
            messages = [Message("assistant", "", tool_calls=(approved,))]
            pending.start(approved, key, app_web_search(tool_ctx, web_query), state, messages, approved=True)
            if not tool_ctx.interactive or not await pending.slow():
                async for event in finish_searches():
                    yield event
            app_exchange = tuple(messages)
        elif web_query:
            logger.info("An approved web search was not run: the model has no tools this turn, or no search engine is set up")
        t0 = time.monotonic()
        built = await _context(req, setup, profile, pins=pins, history=history, app_exchange=app_exchange, cfg=cfg)
        timings.context_s = time.monotonic() - t0
        tool_ctx.shown.update(built.shown_chunk_ids)
        # Document text the model already has: the web search guard's reference.
        tool_ctx.seen_text.extend(built.shown_texts)
        tool_ctx.seen_text.extend(built.file_texts)   # attached files, kept or current (a search query may not carry them)
        tool_ctx.evidence.extend(built.evidence)
        tool_ctx.seen_text.extend(str(p.get("text") or "") for p in pins if isinstance(p, dict))
        if project_map:   # its openings and headings are document text too
            tool_ctx.seen_text.append(project_map.text)
        if setup.doc_outline_map:
            tool_ctx.seen_text.append(setup.doc_outline_map.text)
        # The model's earlier answers and replayed hot tool results in this chat often quote the document.
        # (The user's own messages are theirs to search with.)
        tool_ctx.seen_text.extend(m.content for m in history if m.role == "assistant")
        tool_ctx.seen_text.extend(m.content for m in built.messages if m.role == "tool")
        # An approved exchange is the final pair in the built context. Bind
        # its pending response to that pair, after the document prefetch.
        if pending.searches:
            pending.assistant_index = len(built.messages) - 2
            search = pending.searches[0]
            search.position = len(built.messages) - 1
            _record_initial_exchanges(state, built.messages[:-2], cfg.history_hot_chars)
            state.tool_exchanges.append({"text": "", "calls": [search.history]})
        else:
            _record_initial_exchanges(state, built.messages, cfg.history_hot_chars)
        turn_tools = TurnTools(replace(tool_ctx, reply_id=claim.turn_id))
        # A project reply's citations name documents: the names it was told, saved with it, are what the client
        # links against (spec 5.7).
        notes = [*built.notes, *([_scope_note(project)] if project is not None else [])]
        if notes:
            state.doc_context = {"notes": notes}
            yield ev("data-context", items=notes)
        messages = list(built.messages)
        rounds = 0
        retried_control = False   # a step that wrote only a control token is retried once per turn
        # The offer of a round that wrote no text (spec 5.8): the turn takes one more step, tools off, to write its
        # answer, and then ends with the card. Set when that round's results are in; the card is not sent before.
        pending_offer: dict[str, Any] | None = None

        def end_with_offer(offer: dict[str, Any], finish_reason: str = "stop") -> list[dict[str, Any]]:
            """The end of a turn that offered a web search: the card is saved as a note and sent, and the
            turn is over (stats.doneReason agrees with finish_reason: the turn ended here)."""
            state.add_note(offer)
            state.last_finish = state.finish_reason = finish_reason
            return [ev("data-web-offer", query=offer["query"], reason=offer["reason"])]

        def say(delta: str) -> list[dict[str, Any]]:
            """Show `delta` as this step's text: text-start before its first
            piece. State is updated before the caller yields the events: a
            cancellation lands AT a yield (fix round 1, item 2)."""
            nonlocal text, open_text
            if not delta:
                return []
            out = []
            if not open_text:
                open_text = True
                # A later step's text is a new paragraph, not a run-on
                # ("search.The answer"); chatEvents.js adds the same
                # separator on text-start (final review M5).
                if state.content:
                    state.content += "\n\n"
                out.append(ev("text-start", id=f"t{step}"))
            text += delta
            state.content += delta
            state.pending_output = text + probe.held + reasoning
            out.append(ev("text-delta", id=f"t{step}", delta=delta))
            return out

        while True:
            if await _over_budget(req.user_id, deployment_budget):
                if pending_offer is None:
                    yield ev("error", code="budget_exhausted", message=ERROR_TEXT["budget_exhausted"])
                    await _log_event(claim.session_id, "budget", "daily token budget exhausted")
                    return
                # The answer step is held back like any step, but the card costs nothing and the user was
                # offered it: an error here would hide it. The reason is not silent: a notice (the user's next
                # message would fail at once) and the session log's `budget` line, as for the error.
                logger.info("The answer step after an offer was skipped: the daily token budget is used")
                await _log_event(claim.session_id, "budget", "daily token budget exhausted")
                yield ev("data-notice", code="budget_exhausted_no_answer", message=ANSWER_SKIPPED_NOTICE)
                for e in end_with_offer(pending_offer):
                    yield e
                await _save(claim, state)
                break
            state.steps += 1
            step = state.steps
            timings.step(step)
            tools_now = offered if rounds < max_rounds and pending_offer is None else []
            if pending.searches and all(s.task.done() for s in pending.searches):
                async for event in finish_searches():
                    yield event
            interim = bool(pending.searches)
            step_settings, sent = settings, tools_now
            if interim:
                # Only one independent step per turn. Never start more web
                # requests or a user-facing action on provisional information.
                # The model still gets the whole list, and its instruction in the pending result (pending_web.PENDING):
                # another tool list or system message would make a local model read the whole prompt again, and nothing
                # of this step shows until it has.
                tools_now = [t for t in tools_now if t.source == "document" or t.name == "current_time"]
                limit = settings.num_predict
                step_settings = replace(settings, num_predict=min(256, limit) if limit and limit > 0 else 256)
            # rounds > 0: "max-steps" means a tool round actually ran and got
            # capped, not merely that CHAT_MAX_TOOL_ROUNDS=0 kept tools off
            # from the first step (fix round 1, item 3).
            capped = bool(offered) and rounds > 0 and not tools_now
            state.pending_messages = messages
            state.pending_output = ""
            state.pending_usage = None
            state.step_recorded = False
            yield ev("start-step", step=step)
            text = reasoning = ""
            calls: list = []
            usage: Usage | None = None
            finish = "stop"
            open_text = open_reasoning = tools_dropped = False
            probe = _TextProbe(active=bool(sent))   # nothing to recover on a tools-off step
            last_flush = time.monotonic()
            failed = False
            try:
                async with aclosing(router.stream_chat(req.model_id, messages, [tool_spec(t, tool_ctx) for t in sent],
                                                       step_settings)) as stream:
                    async for chunk in stream:
                        timings.chunk(chunk)
                        if interim and pending.searches and all(s.task.done() for s in pending.searches):
                            async for event in finish_searches():
                                yield event
                        if isinstance(chunk, ReasoningDelta):
                            if not open_reasoning:
                                open_reasoning = True
                                yield ev("reasoning-start", id=f"r{step}")
                            reasoning += chunk.text
                            state.thinking += chunk.text
                            # Set before the yield, not after: a cancellation lands
                            # AT a yield, and by then this chunk's text must already
                            # be reflected — same reason state.content is set before
                            # its yield too (fix round 1, item 2).
                            state.pending_output = text + probe.held + reasoning
                            yield ev("reasoning-delta", id=f"r{step}", delta=chunk.text)
                        elif isinstance(chunk, TextDelta):
                            if open_reasoning:
                                open_reasoning = False
                                yield ev("reasoning-end", id=f"r{step}")
                            shown = probe.feed(chunk.text)
                            state.pending_output = text + probe.held + reasoning
                            for e in say(shown):
                                yield e
                        elif isinstance(chunk, ToolCallReady):
                            if tools_now and (not interim or any(t.name == chunk.call.name for t in tools_now)):
                                calls.append(chunk.call)
                        elif isinstance(chunk, Usage):
                            usage = chunk
                            state.pending_usage = chunk
                        elif isinstance(chunk, Finish):
                            finish = chunk.reason
                        elif isinstance(chunk, FeatureDropped):
                            if chunk.feature == "tools":   # this step's reply can't be a tool call
                                tools_dropped = True
                                for e in say(probe.stop_json()):
                                    yield e
                            code, notice = _FEATURE_NOTICE[chunk.feature]
                            await _log_event(claim.session_id, _FEATURE_LOG[chunk.feature], notice)
                            yield ev("data-notice", code=code, message=notice)
                        if time.monotonic() - last_flush >= store.FLUSH_EVERY_S:
                            await _save(claim, state)   # a reload mid-reply shows the text so far
                            last_flush = time.monotonic()
            except (ProviderUnavailable, ProviderTimeout, ProviderError) as e:
                if pending_offer is None and not interim:
                    raise
                # The offer is the turn's answer and the text before it was a courtesy: end with the card, keeping
                # what came, as a step that finished (it is billed below like one cut short).
                failed, finish = True, "error"
                logger.warning("Optional step failed (%s), continuing with the pending web action", type(e).__name__)
            timings.step_end(finish)
            if open_reasoning:
                yield ev("reasoning-end", id=f"r{step}")
            recovered = (None if calls or tools_dropped or not probe.held
                         else _text_tool_call(probe.held, sent, step))
            dropped = ""   # a reply of only control tokens, or a refused call: billed below, never shown or saved
            if recovered and all(t.name != recovered.name for t in tools_now):   # a web call while one is pending
                dropped = probe.held
                probe.release()
            elif recovered:
                # Run it as the native call it was meant to be; its JSON is
                # never shown or saved (probe.held is still billed below).
                logger.debug("recovered text tool call name=%s", recovered.name)
                calls.append(recovered)
                finish = "tool_calls"
                timings.finish(finish)
            elif not text and probe.lone_control_token():
                # Never shown. With tool calls the step goes on to its round; without, it is asked again once.
                dropped = probe.held
                probe.release()
                logger.warning("chat turn %s step %s: the model replied with only a control token %r; %s",
                               claim.turn_id, step, dropped.strip()[:CONTROL_PROBE_CHARS],
                               "its tool calls run" if calls
                               else "the reply is empty" if retried_control or failed else "retrying the step once")
                if not calls and not failed:   # a failed step stays finish=error
                    timings.finish("dropped")   # its own step line; a retry gets the next one
            else:
                for e in say(probe.release()):
                    yield e
            if open_text:
                yield ev("text-end", id=f"t{step}")
            # Mark first, then shield the write: a cancel landing mid-write (e.g.
            # during the pool's commit) can't stop the row landing, and _finalize
            # must never charge this step a second time.
            state.step_recorded = True
            if failed and not _billable(usage, text + dropped + probe.held + reasoning):
                usage = Usage(0, 0)   # refused before generating anything: nothing to charge (as _finalize)
            else:
                usage = await asyncio.shield(_record_usage(req.user_id, usage, messages,
                                                           text + dropped + probe.held + reasoning,
                                                           model=req.model_id, kind="chat"))
            state.add(usage, finish)
            yield ev("finish-step", step=step, usage=_usage_json(usage), finishReason=finish)
            await _save(claim, state)
            if interim and not calls:
                # Keep any independent prose as the preamble to the search,
                # preserving alternating roles and the original tool call ID.
                if text:
                    pos = pending.assistant_index
                    preamble = "\n\n".join(filter(None, [messages[pos].content, text]))
                    messages[pos] = replace(messages[pos], content=preamble)
                    state.tool_exchanges[-1]["text"] = preamble
                async for event in finish_searches():
                    yield event
                await _save(claim, state)
                continue
            if dropped and not calls:
                if not retried_control and not failed:
                    retried_control = True   # the same request again: nothing of this step goes into messages
                    continue
                if pending_offer is None:   # after an offer the card is the answer
                    yield ev("data-notice", code="no_answer", message=NO_ANSWER_NOTICE)
            if not calls:
                if pending_offer is not None:   # the answer step is over: the card follows its text
                    for e in end_with_offer(pending_offer, "length" if finish == "length" else "stop"):
                        yield e
                    await _save(claim, state)
                    break
                state.finish_reason = ("max-steps" if capped and not text.strip()
                                       else "length" if finish == "length" else "stop")
                break
            rounds += 1
            if not interim:
                pending.assistant_index = len(messages)
            messages.append(Message("assistant", text, tool_calls=tuple(calls)))
            await _log_event(claim.session_id, "tool-call",
                             f"{len(calls)} tool call{'s' if len(calls) > 1 else ''}")
            # The last round says so in its results: the next step offers no
            # tools, and the rules (stable for the turn) can't say that.
            last_round = rounds >= max_rounds
            runs = []
            offer = None
            asked = False
            round_calls: list[dict[str, Any]] = []
            for call in calls:
                key = event_id(call.id)
                yield ev("tool-input-available", toolCallId=key, toolName=call.name, input=call.arguments,
                         round=rounds)
                if (tool_ctx.interactive and call.name == "web_search"
                        and any(t.name == call.name for t in tools_now)):
                    round_calls.append(pending.start(call, key, turn_tools.run(call, tools_now), state, messages,
                                                     last_round=last_round))
                    # Let validation and I/O start before the next call in the batch.
                    await asyncio.sleep(0)
                    continue
                if call.name == "read_web_pages" and pending.searches:
                    async for event in finish_searches():
                        yield event
                t0 = time.monotonic()
                run = await turn_tools.run(call, tools_now)
                timings.tool(call.name, tools_now, time.monotonic() - t0, run.ok)
                runs.append(run)
                # Match JS string slicing in the live reducer, including non-BMP characters.
                offset = len(state.content.encode("utf-16-le")) // 2
                thinking_offset = len(state.thinking.encode("utf-16-le")) // 2
                media = run.summary["result_summary"].get("media")
                if media:
                    media["offset"] = offset
                state.tool_calls.append(dict(run.summary, offset=offset, thinkingOffset=thinking_offset))
                yield tool_result(run, key)
                if run.name == "ask_user" and run.ok and "question" in run.result:
                    # Show the question immediately so the person can type while
                    # independent calls from this batch finish. Keep it in history.
                    asked = True
                    question = run.result["question"]
                    part = f"question-{len(state.tool_calls)}"
                    state.content += ("\n\n" if state.content else "") + question
                    yield ev("text-start", id=part)
                    yield ev("text-delta", id=part, delta=question)
                    yield ev("text-end", id=part)
                    await _save(claim, state)
                first_offer = offer is None and (offer := web_offer(runs)) is not None
                if first_offer and not text.strip():
                    # The model offers without having written anything: its next step is the answer.
                    result = with_message(run.result, offer_note(
                        project is not None, document_tools_offered(t.name for t in offered)))
                elif last_round:
                    result = with_message(run.result, LAST_ROUND_NOTE)
                else:
                    result = run.result
                raw_payload = result_text(run.result)
                hot_payload = _cap_hot_result(state, raw_payload, cfg.history_hot_chars, max(1, len(calls)))
                round_calls.append({
                    "id": call.id,
                    "name": call.name,
                    "arguments": call.arguments,
                    "hot_result": hot_payload,
                    "cold_digest": _cold_digest(run),
                })
                messages.append(Message("tool", result_text(result),
                                        tool_call_id=call.id, name=call.name))
            if round_calls:
                state.tool_exchanges.append({"text": text, "calls": round_calls})
            if pending.searches:
                if not (asked or offer or interim) and await pending.slow():
                    await _save(claim, state)
                    continue
                async for event in finish_searches():
                    yield event
            if asked:
                state.last_finish = state.finish_reason = "stop"
                await _save(claim, state)
                break
            # An offer to search the web ends the turn: the user answers it, and their yes is the next turn. With
            # the model's text before it, the turn ends here; without, after one more step that writes the answer.
            if offer and text.strip():
                for e in end_with_offer(offer):
                    yield e
            await _save(claim, state)
            if offer and text.strip():
                break
            if offer:
                pending_offer = offer
        # v2.4 Task D: the pages the answer drew on, as source chips, even when the model wrote no "(page N)".
        # C2.1 Task 15: by document in a project chat, and the web pages the answer read in any chat.
        for note in _source_notes(state.content, tool_ctx, project=project, doc=doc):
            state.add_note(note)
            yield ev("data-" + note["kind"].replace("_", "-"), **{k: v for k, v in note.items() if k != "kind"})
        # Spec §5.2.1: did the model still search after a prefetch hit? Lets a
        # deployer tune CHAT_PREFETCH_MIN_SCORE. DEBUG, and no user text.
        logger.debug("chat turn %s prefetch_hit=%s search_documents_called=%s", claim.turn_id,
                     built.prefetch_hit, any(c["name"] == "search_documents" for c in state.tool_calls))
        if state.last_finish == "length":
            await _log_event(claim.session_id, "truncated", "reply hit the length limit")
        await _log_event(claim.session_id, "received", f"assistant reply ({len(state.content)} chars)")
        outcome = "complete"
        yield ev("finish", usage=state.usage_json(), finishReason=state.finish_reason,
                 stats=state.stats(req.model_id, started))
    except (asyncio.CancelledError, GeneratorExit):
        if outcome != "complete":   # a disconnect while sending `finish` doesn't undo a finished reply
            outcome = "aborted"
        raise
    except (ProviderUnavailable, ProviderTimeout, ProviderError, UnknownModel) as e:
        timings.cut()
        code, message = _provider_error(e)
        # The SPA must get its `error` event even if the DB that add_event
        # would write to is the very thing that's down (fix round 1, item 1).
        yield ev("error", code=code, message=message)
        await _log_event(claim.session_id, "error", message)
    except Exception:
        timings.cut()
        logger.exception("chat turn failed user=%s session=%s", req.user_id, req.session_id)
        yield ev("error", code="internal_error", message=ERROR_TEXT["internal_error"])
        await _log_event(claim.session_id, "error", ERROR_TEXT["internal_error"])
    finally:
        beat.cancel()
        try:
            await pending.close()
        finally:
            timings.turn_end(outcome, state.steps)
            await _finalize(claim, state, outcome, req, started)


async def abandon_turn(req: TurnRequest, claim: TurnClaim) -> None:
    """End a turn whose run_turn never started (final review I1): the client
    left before the response began, so run_turn's own finally never runs. The
    same end as a Stop before the first token: the empty reply is saved
    `aborted`, the `aborted` log line is written and the claim is released,
    all shielded as in _finalize. Only for a run_turn generator that never
    started; once it has, its own finally owns this."""
    await _finalize(claim, _State(), "aborted", req, time.monotonic())


@dataclass(frozen=True)
class FirstRequest:
    """What a turn's first model step sends: its messages, the tools' specs, and the settings (with the context size)."""
    messages: list[Message]
    tools: list[ToolSpec]
    settings: CallSettings


async def first_request(req: TurnRequest, *, router: Any, cfg: ChatConfig) -> FirstRequest:
    """The request the first model step of `req` sends while its chat holds nothing yet, without the person's words
    (`req.text`, its attachments and an approved web search are left out). It is built by run_turn's own code (`_setup`,
    `_context`), so for a request with no approved web search everything before the person's words is the turn's, byte
    for byte: a provider that caches prompts by their prefix (Ollama) can read it ahead of the turn. (An approved search
    would also offer the turn read_web_pages in "ask" mode, which this request leaves out. A phone call never has one:
    its web search is off.) The phone reads a line's prompt this way while its welcome plays (R19.2). No message, log
    line, usage or profile is written, no tool or web search runs, and an empty question searches nothing. Like a turn,
    reading the project's documents may queue a rebuild of one indexed under an older embedding model
    (`doc_pipeline.ensure_current`); the turn would queue the same moments later."""
    req = replace(req, text="", attachments=(), web_query=None)
    async with get_pool().connection() as conn:
        profile = await profile_text.resolve(conn, session_id=req.session_id, asked_id=req.profile_id)
    setup = await _setup(req, router=router, cfg=cfg, options=await _chat_options(), history=[], web_query=None,
                         profile=profile)
    built = await _context(req, setup, profile, pins=[], history=[], app_exchange=(), cfg=cfg)
    return FirstRequest(built.messages, [tool_spec(t, setup.tool_ctx) for t in setup.first_tools], setup.settings)


@dataclass
class _Setup:
    """What a turn's model steps are built from, decided before its first step (run_turn and first_request)."""
    caps: Capabilities
    project: ProjectScope | None
    doc: ReadableDoc | None
    models_cfg: model_settings.ModelsSettings
    provider: Any
    model_key: str
    settings: CallSettings
    max_rounds: int
    tools_on: bool
    project_map: ProjectMap | None
    default_timezone: str
    tool_ctx: ToolContext
    offered: list
    privacy: PrivacyEnvelope | None = None
    doc_outline_map: ProjectMap | None = None
    user_context: str = ""

    @property
    def first_tools(self) -> list:
        """The tools the first step offers, which the rules describe: none when the turn has no tool rounds."""
        return self.offered if self.max_rounds > 0 else []


async def _setup(req: TurnRequest, *, router: Any, cfg: ChatConfig, options: chat_options.ChatOptions,
                 history: list, web_query: str | None,
                 profile: profile_text.Resolved | None = None,
                 session_id: str | None = None) -> _Setup:
    """The turn's model, scope, map, web mode and tools, read and decided once. `history` is the chat's stored
    messages (a file sent with its real values in it changes the web mode); `web_query` an approved search, cleaned."""
    caps = await _capabilities(router, req.model_id)
    project = await _project_scope(req) if req.project_id or req.library or req.project_ids else None
    doc = None if project is not None else await _open_doc(req)
    # One context size per self-hosted Ollama model, for every call of the turn and for the trimming window:
    # Ollama loads a model at 4,096 tokens unless the request names a size (services/model_settings.py).
    # `models_cfg` and `settings` are what the turn's other parts (the reader) are handed. A phone line's load
    # request is sized by the same function, so loading its model never makes a call's turn reload it (R17.2).
    models_cfg = await _models_settings()
    provider, model_name = router.resolve(req.model_id)     # the route already resolved it: never UnknownModel
    model_key = f"{provider.config.name}:{model_name}"
    settings = model_settings.sized_settings(models_cfg, router, req.model_id, req.settings, get_limits())
    privacy = PrivacyEnvelope.for_turn(
        router=router, models_cfg=models_cfg, chat_model_id=req.model_id,
        provider=provider, model_name=model_name, real_values=req.real_values,
        history=history, spoken=req.spoken, channel=req.channel,
    )
    prof_mode = profile.mode if profile is not None else "librarian"
    prof_web = profile.web_mode if profile is not None else None
    prof_rounds = profile.max_tool_rounds if profile is not None else None
    prof_personalize = bool(profile.personalize) if profile is not None else False
    prof_policy = profile.tool_policy if profile is not None else None

    web_mode = privacy.clamp_web_mode(options.web_search, prof_web)
    base_rounds = cfg.project_max_tool_rounds if project is not None else cfg.max_tool_rounds
    if prof_rounds is not None and base_rounds > 0:
        max_rounds = prof_rounds
    elif project is None and base_rounds > 0 and prof_mode != "librarian" and web_mode != "off":
        max_rounds = max(base_rounds, 5)
    else:
        max_rounds = base_rounds
    tools_on = caps.tools is not False and max_rounds > 0
    outline_tool_ok = tools_on and offered_on(req.channel, OUTLINE)
    project_map, outlines = (await _project_map(project, cfg, outline_tool_ok)
                             if project else (None, {}))
    doc_outline_map = None
    if project is None and doc is not None and doc.state == "indexed" and prof_mode != "librarian":
        doc_outline_map, outlines = await _single_doc_outline(doc, outline_tool_ok)
    default_timezone = await _deployment_timezone()   # the "Today" line's fallback, and current_time's
    pool = EvidencePool()
    personalize_on = prof_personalize and privacy.allows_user_memory
    user_ctx_text = ""
    if personalize_on and session_id:
        user_ctx_text = await _load_user_context(
            session_id=session_id, user_id=req.user_id,
            project_id=req.project_id, profile_id=profile.id if profile else None,
            chat_is_local=privacy.chat_is_local,
        )
    media = chat_media.Settings()
    profile_id = profile.id if profile else None
    if getattr(options, "media", None) and not req.spoken and req.channel != "phone" and not privacy.has_real_values:
        try:
            media = chat_media.Settings.model_validate(options.media)
        except ValueError:
            logger.warning("Invalid media settings, disabling chat media tools")
    tool_ctx = ToolContext(
        req.user_id, doc, cfg=cfg, project=project, question=req.text,
        interactive=req.interactive and not req.spoken and req.channel == "chat",
        timezone=req.timezone, default_timezone=default_timezone,
        map_shortened=bool(project_map and project_map.shortened), outlines=outlines,
        model=req.model_id, web_mode=web_mode, web_approved=bool(web_query),
        charge=functools.partial(_charge_reader, req.user_id),
        reader_cfg=_turn_reader(router, models_cfg, req.model_id, model_key, settings, privacy=privacy),
        mode=prof_mode,
        doc_outline_shortened=bool(doc_outline_map and doc_outline_map.shortened),
        pages_per_call=pages_per_call_for(prof_mode),
        personalize=personalize_on,
        profile_id=profile.id if profile else None,
        tool_policy=prof_policy,
        media=media.choices(profile_id, privacy.local_only),
        show_figures=media.figures and media.allows(profile_id),
        media_search=media.search and media.allows(profile_id),
        pool=pool,
        privacy=privacy,
        shown=pool.shown,
        seen_text=pool.seen_text,
        evidence=pool.evidence,
        web_results=pool.web_results,
    )
    # A phone call is offered the search and the clock only (tools.PHONE_TOOLS, R19.1).
    offered = [] if caps.tools is False else [t for t in available_tools(tool_ctx) if offered_on(req.channel, t.name)]
    return _Setup(caps, project, doc, models_cfg, provider, model_key, settings, max_rounds, tools_on, project_map,
                  default_timezone, tool_ctx, offered, privacy=privacy, doc_outline_map=doc_outline_map,
                  user_context=user_ctx_text)


async def _context(req: TurnRequest, setup: _Setup, profile: profile_text.Resolved, *, pins: list, history: list,
                   app_exchange: tuple, cfg: ChatConfig):
    """The first step's messages (chat/context.py), from what `_setup` decided. `app_exchange`: an approved web
    search the app ran before the step."""
    now = datetime.now(timezone.utc)
    lead = profile_text.fill(profile.combined, date=today_text(now, req.timezone, setup.default_timezone),
                             app=app_identity.current().name, profile=profile.name)
    return await build_context(TurnInput(
        user_id=req.user_id, text=req.text, attachments=req.attachments, doc=setup.doc,
        timezone=req.timezone, pins=pins, history=history,
        window=_window(setup.provider.config, setup.model_key, setup.settings, setup.caps, setup.models_cfg),
        now=now, tools=tuple(setup.first_tools), tool_ctx=setup.tool_ctx,
        profile=lead.text, placed=lead.used, persona=bool(profile.text), scope=tuple(scope_docs(setup.tool_ctx)),
        assistant_name=profile.name if profile.builtin else "",
        project_map=setup.project_map.text if setup.project_map else "", app_exchange=app_exchange,
        default_timezone=setup.default_timezone,
        model=req.model_id, spoken=req.spoken, channel=req.channel, diagram_fix=req.diagram_fix,
        profile_mode=profile.mode,
        doc_outline_map=setup.doc_outline_map.text if setup.doc_outline_map else "",
        user_context=setup.user_context,
        tools_supported=setup.caps.tools is not False), cfg)


def _provider_error(e: Exception) -> tuple[str, str]:
    if isinstance(e, ProviderTimeout):
        return "provider_timeout", ERROR_TEXT["provider_timeout"]
    if isinstance(e, ProviderUnavailable):
        return "provider_unavailable", ERROR_TEXT["provider_unavailable"]
    if isinstance(e, ProviderError):
        if e.explained:   # already says what happened (429, 401/403, 402)
            return "provider_error", e.safe_message
        return "provider_error", f"The model provider returned an error: {e.safe_message}"
    return "model_not_allowed", ERROR_TEXT["model_not_allowed"]


async def _finalize(claim: TurnClaim, state: _State, outcome: str, req: TurnRequest, started: float) -> None:
    """Write the end of the turn, even from a cancelled task: the write runs in
    its own task under asyncio.shield, so a second cancellation (anyio re-raises
    on every await in a cancelled scope) can't stop it releasing the claim."""
    finish_reason = state.finish_reason if outcome == "complete" else outcome

    async def write() -> None:
        if outcome != "complete" and not state.step_recorded and state.pending_messages is not None:
            # The step in flight when the turn was cut short never reached the
            # normal end-of-step _record_usage call: charge it now, from the
            # provider's own count if one arrived, else the same chars/4
            # estimate _record_usage already uses (fix round 1, item 2). But
            # only if the provider actually did something billable: it sent a
            # Usage chunk, or produced output, or the user pulled the plug
            # (aborted) after the prompt was already processed. A provider
            # that refuses before generating anything (e.g. HTTP 400 on an
            # invalid model) leaves nothing to charge (walk fix 2).
            if outcome == "aborted" or _billable(state.pending_usage, state.pending_output):
                await _record_usage(req.user_id, state.pending_usage, state.pending_messages, state.pending_output,
                                    model=req.model_id, kind="chat")
            state.step_recorded = True
        if outcome == "aborted":
            await _log_event(claim.session_id, "aborted", "user stopped the stream")
        await store.finish_turn(claim, status=outcome, finish_reason=finish_reason, content=state.content,
                                thinking=state.thinking, tool_calls=state.tool_calls or None,
                                doc_context=state.doc_context, stats=state.stats(req.model_id, started),
                                tool_exchanges=state.tool_exchanges or None)
        if outcome == "complete":
            # The chat's first complete reply: the helper may title it (helper spec §6). The pending mark is written
            # here, before the stream's [DONE], so the browser's refresh after the reply already sees it.
            await titles.after_reply(claim.session_id, req.user_id, claim.assistant_message_id, req.model_id)
            if state.personalize:
                await user_memory.after_reply(
                    claim.session_id, req.user_id, req.model_id,
                    user_text=req.text, project_id=req.project_id, profile_id=state.profile_id,
                    personalize=state.personalize, channel=req.channel,
                    has_real_values=state.has_real_values,
                )

    def _on_done(t: asyncio.Task) -> None:
        # Once this coroutine stops awaiting `task` below (a second
        # cancellation), nothing else ever reads its outcome — read it here so
        # a failure that lands after that point is still logged, not just
        # silently dropped by asyncio's default "exception never retrieved"
        # handler (fix round 1, item 4). No message content, just the turn id.
        _BACKGROUND.discard(t)
        if t.cancelled():
            return
        exc = t.exception()
        if exc is not None:
            logger.warning("Background end-of-turn write for turn %s failed", claim.turn_id, exc_info=exc)

    task = asyncio.ensure_future(write())
    _BACKGROUND.add(task)
    task.add_done_callback(_on_done)
    try:
        try:
            await asyncio.shield(task)
        except asyncio.CancelledError:
            # A cancellation landed here specifically (not the pending one
            # from run_turn's own except-clause, if any): shield kept `task`
            # itself running, so the claim will still be released in the
            # background — but this await must not swallow the cancellation,
            # or a caller that cancelled us would wrongly see a normal return
            # (fix round 1, item 5).
            logger.warning("Turn %s: cancelled again while saving; the write continues in the background",
                           claim.turn_id)
            raise
        except Exception:
            logger.warning("Saving the end of turn %s failed", claim.turn_id, exc_info=True)
    finally:
        logger.info("chat turn end user=%s session=%s model=%s status=%s reason=%s steps=%d tokens=%d+%d "
                    "duration_ms=%d", req.user_id, req.session_id, req.model_id, outcome, finish_reason,
                    state.steps, state.prompt_tokens, state.completion_tokens,
                    int((time.monotonic() - started) * 1000))


async def _heartbeat(claim: TurnClaim) -> None:
    """Refresh the claim on a timer, not per token: a long prompt can take
    minutes before the first token arrives (spec §5.5)."""
    while True:
        await asyncio.sleep(store.HEARTBEAT_S)
        try:
            if not await store.heartbeat(claim.session_id, claim.turn_id):
                logger.warning("Turn %s no longer holds its session's claim", claim.turn_id)
                return
        except Exception:
            logger.warning("Heartbeat for turn %s failed", claim.turn_id, exc_info=True)


async def _log_event(session_id: str, kind: str, message: str) -> None:
    """The sidebar's Log is advisory: a blip writing one line of it must never
    surface as a second, unrelated failure — or, worse, escape uncaught and
    cost the SPA both `finish` and `error` (fix round 1, item 1). Never logs
    the message text itself, only which kind of line failed (spec §10)."""
    try:
        await store.add_event(session_id, kind, message)
    except Exception:
        logger.warning("Logging chat event kind=%s for session=%s failed", kind, session_id, exc_info=True)


def _cap_hot_result(state: _State, payload: str, turn_budget: int, round_count: int) -> str:
    """Keep `payload` byte-identical when within `turn_budget` (exact KV-cache
    hit on Turn t+1); otherwise slice cleanly to the remaining budget."""
    left = max(0, turn_budget - state.hot_chars_used)
    allowance = max(256, left // max(1, round_count)) if left else 256
    if len(payload) <= allowance:
        state.hot_chars_used += len(payload)
        return payload
    cut = payload[:allowance] + " …[compacted]"
    state.hot_chars_used += len(cut)
    return cut


def _cold_digest(run: ToolRun) -> str:
    """~20-token structured breadcrumb for tool calls aged out of the hot tier."""
    rs = run.summary.get("result_summary") or {}
    if "error" in rs:
        return json.dumps({"error": str(rs["error"])[:120]}, ensure_ascii=False)
    info: dict[str, Any] = {"looked_up": rs.get("summary_text") or run.name}
    if rs.get("query"):
        info["query"] = str(rs["query"])[:80]
    if rs.get("pages"):
        info["pages"] = rs["pages"][:10]
    elif rs.get("passages"):
        pages = sorted({p["page"] for p in rs["passages"] if isinstance(p, dict) and p.get("page") is not None})
        if pages:
            info["pages"] = pages[:10]
    if rs.get("docName"):
        info["doc"] = str(rs["docName"])[:60]
    return json.dumps(info, ensure_ascii=False)


def _record_initial_exchanges(state: _State, messages: list[Message], turn_budget: int) -> None:
    """Persist trailing pre-step tool exchanges (prefetch or approved web search)
    at the start of `state.tool_exchanges` so Turn t+1 keeps the exact KV prefix."""
    idx = len(messages) - 1
    trailing: list[Message] = []
    while idx >= 0 and (messages[idx].role == "tool" or (messages[idx].role == "assistant" and messages[idx].tool_calls)):
        trailing.append(messages[idx])
        idx -= 1
    trailing.reverse()
    i = 0
    while i < len(trailing):
        m = trailing[i]
        if m.role == "assistant" and m.tool_calls:
            by_id: dict[str, str] = {}
            j = i + 1
            while j < len(trailing) and trailing[j].role == "tool":
                by_id[trailing[j].tool_call_id or ""] = trailing[j].content
                j += 1
            round_calls = []
            for tc in m.tool_calls:
                raw = by_id.get(tc.id, "{}")
                hot = _cap_hot_result(state, raw, turn_budget, len(m.tool_calls))
                cold = json.dumps({"looked_up": tc.name, **(
                    {"query": str(tc.arguments.get("query"))[:80]} if tc.arguments.get("query") else {}
                )}, ensure_ascii=False)
                round_calls.append({"id": tc.id, "name": tc.name, "arguments": tc.arguments,
                                    "hot_result": hot, "cold_digest": cold})
            if round_calls:
                state.tool_exchanges.append({"text": m.content, "calls": round_calls})
            i = j
        else:
            i += 1


async def _load_user_context(*, session_id: str, user_id: str, project_id: str | None,
                             profile_id: str | None, chat_is_local: bool) -> str:
    try:
        async with get_pool().connection() as conn:
            return await user_memory.load_session_user_context(
                conn, session_id=session_id, user_id=user_id, project_id=project_id, profile_id=profile_id,
                chat_is_local=chat_is_local,
            )
    except Exception:  # noqa: BLE001 — fail-open with empty context
        logger.warning("User memory lookup failed for session=%s", session_id, exc_info=True)
        return ""


async def _single_doc_outline(doc: ReadableDoc, tools_on: bool) -> tuple[ProjectMap | None, dict[str, Outline]]:
    """Compact top-level `<doc_outline>` map for a single open document."""
    try:
        async with get_pool().connection() as conn:
            outlines = await load_outlines(conn, [doc.doc_id])
    except Exception:  # noqa: BLE001 — missing outline falls back cleanly
        logger.warning("Single-document outline lookup failed for %s", doc.doc_id, exc_info=True)
        return None, {}
    return build_doc_outline_map(doc, outlines.get(doc.doc_id), tool_offered=tools_on), outlines


async def _save(claim: TurnClaim, state: _State) -> None:
    await store.save_progress(claim.assistant_message_id, content=state.content, thinking=state.thinking,
                              tool_calls=state.tool_calls or None, doc_context=state.doc_context,
                              tool_exchanges=state.tool_exchanges or None)


async def _log_sent(claim: TurnClaim, req: TurnRequest) -> None:
    await _log_event(claim.session_id, "sent",
                     f"prompt: {title_from_prompt(req.text or '(attachment only)')}")
    if req.attachments:
        images = sum(1 for a in req.attachments if a.kind == "image")
        audio = sum(1 for a in req.attachments if a.kind == "audio")
        texts = len(req.attachments) - images - audio
        parts = ([f"{images} image{'s' if images > 1 else ''}"] if images else []) + \
                ([f"{audio} audio"] if audio else []) + \
                ([f"{texts} text file{'s' if texts > 1 else ''}"] if texts else [])
        await _log_event(claim.session_id, "attached", ", ".join(parts))


async def _capabilities(router: Any, model_id: str) -> Capabilities:
    try:
        return await router.capabilities(model_id)
    except Exception:  # noqa: BLE001 — unknown capabilities are safe: nothing is refused
        logger.warning("Capability lookup failed for %s", model_id, exc_info=True)
        return Capabilities()


def _window(provider: Any, model_key: str, settings: CallSettings, caps: Capabilities,
            models_cfg: model_settings.ModelsSettings) -> int | None:
    """The trimming window (ruling R14): num_ctx is an Ollama option, so it counts only when the model's provider is
    Ollama (final review M4) and a size is sent. Otherwise the model's own reported window, then the one the admin
    or the environment declared for a model that reports none (model_settings.declared_window)."""
    if settings.num_ctx and provider.kind == "ollama":
        return settings.num_ctx
    if caps.context_window:
        return caps.context_window
    return model_settings.declared_window(models_cfg, model_key, provider.name, os.environ)[0]


async def _project_scope(req: TurnRequest) -> ProjectScope:
    """The project's documents. Not caught: a project turn without them would
    answer as if the project were empty."""
    async with get_pool().connection() as conn:
        if req.project_ids:
            return await load_selected_scope(conn, req.user_id, req.project_ids, req.project_files)
        if req.library:
            return await load_library_scope(conn, req.user_id, open_doc_id=req.doc_id)
        return await load_project_scope(conn, req.user_id, req.project_id, open_doc_id=req.doc_id)


async def _project_map(project: ProjectScope, cfg: ChatConfig,
                       tools_on: bool) -> tuple[ProjectMap, dict[str, Outline]]:
    """The map of the project, and the outlines it was built from (for document_outline). Only indexed
    documents' outlines are loaded: the map shows no other (a revert leaves a stale row behind). Not
    caught, like the scope: the database is there or the turn can't run."""
    async with get_pool().connection() as conn:
        outlines = await load_outlines(conn, [d.doc.doc_id for d in project.searchable])
    return build_map(project, outlines, cfg.project_map_chars, tool_offered=tools_on), outlines


def _scope_note(project: ProjectScope) -> dict[str, Any]:
    """The documents a project reply can cite, with the names the model was given (the map's, inert)."""
    return {"kind": "scope", "documents": [{"ref": d.ref, "docId": d.doc.doc_id, "name": d.name}
                                           for d in project.docs]}


def _source_notes(answer: str, ctx: ToolContext, *, project: ProjectScope | None,
                  doc: ReadableDoc | None) -> list[dict[str, Any]]:
    """The notes saved, and sent as data-<kind> events, at the end of the turn (chat/sources.py has the rules):
    - "sources", for a project the pages by document ({documents}); for one open document {docId, docName, pages,
      used}, the shape saved chats already hold. Pins aren't evidence: a pin may come from another document than
      the one these chips open;
    - "web_sources", in any chat: the web pages the reader returned facts from."""
    notes: list[dict[str, Any]] = []
    if project is not None:
        documents = sources_by_document(answer, ctx.evidence, [(d.doc.doc_id, d.name) for d in project.docs])
        if documents:
            notes.append({"kind": "sources", "documents": documents})
    elif doc is not None:
        pages, kind = answer_sources(answer, [(page, text) for doc_id, page, text in ctx.evidence
                                              if doc_id == doc.doc_id])
        if pages:
            notes.append({"kind": "sources", "docId": doc.doc_id, "docName": doc.name, "pages": pages,
                          "used": kind == "used"})
    web = web_sources(ctx.web_results)
    if web:
        notes.append({"kind": "web_sources", "pages": web})
    return notes


async def _open_doc(req: TurnRequest) -> ReadableDoc | None:
    if not req.doc_id:
        return None
    try:
        async with get_pool().connection() as conn:
            doc = await readable_doc(conn, req.doc_id, req.user_id)
            # First use under a new embedding profile queues a background rebuild.
            return await doc_pipeline.ensure_current(conn, doc)
    except Exception:  # noqa: BLE001 — no document context is a safe fallback
        logger.warning("Open-document lookup failed for %s", req.doc_id, exc_info=True)
        return None


async def _chat_options() -> chat_options.ChatOptions:
    """The deployment's chat options, read once per turn. A turn never fails because of them: if the row can't
    be read, the environment's value applies, then the default."""
    try:
        async with get_pool().connection() as conn:
            return await chat_options.load_chat_options(conn)
    except Exception:  # noqa: BLE001 — see above
        logger.warning("Chat options couldn't be read: using CHAT_WEB_SEARCH, else the default", exc_info=True)
        return chat_options.from_env()


def _turn_reader(router, models_cfg: model_settings.ModelsSettings, chat_id: str, chat_key: str,
                 chat_settings: CallSettings, *, privacy: PrivacyEnvelope | None = None) -> ReaderConfig:
    """The reader's settings for this turn, fixed once: the knobs from the environment, the model from the Models
    settings ("chat" is the turn's own model), and the context size it is loaded with. When `privacy` indicates
    real secret values were agreed only for `chat_id`, reader calls are clamped to `chat_id` so secret values
    never cross to a different `READER_MODEL`."""
    reader_model = privacy.clamp_reader_model(models_cfg.reader) if privacy is not None else models_cfg.reader
    cfg = replace(get_reader_config(), model=reader_model)
    named = resolve_model(cfg, chat_id)
    cfg = replace(cfg, model=named)
    try:
        provider, name = router.resolve(named)
    except UnknownModel:
        return cfg
    key = f"{provider.config.name}:{name}"
    cfg = replace(cfg, model=key)
    if not model_settings.sizes_context(provider.config, name):
        return cfg      # a cloud or openai-kind model needs none
    if model_settings.same_model(key, chat_key):
        return replace(cfg, num_ctx=chat_settings.num_ctx)
    return replace(cfg, num_ctx=model_settings.num_ctx_for(
        models_cfg, key, local=True, limits=get_limits()))


async def _models_settings() -> model_settings.ModelsSettings:
    """The admin's model settings, read once per turn. Fail-open like _chat_options: if the row can't be read, the
    environment's values apply (INFERENCE_LOCAL_NUM_CTX, then the default)."""
    try:
        async with get_pool().connection() as conn:
            return await model_settings.load_models_settings(conn, os.environ)
    except Exception:  # noqa: BLE001 — see above
        logger.warning("The model settings couldn't be read: using the environment's", exc_info=True)
        return model_settings.from_env()


async def _step_timings(conn) -> bool:
    """The step-timings debug switch (chat/timings.py), read once per turn on the turn's first connection.
    Fail-closed: unreadable is off."""
    try:
        return await deployment_settings.step_timings(conn)
    except Exception:  # noqa: BLE001 — a debug switch never fails a turn
        logger.warning("The step-timings switch couldn't be read: off for this turn", exc_info=True)
        return False


async def _deployment_timezone() -> str:
    """The deployment's timezone, for the "Today" line when the browser sent none. Fail-open like _chat_options:
    if the row can't be read, UTC."""
    try:
        async with get_pool().connection() as conn:
            return await deployment_settings.deployment_zone_name(conn)
    except Exception:  # noqa: BLE001 — see above
        logger.warning("The deployment timezone couldn't be read: using UTC", exc_info=True)
        return "UTC"


async def _over_budget(user_id: str, deployment_budget: int | None) -> bool:
    try:
        async with get_pool().connection() as conn:
            return await inference_budget.over_budget(conn, user_id, deployment_budget)
    except Exception:
        logger.warning("Budget check failed (fail-open)", exc_info=True)
        return False


def _billable(usage: Usage | None, output: str) -> bool:
    """A step that was cut short or failed is charged only if the provider did something billable: it sent a Usage
    chunk, or it produced output (text or reasoning). One that refused before generating anything (e.g. HTTP 400 on
    an invalid model) leaves nothing to charge. The one rule for _finalize and for the answer step after an offer."""
    return usage is not None or bool(output)


async def _charge_reader(user_id: str, call: BatchCall) -> None:
    """One reader call (chat/reader.py: extract_from_documents, read_web_pages) recorded against the turn's user by
    the same writer as a chat step, so the next step's budget check counts it and the admin's usage page shows it:
    the provider's own count when it sent one, else the chars/4 estimate (`_record_usage`). A call that failed or
    timed out is charged only if it produced something, by the rule of a step cut short (`_billable`). It only adds
    to the day's totals: it refuses nothing (the next step's check does), and it is not part of the reply's own
    usage, which is the chat model's. The row is the reader's own: `call.model` (the canonical id `_turn_reader`
    resolved), kind "reader", so the admin's usage page can tell it from the chat's. The log line names it too."""
    if not call.finished and not _billable(call.usage, call.output):
        return
    usage = await asyncio.shield(_record_usage(user_id, call.usage, list(call.messages), call.output,
                                               model=call.model, kind="reader"))
    logger.info("reader usage user=%s model=%s tokens=%d+%d estimated=%s", user_id, call.model,
                usage.prompt_tokens, usage.completion_tokens, usage.estimated)


async def _record_usage(user_id: str, usage: Usage | None, messages: list[Message], output: str, *,
                        model: str, kind: str) -> Usage:
    """Record the step's usage now, under `model` (canonical `provider:name`) and `kind` ("chat" or "reader").
    A provider that sends no counts is charged an estimate (chars/4), so it can't be used for free (spec §5.6); the
    row marks those tokens as estimated."""
    if usage is None:
        prompt = math.ceil(sum(len(m.content) for m in messages) / 4)
        usage = Usage(prompt, math.ceil(len(output) / 4), estimated=True)
        logger.warning("Provider returned no usage; recorded an estimate (%d+%d tokens)",
                       usage.prompt_tokens, usage.completion_tokens)
    try:
        async with get_pool().connection() as conn:
            await inference_budget.record_usage(conn, user_id, usage.prompt_tokens, usage.completion_tokens,
                                                model=model, kind=kind, estimated=usage.estimated)
    except Exception:
        logger.warning("Usage accounting failed (fail-open)", exc_info=True)
    return usage
