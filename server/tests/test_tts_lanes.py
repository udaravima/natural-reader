"""Kokoro lanes: N Kokoro sessions that render at once (TTS_LANES). Opt-in: the default, 1, is one render at a time,
as before, because a small machine has no cores to spare. On 32 threads, 3 lanes of 6 threads gave 1.59x the
throughput (measured 2026-11-29); one render alone is no faster.

What must hold with any number of lanes: an engine never renders two things at once, espeak-ng (the phonemizer,
global C state) never runs twice at once, a waiting request gets a lane in arrival order, and a render whose
caller was cancelled keeps its lane until its thread really ends."""
import asyncio
import logging
import threading
import time

import numpy as np
import pytest

from server import endpoints
from server.tts_lanes import KokoroLanes, tts_lanes


# --- the setting

def test_one_lane_unless_asked():
    assert tts_lanes({}, cores=4, threads=6) == 1
    assert tts_lanes({"TTS_LANES": "  "}, cores=4, threads=6) == 1


def test_reads_the_number_of_lanes():
    assert tts_lanes({"TTS_LANES": "3"}, cores=32, threads=6) == 3


@pytest.mark.parametrize("raw", ["0", "-2", "many"])
def test_a_bad_value_keeps_one_lane_and_says_so(raw, caplog):
    with caplog.at_level(logging.WARNING):
        assert tts_lanes({"TTS_LANES": raw}, cores=32, threads=6) == 1
    assert "TTS_LANES" in caplog.text


def test_warns_when_the_lanes_need_more_threads_than_the_machine_has(caplog):
    with caplog.at_level(logging.WARNING):
        assert tts_lanes({"TTS_LANES": "4"}, cores=8, threads=6) == 4      # the deployer may know better: kept
    assert "24 threads" in caplog.text and "8" in caplog.text
    caplog.clear()
    with caplog.at_level(logging.WARNING):
        tts_lanes({"TTS_LANES": "3"}, cores=32, threads=6)
    assert caplog.text == ""


# --- the pool

class _Engine:
    def __init__(self, name):
        self.name = name


class _Speak:
    """A `_speak` that records which engine ran, in what order, and how many at once; each render takes `seconds`,
    or waits for `release` when one is given."""

    def __init__(self, seconds=0.2, release=None):
        self.mu = threading.Lock()
        self.inside = self.peak = 0
        self.entries = []
        self.seconds, self.release = seconds, release

    def __call__(self, engine, text, voice, speed):
        with self.mu:
            self.inside += 1
            self.peak = max(self.peak, self.inside)
            self.entries.append((engine.name, text))
        try:
            if self.release is not None:
                self.release.wait(5)
            else:
                time.sleep(self.seconds)
        finally:
            with self.mu:
                self.inside -= 1
        return np.zeros(10, dtype=np.float32), 24000


async def _until(check, timeout=2.0):
    deadline = asyncio.get_running_loop().time() + timeout
    while not check():
        assert asyncio.get_running_loop().time() < deadline, "timed out"
        await asyncio.sleep(0.01)


def _pcm(text):
    return endpoints.kokoro_pcm(text, "af_heart", 1.0)


async def test_two_lanes_render_two_at_once_each_on_its_own_engine(monkeypatch):
    monkeypatch.setattr(endpoints, "lanes", KokoroLanes([_Engine("a"), _Engine("b")]))
    speak = _Speak(0.2)
    monkeypatch.setattr(endpoints, "_speak", speak)
    t0 = time.monotonic()
    await asyncio.gather(_pcm("A."), _pcm("B."))
    assert speak.peak == 2
    assert sorted(name for name, _ in speak.entries) == ["a", "b"]
    assert time.monotonic() - t0 < 0.35, "two lanes took as long as one"
    assert endpoints.lanes.idle()


async def test_one_lane_renders_one_at_a_time_as_before(monkeypatch):
    monkeypatch.setattr(endpoints, "lanes", KokoroLanes([_Engine("only")]))
    speak = _Speak(0.05)
    monkeypatch.setattr(endpoints, "_speak", speak)
    await asyncio.gather(*(_pcm(f"{i}.") for i in range(4)))
    assert speak.peak == 1 and len(speak.entries) == 4
    assert endpoints.lanes.idle()


