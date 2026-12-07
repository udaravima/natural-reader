"""What the AudioSocket adapter logs about a call's inbound frames: one statistics line at the end, one warning per
unknown kind, and one warning when the audio runs at half the expected rate. Ids, counts, sizes and levels only."""
import asyncio
import logging
import re
import struct
from types import SimpleNamespace

import pytest

from server.phone import audiosocket
from server.phone.audiosocket import encode

from server.tests.test_phone_audiosocket import UID, Rig, collect


class Clock:
    """The adapter's clock, moved by hand so a test can say how long a call lasted."""

    def __init__(self):
        self.t = 100.0

    def __call__(self):
        return self.t


@pytest.fixture
def clock(monkeypatch):
    c = Clock()
    monkeypatch.setattr(audiosocket, "time", SimpleNamespace(monotonic=c))
    return c


def pcm(peak: int, n: int = 160) -> bytes:
    return struct.pack(f"<{n}h", *([0] * (n - 1) + [peak]))


async def run_call(frames: list[bytes], clock: Clock | None = None, tick: float | list[float] = 0.0,
                   consumer=None) -> None:
    """Send the frames as Asterisk would, one by one, moving the clock `tick` seconds after each."""
    ticks = tick if isinstance(tick, list) else [tick] * len(frames)
    async with Rig(behaviour=consumer or (lambda call: collect(call, []))) as rig:
        _, writer = await rig.connect()
        writer.write(encode(0x01, UID.bytes))
        await asyncio.sleep(0.05)              # the call exists (and has read the clock) before the clock moves
        for f, dt in zip(frames, ticks):
            writer.write(f)
            await writer.drain()
            if clock is not None:
                clock.t += dt
                await asyncio.sleep(0.005)     # let the adapter read it before the clock moves again
        writer.write(encode(0x00))
        await asyncio.wait_for(rig.finished.wait(), 5)
        writer.close()


def lines(caplog, text: str):
    return [r for r in caplog.records if text in r.getMessage()]


async def test_end_of_call_stats_line(caplog, clock):
    caplog.set_level(logging.INFO, logger="server.phone.audiosocket")
    frames = [encode(0x10, pcm(1200)), encode(0x10, pcm(-3000)), encode(0x10, pcm(50, n=80)),
              encode(0x03, b"5"), encode(0x03, b"6")]
    await run_call(frames, clock, tick=1.0)             # 5 frames, 5 s of call time
    (rec,) = lines(caplog, "inbound")
    msg = rec.getMessage()
    assert rec.levelno == logging.INFO
    assert "0x10=3" in msg and "0x03" not in msg        # keys are never counted: a count is a PIN's length
    assert "keys=yes" in msg                            # only whether any came
    assert "bytes=800" in msg                           # 320 + 320 + 160: audio only, so bytes mod 320 says nothing
    assert "audio_bytes_per_s=160" in msg               # 800 audio bytes over 5 s
    assert "sizes=160,320" in msg
    assert "peak=3000" in msg
    assert "seconds=5.0" in msg


def inbound(caplog) -> str:
    """The call's statistics line without the two fields the test's clock moves with each frame."""
    (rec,) = lines(caplog, "inbound frames")
    return re.sub(r" (seconds|audio_bytes_per_s)=\S+", "", rec.getMessage())


async def test_the_stats_line_is_the_same_however_many_keys_were_pressed(caplog, clock):
    # A verified try is 6 + 1 + the PIN's length + 1 keys: no field may move with how many keys came. Only the clock
    # fields differ, because run_call moves the clock once per frame.
    caplog.set_level(logging.INFO, logger="server.phone.audiosocket")
    audio = [encode(0x10, pcm(1200)), encode(0x10, pcm(-3000)), encode(0x10, pcm(50, n=80))]
    seen = []
    for keys in ("56", "123456789"):
        caplog.clear()
        await run_call(audio + [encode(0x03, k.encode()) for k in keys], clock, tick=1.0)
        seen.append(inbound(caplog))
    assert seen[0] == seen[1]
    assert "keys=yes" in seen[0] and "bytes=800" in seen[0]


