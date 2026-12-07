"""Kokoro lanes: how many Kokoro sessions render at once (TTS_LANES), and the pool that hands them out.

One Kokoro session renders one thing at a time, and one render stops getting faster past about 6 threads
(tts_threads.py). On a machine with cores to spare, several sessions rendering at once serve several readers,
callers and batches together. Measured 2026-11-29 on 32 threads (24 cores), 6 threads per lane:
1 lane = 78 chars/s, 2 = 107, 3 = 124 (1.59x), 4 = 135, each extra lane about 370 MB of RAM. A render alone is
no faster; what changes is how long the last of several waits.

The default is 1, exactly the old single lock: a small machine has no cores to spare, and Whisper and a local
model share them. A deployer opts in with TTS_LANES=N.

A lane is held from the moment a request gets it until its render's thread ends. A thread can't be stopped, so a
caller cancelled mid-render (a phone barge-in, a closed tab) leaves the lane busy until Kokoro returns; releasing
it earlier would start a second render on the same engine. Waiters get lanes in arrival order (asyncio.Semaphore
hands a released slot to the first waiter, and a newcomer can't take it while anyone waits)."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import os
from collections.abc import Mapping

logger = logging.getLogger(__name__)


def tts_lanes(env: Mapping[str, str] = os.environ, cores: int | None = None, threads: int = 6) -> int:
    """TTS_LANES, at least 1. A value that isn't a whole number of 1 or more keeps 1 and says so. More lanes than
    the CPUs can feed (lanes x threads > the CPUs this process may use, counting hyper-threads) is kept, since
    the deployer may know better, but warned about. Inside a container that is its CPU set where Python can tell
    (os.process_cpu_count, 3.13+); a CPU quota without a CPU set still shows the host's count."""
    raw = (env.get("TTS_LANES") or "").strip()
    if not raw:
        return 1
    try:
        lanes = int(raw)
    except ValueError:
        lanes = 0
    if lanes < 1:
        logger.warning("TTS_LANES=%r is not a whole number of 1 or more; using 1 lane", raw)
        return 1
    count = getattr(os, "process_cpu_count", os.cpu_count)
    cores = cores or count() or 1
    if lanes * threads > cores:
        logger.warning("TTS_LANES=%d with TTS_CPU_THREADS=%d needs %d threads, but this process has %d CPUs: the "
                       "lanes will slow each other (and Whisper or a local model). Lower TTS_LANES or "
                       "TTS_CPU_THREADS.", lanes, threads, lanes * threads, cores)
    return lanes


class KokoroLanes:
    """A pool of Kokoro engines, one render per engine at a time."""

    def __init__(self, engines):
        self._engines = list(engines)
        if not self._engines:
            raise ValueError("KokoroLanes needs at least one engine")
        self._free = list(self._engines)
        self._slots = asyncio.Semaphore(len(self._engines))

    @property
    def size(self) -> int:
        return len(self._engines)

    def idle(self) -> bool:
        """No lane is in use (every engine is free)."""
        return len(self._free) == len(self._engines)

    @contextlib.asynccontextmanager
    async def holding(self):
        """Wait for a free lane, and yield `run(fn, *args)`, which runs the blocking `fn(engine, *args)` in the
        executor on that lane's engine. The lane is released when the holder leaves, or, if the holder leaves
        while a job still runs, when that job's thread ends. A cancellation while waiting for a lane holds nothing."""
        await self._slots.acquire()
        engine = self._free.pop()
        job = None

        def give_back():
            self._free.append(engine)
            self._slots.release()

        async def run(fn, *args):
            # One job at a time on a lane: a second while the first's thread runs (two runs at once, or another
            # after a cancelled one was caught) would be two renders on one engine.
            nonlocal job
            if job is not None and not job.done():
                raise RuntimeError("a Kokoro lane runs one job at a time")
            job = asyncio.get_running_loop().run_in_executor(None, fn, engine, *args)
            return await asyncio.shield(job)

        try:
            yield run
        finally:
            if job is None or job.done():
                give_back()
            else:
                job.add_done_callback(lambda f: (f.cancelled() or f.exception(), give_back()))
