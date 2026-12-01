"""The keypad phase of a call on a members-only line (spec 5.2 steps 2-4, 5.3): the caller keys their phone id, then
`#`, then their PIN, then `#`, and the line checks them.

What the caller hears comes from the phase's own pacer, which starts at once and sends a frame every 20 ms whatever
else happens (Asterisk drops a call after 2 s without audio), so no prompt, check or slow database makes a gap. The
recognizer and the voice detector are off. Keys are kept in memory only: nothing here logs, returns or stores one,
and a failing check is logged by its type alone (a database error can carry the values it was given).

Where keys come from (spec 5.3, rulings R40 and R40b): AudioSocket's 0x03 key events, and the tone detector over the
caller's audio, for a PBX that passes the beeps on as sound. Key events are the authority. Once one carrying a real
key (0-9, `*`, `#`) has arrived, the detector is ignored for the rest of the call: a PBX that sends them sends them
for every key, and one false tone (a TV, a voice) must never shut them out. An event that is no key (A-D, an empty
or garbled payload) is dropped and proves nothing. Before the first real event, the detector's keys count. A press
that comes both ways counts once: Asterisk sends a key's event when the key is released, so an event within
SAME_PRESS_S of the end of the same key's tones is that press, however long the key was held.

The rules, in order:
- `greeting`, then `ask_id`. A key cuts the prompt that is playing, and what is queued behind it (type-ahead).
- `*` clears the entry; `#` ends it, and is ignored on an empty entry; past MAX_ENTRY digits, digits are dropped until
  `#` or `*`.
- After the id, `ask_pin`; after the PIN, `check(id, pin)`. Keys are ignored while it runs.
- Verified: the phase returns, its pacer still sending silence, until the service calls `quiet()` just before the
  conversation's own pacer starts.
- A mismatch (a right PIN the check refused included): `not_matched`, then `ask_id`. The TRIES-th plays `goodbye` and
  ends "refused".
- KEY_WAIT_S with no key, counted from the end of the prompt or from the last key, plays the prompt again and clears
  the entry half keyed, so the caller starts it over (R49); a second wait in a row plays `goodbye` and ends "idle".
- At KEYPAD_MAX_S from the phase's start, or at the line's longest call from the call's start, whichever comes first:
  `goodbye`, "limit".
- The caller hangs up (a `HungUp`, or the pacer's send failing): "caller", at once. A check that raises: `busy`,
  "error".
- Every ending but "verified" plays its clip out (no key cuts it), stops the pacer and returns. A cancel from outside
  stops the pacer too: only a verified result that `run()` returns leaves it sending.

A check is never cancelled (ruling R34): a caller who keys `#` and hangs up at once still has the failure counted, or
PIN guessing would slip past spec 5.4's limits. Whatever ends the phase while a check runs, the phase waits for the
check, CHECK_GRACE_S at most, before it returns; past that the check carries on alone.

The phase stops reading the call by cancelling its reader, so hand it a `SharedMedia` when anything reads the call
after it."""
from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Coroutine
from dataclasses import dataclass, field
from typing import Literal

from .dtmf import DtmfDetector
from .media import CallMedia, Digit, HungUp
from .pacer import Pacer
from .verify import Check

logger = logging.getLogger(__name__)

KEY_WAIT_S, KEYPAD_MAX_S, MAX_ENTRY, TRIES = 10.0, 60.0, 12, 3
SAME_PRESS_S = 0.5        # a key event this soon after the same key's tones ended is that same press
CHECK_GRACE_S = 5.0       # how long an ending waits for a check that is still running
KEYS = frozenset("0123456789*#")

# Checks still running, held here so that one outliving its phase (past CHECK_GRACE_S) is never garbage-collected
# half-way: it must reach its counts.
_checks: set[asyncio.Task] = set()


@dataclass(frozen=True)
class KeypadResult:
    outcome: Literal["verified", "refused", "idle", "limit", "caller", "error"]
    user_id: str | None = None     # set only for "verified"


# What the phase hears about, besides the media's HungUp.

@dataclass(frozen=True)
class _Key:
    key: str = field(repr=False)   # never in a log line, even by accident


@dataclass(frozen=True)
class _Drained:
    """The pacer has played out everything queued."""


@dataclass(frozen=True)
class _Wait:
    gen: int


