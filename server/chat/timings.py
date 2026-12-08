"""Step timings for the debug switch (Admin → Deployment → Log step timings, `deployment.step_timings`).

A turn's marks are taken whether or not the switch is on (time.monotonic() costs nothing); only the log lines wait on
it. Deployments log at INFO, so the lines are INFO: a DEBUG line would never show. They carry ids, the model id, whole
milliseconds, finish reasons and tool names, never text: no question, tool argument or result, or document name.

    timing chat step session=<id> turn=<id> step=<n> model=<id> first_ms=<ms|-> step_ms=<ms> finish=<reason>
        tools=<name=ms[:failed],...|->
    timing chat turn session=<id> turn=<id> status=<outcome> setup_ms=<ms> [web_search_ms=<ms> [web_search=failed]]
        context_ms=<ms> steps=<n> total_ms=<ms>

A tool that returned an error (`ToolRun.ok` false: a search engine that is down, a page that wouldn't load) is marked
`:failed` in its step's list, and the approved search `web_search=failed` on the turn line: a failed call is often
quick, and an unmarked one reads as a fast success.

setup_ms is the turn's start up to its context: the profile, history and options reads, and the tools' setup. Then
the approved web search, if one ran, then the context build (with the app's own document search), then the steps.

A step's line is written when the next step starts or the turn ends, so it carries the tools its round ran.
"""
from __future__ import annotations

import logging
import time

from ..llm.types import ReasoningDelta, TextDelta, ToolCallReady

logger = logging.getLogger(__name__)

_OUTPUT = (ReasoningDelta, TextDelta, ToolCallReady)


def _ms(seconds: float | None) -> str:
    return "-" if seconds is None else str(max(0, round(seconds * 1000)))


class TurnTimings:
    def __init__(self, session_id: str, turn_id: str, model_id: str, started: float) -> None:
        self.on = False                     # the switch, read once per turn
        self._ids = f"session={session_id} turn={turn_id}"
        self._model = model_id
        self._started = started
        self.setup_s: float | None = None
        self.context_s: float | None = None
        self.web_search_s: float | None = None
        self.web_search_failed = False
        self._step: int | None = None
        self._step_at = self._first_at = self._end_at = 0.0
        self._first = False
        self._finish = "-"
        self._tools: list[str] = []

    def step(self, n: int) -> None:
        self.flush()
        self._step, self._step_at, self._first, self._end_at, self._finish = n, time.monotonic(), False, 0.0, "-"
        self._tools = []

    def setup_done(self) -> None:
        self.setup_s = time.monotonic() - self._started

    def chunk(self, chunk: object) -> None:
        if not self._first and isinstance(chunk, _OUTPUT):
            self._first, self._first_at = True, time.monotonic()

    def step_end(self, finish: str) -> None:
        self._end_at, self._finish = time.monotonic(), finish

    def finish(self, reason: str) -> None:
        """The step's finish, set after its end (a text tool call recovered from its reply is `tool_calls`)."""
        self._finish = reason

    def cut(self, reason: str = "error") -> None:
        """The turn failed: a step still streaming ends now, so its step_ms leaves out the error's handling."""
        if self._step is not None and not self._end_at:
            self.step_end(reason)

    def tool(self, name: str, offered: list, seconds: float, ok: bool = True) -> None:
        # The name is the model's output: one it made up could carry the user's words, so only offered names show.
        known = any(getattr(t, "name", None) == name for t in offered)
        self._tools.append(f"{name if known else 'other'}={_ms(seconds)}{'' if ok else ':failed'}")

    def flush(self, unfinished: str = "error") -> None:
        """`unfinished`: the finish a step that never got to its end shows, the turn's outcome (`aborted` for a Stop
        or a barge-in, `error` for a stream that raised)."""
        if self._step is None:
            return
        n, self._step = self._step, None
        if not self.on:
            return
        end = self._end_at or time.monotonic()
        finish = self._finish if self._end_at else unfinished
        logger.info("timing chat step %s step=%d model=%s first_ms=%s step_ms=%s finish=%s tools=%s", self._ids, n,
                    self._model, _ms(self._first_at - self._step_at if self._first else None),
                    _ms(end - self._step_at), finish, ",".join(self._tools) or "-")

    def turn_end(self, outcome: str, steps: int) -> None:
        """Called in run_turn's finally, just before _finalize: it must never raise, or the claim would stay held."""
        try:
            self.flush(outcome)
            if not self.on:
                return
            web = "" if self.web_search_s is None else f"web_search_ms={_ms(self.web_search_s)} "
            if self.web_search_s is not None and self.web_search_failed:
                web += "web_search=failed "
            logger.info("timing chat turn %s status=%s setup_ms=%s %scontext_ms=%s steps=%d total_ms=%s", self._ids,
                        outcome, _ms(self.setup_s), web, _ms(self.context_s), steps,
                        _ms(time.monotonic() - self._started))
        except Exception:  # noqa: BLE001 — see above
            logger.warning("The step timings of a turn couldn't be logged", exc_info=True)
