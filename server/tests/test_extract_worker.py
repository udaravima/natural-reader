"""Documents are read in a process of their own, with limits (services/extract_worker.py).

A small file can hold an enormous document: a PDF may list one page a million times, and 10 MB of one-letter
Markdown paragraphs needs over 4 GB to parse. Each test here uses a tiny limit rather than a huge file."""
from __future__ import annotations

import asyncio
import hashlib
import os
import time

import pytest

from server.services import doc_convert_job, doc_pipeline, docling_convert, extract, extract_worker
from server.services.extract import TooMuch
from server.tests.docs_harness import build_docs_app
from server.tests.pdfgen import make_pdf
from server.tests.test_docs_upload import _member, _upload


def repeated_page_pdf(text: str, times: int) -> bytes:
    """A PDF whose page tree lists its one page `times` times."""
    pdf = make_pdf([text])
    return pdf.replace(b"/Kids [4 0 R] /Count 1", b"/Kids [" + b"4 0 R " * times + b"] /Count %d" % times)


def _file(tmp_path, name: str, data: bytes):
    path = tmp_path / name
    path.write_bytes(data)
    return path


PARAGRAPHS = b"a\n\n" * 700_000   # 2 MB; about 800 MB of parser tokens


# ---------- the same answer ----------

@pytest.mark.parametrize("name,kind,data", [
    ("a.pdf", "pdf", make_pdf(["First page words. " * 200, "", "Third page."])),
    ("a.md", "markdown", "# Títle\n\nSome text 🙂 here.\n\n```\ncode()\n```\n\n## Next\n\n".encode() + b"Long one. " * 400),
    ("a.txt", "text", "\ufeffThe first sentence is here. The second one follows!".encode()),
])
async def test_the_worker_reads_what_this_process_would(tmp_path, name, kind, data):
    path = _file(tmp_path, name, data)
    here = extract.extract_file(path, kind)
    there = await extract_worker.read_file(path, kind)
    assert there.chunks == extract.split_chunks(here.chunks)
    assert (there.page_count, there.outline, there.opening) == (here.page_count, here.outline, here.opening)


async def test_converted_pages_lose_their_pictures_and_empty_pages():
    got = await extract_worker.read_pages([(1, "# One\n\n![Image](figures/1.png)"), (2, "  "), (5, "Words here.")])
    assert [(c.page, c.chunk_type, c.text) for c in got.chunks] == [(1, "page-md", "# One"), (5, "page-md", "Words here.")]
    assert [(o.text, o.page) for o in got.outline] == [("One", 1)]
    assert got.opening == "# One"


async def test_a_damaged_file_says_why(tmp_path):
    with pytest.raises(RuntimeError, match="(?i)pdf|load|format"):
        await extract_worker.read_file(_file(tmp_path, "a.pdf", b"%PDF-1.4 nonsense"), "pdf")


# ---------- the limits ----------

async def test_a_page_listed_too_often_is_refused(tmp_path, monkeypatch):
    monkeypatch.setenv("EXTRACT_MAX_PAGES", "200")
    path = _file(tmp_path, "a.pdf", repeated_page_pdf("Words on the page.", 3000))
    with pytest.raises(TooMuch, match="3,000 pages.*at most 200"):
        await extract_worker.read_file(path, "pdf")


@pytest.mark.parametrize("name,kind,data", [
    ("a.pdf", "pdf", repeated_page_pdf("Twenty characters...", 100)),
    ("a.txt", "text", b"Twenty characters... " * 100),
    ("a.md", "markdown", b"Twenty characters... " * 100),
])
async def test_too_much_text_is_refused_not_cut(tmp_path, monkeypatch, name, kind, data):
    monkeypatch.setenv("EXTRACT_MAX_CHARS", "1000")
    with pytest.raises(TooMuch, match="more than 1,000 characters"):
        await extract_worker.read_file(_file(tmp_path, name, data), kind)


async def test_a_file_that_needs_too_much_memory_is_refused(tmp_path, monkeypatch):
    monkeypatch.setenv("EXTRACT_MEMORY_MB", "150")
    with pytest.raises(TooMuch, match="memory"):
        await extract_worker.read_file(_file(tmp_path, "a.md", PARAGRAPHS), "markdown")


async def test_a_file_that_takes_too_long_is_refused(tmp_path, monkeypatch):
    monkeypatch.setenv("EXTRACT_TIMEOUT_S", "1")
    started = time.monotonic()
    with pytest.raises(TooMuch, match="longer than 1 second"):
        await extract_worker.read_file(_file(tmp_path, "a.md", PARAGRAPHS), "markdown")
    assert time.monotonic() - started < 5