@dataclass(frozen=True)
class _Limit:
    """The phase, or the call, has run out of time."""


@dataclass(frozen=True)
class _LineDown:
    """The pacer's send failed: the caller is gone."""


@dataclass(frozen=True)
class _Deaf:
    """Reading the call failed: the caller can't be heard any more."""


@dataclass(frozen=True)
class _Checked:
    task: asyncio.Task


@dataclass
class _Heard:
    """A key the detector gave, and when its tones were last heard: the end of the press once it is let go."""
    key: str = field(repr=False)
    at: float


class _KeySources:
    """The call's key events and audio, made into key presses (R40, R40b)."""

    def __init__(self, detector: DtmfDetector) -> None:
        self._detector = detector
        self._events = False                  # a real key event has arrived: the detector is off for good
        self._heard: list[_Heard] = []        # keys the detector gave that no key event has matched yet

    def event(self, key: str, at: float) -> str | None:
        if key not in KEYS:
            return None                       # A-D, an empty or garbled payload: not a key, and proves nothing
        self._events = True
        self._forget(at)
        for i, heard in enumerate(self._heard):
            if heard.key == key:
                del self._heard[i]
                return None                   # the press the detector already gave
        return key

    def audio(self, pcm: bytes, at: float) -> list[str]:
        if self._events:
            return []
        keys = self._detector.push(pcm)
        self._forget(at)
        self._heard += [_Heard(key, at) for key in keys]
        if self._heard and self._heard[-1].key == self._detector.sounding:
            # Still held. Asterisk sends a key's 0x03 when it is released, so the same-press window runs from the
            # tones' end: a key held for a second is still one press when its event comes.
            self._heard[-1].at = at
        return keys

    def _forget(self, at: float) -> None:
        self._heard = [heard for heard in self._heard if at - heard.at <= SAME_PRESS_S]