async def test_a_request_waits_for_a_free_lane_in_arrival_order(monkeypatch):
    monkeypatch.setattr(endpoints, "lanes", KokoroLanes([_Engine("a"), _Engine("b")]))
    # Two executor threads can start in either order when both lanes free
    # together. Free one at a time so thread scheduling cannot mask FIFO.
    class Gate:
        def __init__(self):
            self.permits = threading.Semaphore(0)

        def wait(self, timeout):
            assert self.permits.acquire(timeout=timeout), "render was never released"

    gate = Gate()
    speak = _Speak(release=gate)
    monkeypatch.setattr(endpoints, "_speak", speak)
    tasks = []
    try:
        for text in ("A.", "B.", "C.", "D.", "E."):
            tasks.append(asyncio.create_task(_pcm(text)))
            await asyncio.sleep(0)  # let the request acquire a lane or queue
        await _until(lambda: len(speak.entries) == 2)
        for count in (3, 4, 5):
            gate.permits.release()
            await _until(lambda: len(speak.entries) == count)
    finally:
        gate.permits.release(5)
        await asyncio.gather(*tasks)
    order = [text for _, text in speak.entries]
    assert set(order[:2]) == {"A.", "B."} and order[2:] == ["C.", "D.", "E."]
    assert speak.peak == 2


async def test_a_cancelled_render_keeps_its_lane_until_its_thread_ends(monkeypatch):
    """Two lanes: a barge-in cancels A while its thread is in Kokoro. B may use the other lane at once, but C must
    wait: A's engine is still busy, and a second render on one engine is what the lock exists to prevent."""
    monkeypatch.setattr(endpoints, "lanes", KokoroLanes([_Engine("a"), _Engine("b")]))
    release = threading.Event()
    speak = _Speak(release=release)
    monkeypatch.setattr(endpoints, "_speak", speak)
    first = asyncio.create_task(_pcm("A."))
    try:
        await _until(lambda: len(speak.entries) == 1)
        first.cancel()
        with pytest.raises(asyncio.CancelledError):
            await first
        second = asyncio.create_task(_pcm("B."))
        await _until(lambda: len(speak.entries) == 2)
        third = asyncio.create_task(_pcm("C."))
        await asyncio.sleep(0.2)
        assert len(speak.entries) == 2, "a third render started while both engines were busy"
        engines_in_use = {name for name, _ in speak.entries}
        assert engines_in_use == {"a", "b"}
    finally:
        release.set()
    await asyncio.wait_for(asyncio.gather(second, third), 5)
    assert speak.peak == 2
    # Gathering B and C does not join A's shielded worker. Its done callback
    # can run last, even after both other callers have returned.
    await _until(endpoints.lanes.idle)


async def test_the_phonemizer_runs_one_at_a_time_even_with_lanes(monkeypatch):
    """espeak-ng turns text into phonemes and keeps global C state, so two lanes must never phonemize at once;
    the ONNX render, the slow part, does run in parallel."""
    mon = {"mu": threading.Lock(), "ph": 0, "ph_peak": 0, "cr": 0, "cr_peak": 0}

    def enter(key):
        with mon["mu"]:
            mon[key] += 1
            mon[f"{key}_peak"] = max(mon[f"{key}_peak"], mon[key])

    def leave(key):
        with mon["mu"]:
            mon[key] -= 1

    class Tokenizer:
        def phonemize(self, text, lang):
            enter("ph")
            time.sleep(0.05)
            leave("ph")
            return text

    class Engine:
        tokenizer = Tokenizer()

        def create(self, phonemes, voice, speed, is_phonemes):
            enter("cr")
            time.sleep(0.2)
            leave("cr")
            return np.zeros(10, dtype=np.float32), 24000

    monkeypatch.setattr(endpoints, "lanes", KokoroLanes([Engine(), Engine()]))
    await asyncio.gather(_pcm("A."), _pcm("B."))
    assert mon["ph_peak"] == 1, "espeak-ng ran twice at once"
    assert mon["cr_peak"] == 2, "the renders did not run in parallel"


async def test_a_lane_runs_one_job_at_a_time_even_if_asked_twice():
    """Every caller runs one job per holding. A second `run` while the first job's thread is still busy (two runs at
    once, or another run after a cancelled one was caught) would put two renders on one engine: refused."""
    pool = KokoroLanes([_Engine("a")])
    release = threading.Event()
    speak = _Speak(release=release)
    async with pool.holding() as run:
        first = asyncio.create_task(run(speak, "A.", "af_heart", 1.0))
        await _until(lambda: len(speak.entries) == 1)
        with pytest.raises(RuntimeError, match="one job at a time"):
            await run(speak, "B.", "af_heart", 1.0)
        release.set()
        await first
    assert len(speak.entries) == 1 and pool.idle()


def test_counts_the_cpus_this_process_may_use(monkeypatch, caplog):
    """A container's CPU set, not the host's: os.process_cpu_count where Python has it."""
    monkeypatch.setattr("os.process_cpu_count", lambda: 4, raising=False)
    with caplog.at_level(logging.WARNING):
        assert tts_lanes({"TTS_LANES": "2"}, threads=6) == 2
    assert "12 threads" in caplog.text and "4 CPUs" in caplog.text
