"""Reading a document's text in a process of its own.

What a file holds has little to do with its size. A 1 KB PDF can list one page thousands of times, and 10 MB of
one-letter Markdown paragraphs needs over 4 GB to parse. Read inside the server, either takes every open chat and call
down with it. So the reading (extract.py) runs in a child process that may use only so much memory and time, and that
stops at a number of pages and characters. A document past a limit is refused with a reason, never cut short.

The child gets the job on stdin and answers in JSON on stdout: nothing it sends back is ever run. It is given none of
the server's secrets (`child_env`). It runs this file: `python -m server.services.extract_worker`."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import subprocess
import sys
import tempfile
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import docling_convert, extract
from .extract import Chunk, Extraction, OutlineEntry, TooMuch

logger = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parents[2]
MIB = 1024 * 1024
# What a Python process needs from the server's environment. Everything else, secrets included, stays behind.
_ENV = ("PATH", "PYTHONPATH", "PYTHONHOME", "LD_LIBRARY_PATH", "LANG", "LC_ALL", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR")
_CRASHED = "it needs more memory than this server allows for one document, or the file is damaged"


@dataclass(frozen=True)
class Limits:
    pages: int
    chars: int       # characters of text in the whole document
    memory_mb: int   # Linux only: elsewhere the other three still hold
    seconds: int


def load_limits(env=os.environ) -> Limits:
    """Generous for real books: a 5,000-page PDF took 3 seconds and 80 MB, a 10 MB text file 180 MB."""
    return Limits(pages=extract._read_int(env, "EXTRACT_MAX_PAGES", 10_000, 1, 1_000_000),
                  chars=extract._read_int(env, "EXTRACT_MAX_CHARS", 20_000_000, 1000, 1_000_000_000),
                  memory_mb=extract._read_int(env, "EXTRACT_MEMORY_MB", 1024, 128, 1_000_000),
                  seconds=extract._read_int(env, "EXTRACT_TIMEOUT_S", 120, 1, 86_400))


def child_env() -> dict[str, str]:
    return {name: os.environ[name] for name in _ENV if name in os.environ}


# ---------- the server's side ----------

async def read_file(path: Path, file_type: str) -> Extraction:
    """The stored file's text, its chunks already split for indexing. Raises TooMuch past a limit, RuntimeError for a
    file that can't be read."""
    return await _run({"path": str(path), "file_type": file_type})


async def read_pages(pages: list[tuple[int, str]]) -> Extraction:
    """A converted document's (page number, Markdown) pages: one chunk per page with words, split, and the headings."""
    return await _run({"pages": pages})


async def _run(job: dict[str, Any]) -> Extraction:
    child = _Child(job, load_limits())
    try:
        # A thread that waits, not asyncio's own subprocesses: those don't exist on the event loop Windows needs here.
        return await asyncio.to_thread(child.answer)
    except asyncio.CancelledError:
        child.stop()
        raise


class _Child:
    def __init__(self, job: dict[str, Any], limits: Limits):
        self._limits = limits
        self._job = {**job, "split": [extract.CHUNK_MAX_CHARS, extract.CHUNK_OVERLAP_CHARS]}
        self._lock = threading.Lock()
        self._process: subprocess.Popen | None = None
        self._stopped = False

    def stop(self) -> None:
        with self._lock:
            self._stopped = True
            if self._process is not None:
                self._process.kill()

    def answer(self) -> Extraction:
        with tempfile.TemporaryFile() as given, tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
            given.write(json.dumps(self._job).encode())
            given.seek(0)
            with self._lock:
                if self._stopped:
                    raise RuntimeError("stopped before it began")
                self._process = subprocess.Popen(
                    [sys.executable, "-m", "server.services.extract_worker", json.dumps(vars(self._limits))],
                    stdin=given, stdout=out, stderr=err, cwd=ROOT, env=child_env())
            try:
                code = self._process.wait(self._limits.seconds)
            except subprocess.TimeoutExpired:
                self._process.kill()
                self._process.wait()
                n = self._limits.seconds
                raise TooMuch(f"reading it took longer than {n} second{'' if n == 1 else 's'}") from None
            err.seek(0)
            if said := err.read(4000).decode("utf-8", "replace").strip():
                logger.warning("Reading a document: %s", said)
            if code != 0:
                logger.warning("The process reading a document ended with %s", code)
                raise TooMuch(_CRASHED)
            out.seek(0)
            answer = json.load(out)
        if "too_much" in answer:
            raise TooMuch(answer["too_much"])
        if "error" in answer:
            raise RuntimeError(answer["error"])
        return Extraction([Chunk(*c) for c in answer["chunks"]], answer["page_count"],
                          tuple(OutlineEntry(*o) for o in answer["outline"]), answer["opening"])


# ---------- the child's side ----------

def _hold_to(limits: Limits) -> None:
    """The operating system's limits on this process. They can't be raised again from inside it."""
    try:
        import resource
    except ImportError:   # Windows
        return
    for what, most in ((resource.RLIMIT_DATA, limits.memory_mb * MIB),
                       (resource.RLIMIT_CPU, limits.seconds + 5),        # if the server is gone and can't stop it
                       (resource.RLIMIT_FSIZE, 64 * MIB + 8 * limits.chars),   # the answer
                       (resource.RLIMIT_CORE, 0)):
        _, hard = resource.getrlimit(what)
        most = most if hard == resource.RLIM_INFINITY else min(most, hard)
        try:
            resource.setrlimit(what, (most, most))
        except (ValueError, OSError):   # a system without this one: the others still hold
            pass


def _read(job: dict[str, Any], limits: Limits) -> dict[str, Any]:
    if "pages" in job:
        got = _converted(job["pages"], limits)
    else:
        got = extract.extract_file(Path(job["path"]), job["file_type"], max_pages=limits.pages, max_chars=limits.chars)
    chunks = extract.split_chunks(got.chunks, *job["split"])
    return {"chunks": [(c.ord, c.page, c.chunk_type, c.text) for c in chunks], "page_count": got.page_count,
            "outline": [(o.level, o.text, o.page) for o in got.outline], "opening": got.opening}


def _converted(raw: list[tuple[int, str]], limits: Limits) -> Extraction:
    extract.check_length(sum(len(md) for _, md in raw), limits.chars)
    pages = [(page, md) for page, md in ((page, docling_convert.strip_figure_refs(md).strip()) for page, md in raw) if md]
    chunks = [Chunk(i, page, "page-md", md) for i, (page, md) in enumerate(pages)]
    return Extraction(chunks, len(raw), extract.outline_from_markdown_pages(pages), extract.opening_line(chunks))


def main() -> None:
    limits = Limits(**json.loads(sys.argv[1]))
    _hold_to(limits)
    # This process has one thread. The shared lock would import Docling to find its own: seconds, and much memory.
    extract.pdfium_lock = lambda: extract._PDFIUM_LOCK
    try:
        answer = _read(json.load(sys.stdin.buffer), limits)
    except TooMuch as e:
        answer = {"too_much": str(e)}
    except MemoryError:
        answer = {"too_much": f"it needs more than {limits.memory_mb:,} MB of memory to read"}
    except Exception as e:  # noqa: BLE001 - whatever the file did, the server hears it as words
        answer = {"error": str(e)[:500] or type(e).__name__}
    sys.stdout.buffer.write(json.dumps(answer).encode())


if __name__ == "__main__":
    main()
