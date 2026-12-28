"""How much of a request the server reads, and for whom.

FastAPI parses a typed body or an upload BEFORE it runs the route's dependencies, sign-in included. So a route that
takes files must not declare them in its signature (it signs the caller in, then reads), and every other body needs
a limit that holds for people who aren't signed in.

These tests speak ASGI themselves, because what matters is how many bytes the app asked for, not only its answer."""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path
from unittest import mock

import pytest
from fastapi import FastAPI, HTTPException

from server.auth import deps
from server.auth.users import resolve_or_provision_user, set_status
from server.http_errors import install_handlers
from server.routers import docs, project_documents, project_uploads
from server.services import doc_storage
from server.tests import seed
from server.tests.docs_harness import _PoolShim

ROOT = Path(__file__).resolve().parents[2]
BOUNDARY = b"testboundary"
FORM = b"multipart/form-data; boundary=" + BOUNDARY
MIB = 1024 * 1024


def part(name: str, data: bytes, filename: str | None = None) -> bytes:
    where = f'; filename="{filename}"' if filename else ""
    return (b"--" + BOUNDARY + f'\r\nContent-Disposition: form-data; name="{name}"{where}\r\n\r\n'.encode()
            + data + b"\r\n")


END = b"--" + BOUNDARY + b"--\r\n"


async def call(app, method: str, path: str, chunks, *, content_type: bytes = FORM):
    """(status, JSON body, bytes the app asked for). No Content-Length is sent: a client may leave it out."""
    chunks = iter(chunks)
    taken, sent = 0, []

    async def receive():
        nonlocal taken
        chunk = next(chunks, None)
        if chunk is None:
            return {"type": "http.request", "body": b"", "more_body": False}
        taken += len(chunk)
        return {"type": "http.request", "body": chunk, "more_body": True}

    async def send(message):
        sent.append(message)

    await app({"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method, "scheme": "http",
               "path": path, "raw_path": path.encode(), "query_string": b"", "root_path": "",
               "headers": [(b"host", b"t"), (b"content-type", content_type)],
               "client": ("127.0.0.1", 1), "server": ("t", 80)}, receive, send)
    body = b"".join(m.get("body", b"") for m in sent)
    return sent[0]["status"], json.loads(body), taken


@pytest.fixture
def app(db_conn, monkeypatch, tmp_path):
    """The three routers that take files, with the real sign-in reading the test's connection."""
    monkeypatch.setenv("AUTH_ENABLED", "true")
    monkeypatch.setenv("DOC_STORAGE_DIR", str(tmp_path))
    shim = _PoolShim(db_conn)
    monkeypatch.setattr(docs, "get_pool", lambda: shim)
    monkeypatch.setattr(docs, "is_ready", lambda: True)

    async def conn():
        yield db_conn

    app = FastAPI()
    install_handlers(app)
    app.dependency_overrides[deps.get_conn] = conn
    for r in (docs.router, project_uploads.router, project_documents.router):
        app.include_router(r)
    return app


async def _person(conn, name: str) -> deps.Principal:
    u = await resolve_or_provision_user(conn, iss="i", sub=name, email=f"{name}@example.com")
    await set_status(conn, u["id"], "active")
    return deps.Principal(user_id=u["id"], email=u["email"], role="member", capabilities=frozenset({"reader"}))


PROJECT = "11111111-1111-1111-1111-111111111111"
UPLOADS = {
    "library": "/v1/docs",
    "project": f"/v1/projects/{PROJECT}/uploads",
    "version": f"/v1/projects/{PROJECT}/documents/{PROJECT}/versions",
}


@pytest.mark.parametrize("path", UPLOADS.values(), ids=UPLOADS)
async def test_an_upload_from_a_stranger_is_refused_unread(app, path):
    status, _, taken = await call(app, "POST", path, [part("file", b"x" * 1000, "a.txt"), END])
    assert (status, taken) == (401, 0)


async def test_an_upload_plan_from_a_stranger_is_refused_unread(app):
    status, _, taken = await call(app, "POST", UPLOADS["project"] + "/plan", [b'{"files": []}'],
                                  content_type=b"application/json")
    assert (status, taken) == (401, 0)