async def test_stopping_the_job_stops_the_process(tmp_path, monkeypatch):
    """A restart must not wait for a slow document."""
    started = []
    real = extract_worker.subprocess.Popen
    monkeypatch.setattr(extract_worker.subprocess, "Popen", lambda *a, **kw: started.append(real(*a, **kw)) or started[0])
    job = asyncio.create_task(extract_worker.read_file(_file(tmp_path, "a.md", PARAGRAPHS), "markdown"))
    while not started:
        await asyncio.sleep(0.01)
    job.cancel()
    with pytest.raises(asyncio.CancelledError):
        await job
    assert await asyncio.to_thread(started[0].wait, 5) != 0


async def test_the_process_is_given_no_secrets(monkeypatch):
    monkeypatch.setenv("SESSION_SECRET", "x" * 40)
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@h/d")
    env = extract_worker.child_env()
    assert "PATH" in env
    assert not {k for k in env if "SECRET" in k or "KEY" in k or "URL" in k or "PASSWORD" in k}


# ---------- through the app ----------

@pytest.fixture
def as_user(db_conn, monkeypatch, tmp_path):
    return build_docs_app(db_conn, monkeypatch, storage_dir=tmp_path)[1]


async def test_an_oversized_document_fails_with_a_reason(db_conn, as_user, monkeypatch):
    monkeypatch.setenv("EXTRACT_MAX_PAGES", "200")
    data = repeated_page_pdf("Words on the page.", 3000)
    alice = await _member(db_conn, "u-alice")
    async with as_user(alice) as c:
        assert (await _upload(c, "a.pdf", data)).status_code == 202
        doc = (await c.get(f"/v1/docs/{hashlib.sha256(data).hexdigest()}")).json()
    assert doc["state"] == "failed"
    assert doc["error_message"] == ("Could not extract text: the document has 3,000 pages, and this server reads at "
                                    "most 200.")


async def test_docling_never_sees_a_document_past_the_limits(db_conn, as_user, monkeypatch):
    """Docling runs inside the server: Convert must not be the way round."""
    async def convert(*_a, **_kw):
        raise AssertionError("Docling was called")

    monkeypatch.setenv("EXTRACT_MAX_PAGES", "200")
    monkeypatch.setattr(docling_convert, "convert_pdf_to_markdown_pages", convert)
    data = repeated_page_pdf("Words on the page.", 3000)
    doc_id = hashlib.sha256(data).hexdigest()
    async with as_user(await _member(db_conn, "u-alice")) as c:
        await _upload(c, "a.pdf", data)
    await doc_convert_job.run_convert_job(doc_id, {})
    cur = await db_conn.execute("SELECT conversion_state, conversion_error FROM documents WHERE doc_id = %s", (doc_id,))
    state, error = await cur.fetchone()
    assert state == "conversion_failed"
    assert error == "Could not convert: the document has 3,000 pages, and this server reads at most 200."


async def test_docling_never_sees_a_document_the_limited_reader_gave_up_on(db_conn, as_user, monkeypatch):
    """One bad page ends the reading early, so nobody knows whether the rest is within the limits."""
    called = []

    async def convert(*_a, **_kw):
        called.append(1)
        raise RuntimeError("Docling was called")

    async def unreadable(*_a):
        raise RuntimeError("Failed to load page.")

    data = repeated_page_pdf("Words on the page.", 2)
    doc_id = hashlib.sha256(data).hexdigest()
    async with as_user(await _member(db_conn, "u-alice")) as c:
        await _upload(c, "a.pdf", data)
    monkeypatch.setattr(docling_convert, "convert_pdf_to_markdown_pages", convert)
    monkeypatch.setattr(extract_worker, "read_file", unreadable)
    await doc_convert_job.run_convert_job(doc_id, {})
    cur = await db_conn.execute("SELECT conversion_state, conversion_error FROM documents WHERE doc_id = %s", (doc_id,))
    assert await cur.fetchone() == ("conversion_failed", "Could not convert: Failed to load page.") and not called


async def test_a_scan_is_no_failure_to_the_limited_reader(tmp_path):
    """Convert goes on only after a clean reading, and a scan has no text at all: that must not count as an error."""
    got = await extract_worker.read_file(_file(tmp_path, "scan.pdf", repeated_page_pdf("", 3)), "pdf")
    assert (got.chunks, got.page_count) == ([], 3)


def test_removing_picture_references_stays_quick():
    """One pass over the text: with a slower pattern this takes minutes, and it held up the whole server."""
    started = time.perf_counter()
    docling_convert.strip_figure_refs("![" * 500_000)
    assert time.perf_counter() - started < 2
    assert docling_convert.strip_figure_refs("a\n\n![Image](figures/12.png)\n\nb") == "a\n\nb"
