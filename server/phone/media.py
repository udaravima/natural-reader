"""The transport-neutral side of a phone call (spec §5.6).

A call session talks to a `CallMedia` and never to a socket, so another way in (a WebSocket channel, a SIP
account, a browser test call) only has to implement this protocol."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import AsyncIterator, Protocol


@dataclass(frozen=True)
class Audio:
    """What the caller said: s16le mono PCM at the media's `sample_rate`."""
    pcm: bytes


@dataclass(frozen=True)
class Digit:
    """A key the caller pressed ("0"-"9", "*", "#")."""
    key: str


@dataclass(frozen=True)
class HungUp:
    """The call is over, and the last event. `reason` is "caller" (they hung up or the link dropped) or "error"."""
    reason: str


class CallMedia(Protocol):
    sample_rate: int                       # 8000 for AudioSocket
    line_id: str                           # from the first frame

    def events(self) -> AsyncIterator[Audio | Digit | HungUp]: ...
    async def send(self, pcm: bytes) -> None: ...   # one frame; the pacer calls it every 20 ms
    async def hang_up(self) -> None: ...


class SharedMedia(CallMedia):
    """One call's media, read by one reader after another: the keypad phase, then the conversation (spec 5.2).

    Cancelling a reader of an async generator ends the generator. For AudioSocket that ends the call's stream (and
    writes its end-of-call line), perhaps half-way through a frame. So one pump task, started by the first
    `events()`, reads the real events into a queue, and readers only take from the queue: a reader may stop, or be
    cancelled while it waits, and the next one (or the same one) carries on from the next event. Nothing cancels
    the pump; it ends with the real events, which a hang-up brings about. Their end stays for every later reader:
    the `HungUp` (one is added when the events just stop), or the error they raised.

    One reader at a time: two at once would split the events between them. `send` and `hang_up` pass through."""

    def __init__(self, media: CallMedia) -> None:
        self._media = media
        self.sample_rate = media.sample_rate
        self.line_id = media.line_id
        self._queue: asyncio.Queue[Audio | Digit | HungUp | Exception] = asyncio.Queue()
        self._pump: asyncio.Task | None = None

    def events(self) -> AsyncIterator[Audio | Digit | HungUp]:
        if self._pump is None:
            self._pump = asyncio.get_running_loop().create_task(self._run_pump())
        return _Reader(self._queue)

    async def send(self, pcm: bytes) -> None:
        await self._media.send(pcm)

    async def hang_up(self) -> None:
        await self._media.hang_up()

    async def _run_pump(self) -> None:
        end: HungUp | Exception = HungUp("caller")      # events that just stop have ended the call all the same
        events = self._media.events()
        try:
            async for event in events:
                if isinstance(event, HungUp):
                    end = event
                    break
                self._queue.put_nowait(event)
        except Exception as exc:
            end = exc
        self._queue.put_nowait(end)
        close = getattr(events, "aclose", None)
        if close is not None:
            await close()                               # at its last yield: nothing is left to run


class _Reader:
    """One reader of a `SharedMedia`. Waiting is all it does, so cancelling a wait loses nothing (a cancelled
    `Queue.get` has taken no item) and the reader can be read again."""

    def __init__(self, queue: asyncio.Queue) -> None:
        self._queue = queue
        self._done = False

    def __aiter__(self) -> _Reader:
        return self

    async def __anext__(self) -> Audio | Digit | HungUp:
        if self._done:
            raise StopAsyncIteration
        event = await self._queue.get()
        if isinstance(event, (HungUp, Exception)):
            self._queue.put_nowait(event)               # the end stays for whoever reads next
            self._done = True
            if isinstance(event, Exception):
                raise event
        return event