@pytest.mark.parametrize("path", [UPLOADS["project"], UPLOADS["project"] + "/plan", UPLOADS["version"]])
async def test_a_project_upload_from_an_outsider_is_refused_unread(app, db_conn, path):
    """Signed in, but not a member: their bytes aren't worth reading either."""
    outsider = await _person(db_conn, "outsider")
    app.dependency_overrides[deps.get_current_user] = lambda: outsider
    status, _, taken = await call(app, "POST", path, [part("file", b"x" * 1000, "a.txt"), END])
    assert (status, taken) == (404, 0)


@pytest.mark.parametrize("which", UPLOADS)
async def test_an_upload_stops_being_read_at_the_cap(app, db_conn, monkeypatch, which):
    monkeypatch.setenv("PDF_UPLOAD_MAX_MB", "2")
    monkeypatch.setenv("TEXT_UPLOAD_MAX_MB", "1")
    alice = await _person(db_conn, "alice")
    app.dependency_overrides[deps.get_current_user] = lambda: alice
    pid = await seed.make_project(db_conn, alice.user_id, "P")
    path = UPLOADS[which].replace(PROJECT, str(pid), 1)
    head = part("file", b"%PDF-", "big.pdf")[:-2]
    status, body, taken = await call(app, "POST", path, [head] + [b"x" * (MIB // 4)] * 400)   # 100 MB offered
    assert status == 413
    assert body["detail"]["error"] == "too_large" and body["detail"]["limit_mb"] == 2
    assert taken < 4 * MIB
    assert not list(doc_storage.storage_dir().rglob("*.part"))


@pytest.mark.parametrize("which", UPLOADS)
@pytest.mark.parametrize("free, most", [([100], 1), ([5000, 5000, 100], 20)], ids=["already short", "runs short"])
async def test_an_upload_stops_being_read_when_the_disk_runs_short(app, db_conn, monkeypatch, which, free, most):
    """An upload waits in the temporary folder until all of it has arrived. Many large ones at once must not fill the
    disk there: each looks again as it goes."""
    monkeypatch.setenv("PDF_UPLOAD_MAX_MB", "100")
    monkeypatch.setenv("UPLOAD_MIN_FREE_MB", "1000")
    monkeypatch.setattr(doc_storage, "free_mb", lambda: free.pop(0) if len(free) > 1 else free[0])
    free = list(free)
    alice = await _person(db_conn, "alice")
    app.dependency_overrides[deps.get_current_user] = lambda: alice
    pid = await seed.make_project(db_conn, alice.user_id, "P")
    head = part("file", b"%PDF-", "big.pdf")[:-2]
    status, body, taken = await call(app, "POST", UPLOADS[which].replace(PROJECT, str(pid), 1),
                                     [head] + [b"x" * (MIB // 4)] * 200)   # 50 MB offered
    assert status == 507 and body["detail"]["error"] == "not_enough_space"
    assert taken < most * MIB


@pytest.mark.parametrize("free_mb, total_mb, fits", [(990, 100_000, False), (1100, 100_000, True), (990, 2000, True),
                                                     (490, 2000, False)])
def test_the_temporary_folder_keeps_room_too(monkeypatch, tmp_path, free_mb, total_mb, fits):
    """In the container it shares a disk with Postgres. A small one of its own (a tmpfs) keeps a quarter free."""
    monkeypatch.setenv("DOC_STORAGE_DIR", str(tmp_path))
    monkeypatch.setenv("UPLOAD_MIN_FREE_MB", "1000")
    monkeypatch.setattr(doc_storage, "free_mb", lambda: 50_000)
    monkeypatch.setattr(doc_storage.shutil, "disk_usage", lambda _p: mock.Mock(total=total_mb * MIB, free=free_mb * MIB))
    if fits:
        return doc_storage.require_spool_room(5 * MIB)
    with pytest.raises(HTTPException) as refused:
        doc_storage.require_spool_room(5 * MIB)
    assert refused.value.status_code == 507


async def test_an_upload_without_a_file_names_the_field(app, db_conn):
    alice = await _person(db_conn, "alice")
    app.dependency_overrides[deps.get_current_user] = lambda: alice
    status, body, _ = await call(app, "POST", "/v1/docs", [part("file_name", b"a.txt"), END])
    assert status == 422
    assert body["detail"][0]["loc"] == ["body", "file"]


@pytest.mark.parametrize("content_type", [b"application/json", b"multipart/form-data"])
async def test_an_upload_that_is_not_a_form_is_a_4xx(app, db_conn, content_type):
    alice = await _person(db_conn, "alice")
    app.dependency_overrides[deps.get_current_user] = lambda: alice
    status, _, _ = await call(app, "POST", "/v1/docs", [b"{}"], content_type=content_type)
    assert status in (400, 422)


# ---------- the whole app ----------

_APP = r'''
import asyncio, json, os, sys
from unittest import mock
os.environ["AUTH_ENABLED"] = "true"
os.environ["FRONTEND_ORIGIN"] = "http://localhost:5173"
model = mock.MagicMock(); model.engines = [object()]; model.kokoro = object()   # the 325 MB voice model isn't needed
sys.modules["server.model"] = model
from fastapi import HTTPException
from fastapi.routing import APIRoute
from server.app import app
from server.auth import deps
from server import schemas
from server.http_body import COUNTS_ITS_OWN
from server.tests.test_body_limits import call

async def nobody():
    raise HTTPException(401, "Authentication required")
app.dependency_overrides[deps.get_current_user] = nobody

def routes(items):
    for r in items:
        if isinstance(r, APIRoute):
            yield r
        inner = getattr(r, "original_router", None)
        if inner is not None:
            yield from routes(inner.routes)

async def main():
    out = {}
    big = [b'{"text": "'] + [b"x" * 65536] * 160                                   # 10 MB offered
    for path in ("/v1/synthesize", "/v1/batch_synthesize", "/v1/auth/tokens"):
        status, _, taken = await call(app, "POST", path, big, content_type=b"application/json")
        out[path] = [status, taken]
    # The longest batch the schema allows, every character written as a 6-byte JSON escape.
    n = schemas.MAX_BATCH_CHARS // 1000
    legal = json.dumps({"sentences": ["\u0dc3" * 1000] * n}).encode()
    out["legal_batch"] = [(await call(app, "POST", "/v1/batch_synthesize", [legal],
                                      content_type=b"application/json"))[0], len(legal)]
    found = list(routes(app.routes))
    out["routes"], out["paths"] = len(found), sorted({r.path for r in found})
    out["raised"] = sorted(r.path for r in found if (r.max_body_size or 0) > 4 * 1024 * 1024)
    out["own"] = sorted(r.path for r in found if r.max_body_size == COUNTS_ITS_OWN)
    out["own_but_typed"] = sorted(r.path for r in found if r.max_body_size == COUNTS_ITS_OWN and r.body_field)
    print(json.dumps(out))
asyncio.run(main())
'''


@pytest.fixture(scope="module")
def whole_app():
    done = subprocess.run([sys.executable, "-c", _APP], cwd=ROOT, capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr[-2000:]
    return json.loads(done.stdout.splitlines()[-1])


@pytest.mark.parametrize("path", ["/v1/synthesize", "/v1/batch_synthesize", "/v1/auth/tokens"])
def test_a_json_body_from_a_stranger_is_cut_off(whole_app, path):
    status, taken = whole_app[path]
    assert status == 413
    assert taken < 4 * MIB


def test_the_longest_batch_the_schema_allows_still_fits(whole_app):
    status, size = whole_app["legal_batch"]
    assert size > MIB            # past the default limit, so the route's own is what lets it through
    assert status == 401         # read, then refused for having no one behind it


def test_only_routes_that_sign_in_first_may_read_more(whole_app):
    """A new route with a typed body can't lift the limit: FastAPI would read all of it for anyone."""
    assert whole_app["routes"] > 100
    assert whole_app["raised"] == whole_app["own"]
    assert whole_app["own_but_typed"] == []
    assert set(whole_app["own"]) >= {"/v1/docs", "/v1/chat/sessions/{session_id}/turns", "/v1/speech/transcriptions"}


def test_the_sample_proxy_lets_large_bodies_through_to_exactly_those_routes(whole_app):
    """docs/sample_configs: 2 MB everywhere, more only where the app reads more. The avatar's 256 KB fits the 2."""
    sample = (ROOT / "docs" / "sample_configs" / "chat.example.com.sample").read_text()
    upload_paths = re.compile(re.search(r"^ +location ~ (\^/v1/\S+) \{", sample, re.M)[1])
    may = {path for path in whole_app["paths"] if upload_paths.search(re.sub(r"\{\w+\}", "x1", path))}
    assert may == set(whole_app["own"]) - {"/v1/auth/me/avatar"}