async def test_unknown_kind_is_logged_once_per_kind(caplog):
    caplog.set_level(logging.INFO, logger="server.phone.audiosocket")
    frames = [encode(0x11, b"\x00" * 10)] * 100 + [encode(0x12, b"\x00")] * 10
    await run_call(frames)
    unknown = lines(caplog, "unknown frame kind")
    assert len(unknown) == 2
    assert sorted("0x11" in r.getMessage() for r in unknown) == [False, True]
    assert any("0x12" in r.getMessage() for r in unknown)


def stats(caplog):
    return lines(caplog, "inbound frames")


async def test_cancelled_consumer_still_logs_stats_once(caplog, clock):
    """call.py _finish cancels the task that iterates events() before it calls hang_up()."""
    caplog.set_level(logging.INFO, logger="server.phone.audiosocket")
    started = asyncio.Event()

    async def consume_until_cancelled(call):
        async for _ in call.events():
            started.set()
        await asyncio.sleep(0)

    async def behaviour(call):
        task = asyncio.ensure_future(consume_until_cancelled(call))
        await asyncio.wait_for(started.wait(), 5)
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        await call.hang_up()

    async with Rig(behaviour=behaviour) as rig:
        _, writer = await rig.connect()
        writer.write(encode(0x01, UID.bytes) + encode(0x10, b"\x01" * 320))
        await asyncio.wait_for(rig.finished.wait(), 5)
        writer.close()
    assert len(stats(caplog)) == 1


async def test_app_hang_up_without_reading_logs_stats_once(caplog, clock):
    caplog.set_level(logging.INFO, logger="server.phone.audiosocket")

    async def behaviour(call):
        await call.hang_up()

    await run_call([], consumer=behaviour)
    assert len(stats(caplog)) == 1


async def test_caller_hang_up_logs_stats_once(caplog, clock):
    caplog.set_level(logging.INFO, logger="server.phone.audiosocket")
    await run_call([encode(0x10, b"\x01" * 320)], clock, tick=0.02)
    (rec,) = stats(caplog)
    assert "keys=no" in rec.getMessage()


HALF = encode(0x10, b"\x01" * 160)      # 8,000 B/s at 20 ms
FULL = encode(0x10, b"\x01" * 320)      # 16,000 B/s at 20 ms


async def test_half_rate_audio_warns_once(caplog, clock):
    """160-byte frames every 20 ms = 8,000 B/s: a G.722 phone's bytes labelled as linear. Four steady seconds of
    them gives one warning that names the fix."""
    caplog.set_level(logging.INFO, logger="server.phone.audiosocket")
    await run_call([HALF] * 260, clock, tick=0.02)                              # 5.2 s
    (w,) = lines(caplog, "/c(slin)")
    assert w.levelno == logging.WARNING


async def test_full_rate_audio_does_not_warn(caplog, clock):
    caplog.set_level(logging.INFO, logger="server.phone.audiosocket")
    await run_call([FULL] * 260, clock, tick=0.02)
    assert not lines(caplog, "/c(slin)")


async def test_a_gap_in_the_window_means_no_verdict(caplog, clock):
    """Full-rate slin with a 1.5 s gap (DTX, or a stalled loop) averages about 8,000 B/s: not the codec fault."""
    caplog.set_level(logging.INFO, logger="server.phone.audiosocket")
    ticks = [0.02] * 100 + [1.5] + [0.02] * 160
    await run_call([FULL] * 261, clock, tick=ticks)
    assert not lines(caplog, "/c(slin)")


async def test_a_stall_then_a_burst_does_not_warn(caplog, clock):
    """The loop stalls, then the buffered frames are read back to back: the clock jumps, the frames arrive together."""
    caplog.set_level(logging.INFO, logger="server.phone.audiosocket")
    ticks = [0.02] * 100 + [2.0] + [0.0] * 80 + [0.02] * 100
    await run_call([FULL] * 281, clock, tick=ticks)
    assert not lines(caplog, "/c(slin)")
