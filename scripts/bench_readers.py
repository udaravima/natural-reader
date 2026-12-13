"""Run from a model-equipped checkout with the backend Python environment."""
import asyncio
import resource
import statistics
import time

from server.model import engines
from server.tts_lanes import KokoroLanes


def render(engine):
    samples, _ = engine.create("The reader is ready for a short listening test.", voice="af_heart")
    if not len(samples):
        raise RuntimeError("No audio returned")


async def main():
    lanes = KokoroLanes(engines)

    async def reader():
        start = time.perf_counter()
        async with lanes.holding() as run:
            wait = time.perf_counter() - start
            await run(render)
        return wait, time.perf_counter() - start

    await reader()
    results = [await asyncio.gather(reader(), reader()) for _ in range(3)]
    for i in range(2):
        wait, total = (statistics.median(pair[i][j] for pair in results) for j in range(2))
        print(f"Reader {i+1} median queue {wait:.3f}s, total {total:.3f}s")
    print(f"Linux peak process RSS {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024:.1f} MiB")


if __name__ == "__main__":
    asyncio.run(main())