class KeypadPhase:
    def __init__(self, media: CallMedia, clips: dict[str, list[bytes]],
                 check: Callable[[str, str], Awaitable[Check]], *, clock: Callable[[], float],
                 sleep: Callable[[float], Awaitable[None]], started_at: float, max_call_s: int) -> None:
        self._media = media
        self._clips = clips
        self._check = check
        self._clock = clock
        self._sleep = sleep
        self._started_at = started_at             # when the call began, on `clock`
        self._max_call_s = max_call_s
        self._pacer = Pacer(media.send, clock, sleep)
        self._pacer_task: asyncio.Task | None = None
        self._inbox: asyncio.Queue = asyncio.Queue()
        self._tasks: set[asyncio.Task] = set()    # the reader and the timers
        self._t0 = 0.0
        self._entry = ""
        self._phone_id: str | None = None         # the id keyed, while the PIN is keyed
        self._prompt = "ask_id"                   # what a wait plays again
        self._mismatches = 0
        self._waits = 0                           # waits in a row with no key
        self._wait_gen = 0
        self._wait_task: asyncio.Task | None = None
        self._checking: asyncio.Task | None = None
        self._ending: str | None = None           # the outcome, once its ending clip is playing

    async def run(self) -> KeypadResult:
        self._t0 = self._clock()
        keys = _KeySources(DtmfDetector(self._media.sample_rate))   # a fresh detector: no half-heard press carried in
        self._pacer.on_drained(lambda: self._post(_Drained()))
        self._say("greeting")
        self._say("ask_id")
        self._pacer_task = asyncio.create_task(self._pacer.run())
        self._pacer_task.add_done_callback(self._pacer_stopped)
        self._spawn(self._receive(keys), self._receiver_stopped)
        self._spawn(self._limit())
        if not self._pacer.busy():
            self._arm()                           # without prompt clips, the wait starts now
        outcome = "cancelled"                     # until run() has a result to return
        try:
            result = await self._finish()
            outcome = result.outcome
            return result
        finally:
            # Only a verified result that run() actually returns keeps the pacer on, for the service to quiet().
            # Every other way out stops it here, a cancel from outside (once, or again during the wait for a check)
            # included, so two pacers never send at once (R35).
            logger.info("phone keypad line=%s outcome=%s mismatches=%d seconds=%.1f", self._media.line_id,
                        outcome, self._mismatches, self._clock() - self._t0)
            if outcome != "verified":
                await self.quiet()

    async def quiet(self) -> None:
        """Stop the pacer. The service calls it once the call is open, just before the conversation's own pacer
        starts; every other ending has already called it. Safe to call twice. The pacer is cancelled before the
        first await, so even a quiet() that is itself cancelled leaves no pacer sending."""
        task, self._pacer_task = self._pacer_task, None
        if task is None:
            return
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)

    async def _finish(self) -> KeypadResult:
        """The phase's outcome, once everything but the pacer has stopped and a running check has ended (R34)."""
        result = KeypadResult("error")
        try:
            result = await self._converse()
        except Exception as exc:
            # The type alone, never logger.exception: a message or a traceback's values could carry a key.
            logger.error("phone keypad line %s: the phase failed (%s)", self._media.line_id, type(exc).__name__)
        finally:
            await self._close()
        return result

    # --- the phase ---

    async def _converse(self) -> KeypadResult:
        """The one consumer of everything that happens, so no two decisions interleave."""
        while True:
            event = await self._inbox.get()
            if isinstance(event, (HungUp, _LineDown)):
                return self._gone(event)
            result = self._ending_over(event) if self._ending else self._handle(event)
            if result is not None:
                return result

    def _gone(self, event: HungUp | _LineDown) -> KeypadResult:
        """The caller is gone. An ending already under way keeps its outcome."""
        if self._ending:
            return KeypadResult(self._ending)
        return KeypadResult("error" if isinstance(event, HungUp) and event.reason == "error" else "caller")

    def _ending_over(self, event: object) -> KeypadResult | None:
        """An ending can't be interrupted: it is over once its clip has gone out."""
        if isinstance(event, _Drained) and not self._pacer.busy():
            return KeypadResult(self._ending)
        return None

    def _handle(self, event: object) -> KeypadResult | None:
        match event:
            case _Key(key=key):
                self._key(key)
            case _Drained():
                if self._checking is None and not self._pacer.busy():
                    self._arm()                   # the prompt is over: the wait counts from now
            case _Wait(gen=gen):
                self._waited(gen)
            case _Limit():
                self._end("limit", "goodbye")
            case _Deaf():
                self._end("error", "goodbye")
            case _Checked(task=task):
                return self._checked(task)
        return None

    def _key(self, key: str) -> None:
        if self._checking is not None:
            return                                # keys are ignored while the check runs
        self._pacer.stop_reply()                  # type-ahead: a key cuts the prompt
        self._waits = 0
        self._disarm()
        if key == "*":
            self._entry = ""
        elif key == "#":
            if self._entry:
                self._entered()
        elif len(self._entry) < MAX_ENTRY:
            self._entry += key
        if self._checking is None and not self._pacer.busy():
            self._arm()                           # the wait counts from this key

    def _entered(self) -> None:
        entry, self._entry = self._entry, ""
        if self._phone_id is None:
            self._phone_id = entry
            self._prompt = "ask_pin"
            self._say("ask_pin")
            return
        phone_id, self._phone_id = self._phone_id, None
        self._prompt = "ask_id"
        task = asyncio.ensure_future(self._check(phone_id, entry))
        _checks.add(task)
        task.add_done_callback(_checks.discard)
        task.add_done_callback(_read_outcome)
        task.add_done_callback(lambda t: self._post(_Checked(t)))
        self._checking = task

    def _checked(self, task: asyncio.Task) -> KeypadResult | None:
        self._checking = None
        failed = _failure(task)
        if failed is not None:
            logger.warning("phone keypad line %s: the check failed (%s)", self._media.line_id, failed)
            self._end("error", "busy")
            return None
        check: Check = task.result()
        if check.outcome == "verified":
            return KeypadResult("verified", check.user_id)
        self._mismatches += 1
        if self._mismatches >= TRIES:
            self._end("refused", "goodbye")
            return None
        self._say("not_matched")
        self._say("ask_id")
        if not self._pacer.busy():
            self._arm()
        return None

    def _waited(self, gen: int) -> None:
        if gen != self._wait_gen:
            return
        self._wait_task = None
        if self._waits:
            self._end("idle", "goodbye")
            return
        self._waits = 1
        self._entry = ""                          # R49: the prompt again means that entry again, from its start
        if not self._say(self._prompt):
            self._arm()

    def _end(self, outcome: str, clip: str) -> None:
        """The phase ends on our side. The clip cuts any prompt playing and plays out; nothing interrupts it."""
        self._ending = outcome
        self._disarm()
        self._pacer.stop_reply()
        self._say(clip)
        if not self._pacer.busy():
            self._post(_Drained())

    async def _close(self) -> None:
        self._disarm()
        for task in self._tasks:
            task.cancel()                         # its done callbacks run later, so the set holds still here
        await asyncio.gather(*self._tasks, return_exceptions=True)
        await self._settle()                      # while the pacer, if the line is up, still sends

    async def _settle(self) -> None:
        """R34: a check still running when the phase ends is waited for, CHECK_GRACE_S at most, and never
        cancelled, so its counts are written."""
        task = self._checking
        if task is None or task.done():
            return
        grace = asyncio.ensure_future(self._sleep(CHECK_GRACE_S))
        try:
            await asyncio.wait({task, grace}, return_when=asyncio.FIRST_COMPLETED)
        finally:
            grace.cancel()
            await asyncio.gather(grace, return_exceptions=True)
        if not task.done():
            logger.warning("phone keypad line %s: the check is still running %.0f s after the phase ended; it "
                           "carries on alone", self._media.line_id, CHECK_GRACE_S)
        elif (failed := _failure(task)) is not None:
            logger.warning("phone keypad line %s: the check failed (%s)", self._media.line_id, failed)

    # --- hearing the caller ---

    async def _receive(self, keys: _KeySources) -> None:
        async for event in self._media.events():
            if isinstance(event, HungUp):
                self._post(event)
                return
            at = self._clock()
            if isinstance(event, Digit):
                pressed = keys.event(event.key, at)
                presses = [pressed] if pressed is not None else []
            else:
                presses = keys.audio(event.pcm, at)
            for key in presses:
                self._post(_Key(key))
        self._post(HungUp("caller"))               # a media whose events just end has ended all the same

    # --- the line speaking ---

    def _say(self, kind: str) -> bool:
        pcms = self._clips.get(kind) or []
        if not pcms:
            logger.warning("phone keypad line %s: the line has no %s clip", self._media.line_id, kind)
            return False
        self._pacer.play(pcms[0])
        return True

    # --- the timers ---

    def _arm(self) -> None:
        self._disarm()
        self._wait_task = self._spawn(self._wait(self._wait_gen))

    def _disarm(self) -> None:
        self._wait_gen += 1
        if self._wait_task is not None:
            self._wait_task.cancel()
            self._wait_task = None

    async def _wait(self, gen: int) -> None:
        await self._sleep(KEY_WAIT_S)
        self._post(_Wait(gen))

    async def _limit(self) -> None:
        deadline = min(self._t0 + KEYPAD_MAX_S, self._started_at + self._max_call_s)
        await self._sleep(max(0.0, deadline - self._clock()))
        self._post(_Limit())

    # --- plumbing ---

    def _pacer_stopped(self, task: asyncio.Task) -> None:
        if task.cancelled():
            return
        exc = task.exception()
        if not isinstance(exc, ConnectionError):
            logger.error("phone keypad line %s: the pacer stopped (%s)", self._media.line_id, type(exc).__name__)
        self._post(_LineDown())

    def _receiver_stopped(self, task: asyncio.Task) -> None:
        if not task.cancelled() and task.exception() is not None:
            logger.error("phone keypad line %s: hearing the caller failed (%s)", self._media.line_id,
                         type(task.exception()).__name__)
            self._post(_Deaf())

    def _spawn(self, coro: Coroutine, done: Callable[[asyncio.Task], None] | None = None) -> asyncio.Task:
        task = asyncio.create_task(coro)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        if done is not None:
            task.add_done_callback(done)
        return task

    def _post(self, event: object) -> None:
        self._inbox.put_nowait(event)


def _failure(task: asyncio.Task) -> str | None:
    """Why a finished check failed, as a type name only; None when it gave an answer."""
    if task.cancelled():
        return "cancelled"
    exc = task.exception()
    return None if exc is None else type(exc).__name__


def _read_outcome(task: asyncio.Task) -> None:
    """Read a check's exception even when no phase is left to, so asyncio never logs it (with its message)."""
    if not task.cancelled():
        task.exception()
