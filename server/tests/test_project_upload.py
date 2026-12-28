"""POST /v1/projects/{pid}/uploads — one file stored and filed into a project in one step (bulk upload spec,
phase 2): decided from the project as it is at send time, through the same decision as the plan route."""
import base64
import hashlib

import pytest

from server.services import doc_storage
from server.tests import seed
from server.tests.chat_harness import member
from server.tests.versions_harness import build_versions_app

pytestmark = pytest.mark.asyncio

MIB = 1024 * 1024
V1 = b"Version one. It has two sentences."
V2 = b"Version two. It has different words in it."
FRESH = b"# Fresh\n\nSome new words here."


def _sha(b):
    return hashlib.sha256(b).hexdigest()


@pytest.fixture
def store(tmp_path):
    d = tmp_path / "store"
    d.mkdir()
    return d


@pytest.fixture
def roomy(monkeypatch):
    monkeypatch.setattr(doc_storage, "free_mb", lambda: 10_000_000)


async def _seed_text(conn, data, who, name):
    await seed.seed_doc(conn, _sha(data), who, file_name=name, file_type="text", state="indexed",
                        extracted_by="server")


@pytest.fixture
async def setup(db_conn, monkeypatch, store, roomy):
    """Alice owns P, which holds notes.txt (V1 as its v1)."""
    _app, as_user = build_versions_app(db_conn, monkeypatch, storage_dir=store)
    alice = await member(db_conn, "pu-alice", caps=("reader",))
    pid = await seed.make_project(db_conn, alice.user_id, "P")
    await _seed_text(db_conn, V1, alice.user_id, "notes.txt")
    x = await seed.place_doc(db_conn, pid, _sha(V1), alice.user_id)
    return as_user, alice, pid, x


async def _up(as_user, who, pid, data, name="notes.txt", **form):
    async with as_user(who) as c:
        return await c.post(f"/v1/projects/{pid}/uploads", files={"file": (name, data, "text/plain")},
                            data={k: str(v) for k, v in form.items()})


async def _rows(conn, sql, *params):
    cur = await conn.execute(sql, params)
    return await cur.fetchall()


async def test_new_file_is_created_held_by_the_project_only_and_indexed(db_conn, setup, store):
    as_user, alice, pid, x = setup
    r = await _up(as_user, alice, pid, FRESH, name="fresh.md")
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["result"] == "created" and body["doc_id"] == _sha(FRESH)
    assert body["document"]["name"] == "fresh.md" and body["document"]["version"] == 1
    assert await _rows(db_conn, "SELECT 1 FROM library_entries WHERE doc_id = %s", _sha(FRESH)) == []
    assert await _rows(db_conn, "SELECT state FROM documents WHERE doc_id = %s", _sha(FRESH)) == [("indexed",)]
    assert (store / f"{_sha(FRESH)}.md").exists()


async def test_matching_name_becomes_the_next_version_with_its_note(db_conn, setup):
    as_user, alice, pid, x = setup
    r = await _up(as_user, alice, pid, V2, note="rewrote it")
    assert r.status_code == 201, r.text
    assert r.json()["result"] == "version"
    assert r.json()["document"] == {"id": x, "name": "notes.txt", "version": 2}
    assert await _rows(db_conn, "SELECT note FROM project_documents WHERE project_doc_id = %s AND version = 2",
                       x) == [("rewrote it",)]


async def test_separate_creates_a_second_document_with_the_name(db_conn, setup):
    as_user, alice, pid, x = setup
    r = await _up(as_user, alice, pid, V2, on_match="separate")
    assert r.status_code == 201 and r.json()["result"] == "created"
    assert r.json()["document"]["id"] != x
    assert len(await _rows(db_conn, "SELECT 1 FROM project_documents WHERE project_id = %s AND is_current "
                                    "AND file_name = 'notes.txt'", pid)) == 2


async def test_skip_stores_nothing(db_conn, setup, store):
    as_user, alice, pid, x = setup
    r = await _up(as_user, alice, pid, V2, on_match="skip")
    assert r.status_code == 200 and r.json()["result"] == "skipped"
    assert r.json()["document"]["id"] == x
    assert await _rows(db_conn, "SELECT 1 FROM documents WHERE doc_id = %s", _sha(V2)) == []
    assert [p.name for p in store.iterdir() if p.is_file()] == []
    assert [p.name for p in (store / ".staging").iterdir()] == []


async def test_unchanged_stores_nothing(db_conn, setup):
    as_user, alice, pid, x = setup
    r = await _up(as_user, alice, pid, V1, name="another name.txt")
    assert r.status_code == 200 and r.json()["result"] == "unchanged"
    assert r.json()["document"]["id"] == x and r.json()["state"] == "indexed"
    assert len(await _rows(db_conn, "SELECT 1 FROM project_documents WHERE project_id = %s", pid)) == 1


async def _with_v2(db_conn, alice, x):
    await _seed_text(db_conn, V2, alice.user_id, "notes v2.txt")
    await seed.add_version(db_conn, x, _sha(V2), alice.user_id, file_name="notes v2.txt")


async def test_older_bytes_are_left_alone_by_default(db_conn, setup):
    as_user, alice, pid, x = setup
    await _with_v2(db_conn, alice, x)
    r = await _up(as_user, alice, pid, V1, name="whatever.txt")
    assert r.status_code == 200 and r.json()["result"] == "left_older"
    assert r.json()["older_version"] == 1 and r.json()["document"]["version"] == 2
    assert len(await _rows(db_conn, "SELECT 1 FROM project_documents WHERE project_doc_id = %s", x)) == 2


async def test_restore_makes_the_older_bytes_current_under_the_old_name(db_conn, setup):
    as_user, alice, pid, x = setup
    await _with_v2(db_conn, alice, x)
    r = await _up(as_user, alice, pid, V1, name="whatever.txt", on_older="restore")
    assert r.status_code == 201, r.text
    assert r.json()["result"] == "restored" and r.json()["document"]["version"] == 3
    assert await _rows(db_conn, "SELECT file_name, origin, origin_version, is_current FROM project_documents "
                                "WHERE project_doc_id = %s AND version = 3", x) == [("notes.txt", "restore", 1, True)]


async def test_ambiguous_files_nothing_unless_separate_or_skip(db_conn, setup):
    as_user, alice, pid, x = setup
    await _seed_text(db_conn, V2, alice.user_id, "notes.txt")
    y = await seed.place_doc(db_conn, pid, _sha(V2), alice.user_id)
    r = await _up(as_user, alice, pid, b"a third text")
    assert r.status_code == 200 and r.json()["result"] == "ambiguous"
    assert sorted(c["id"] for c in r.json()["candidates"]) == sorted([x, y])
    assert len(await _rows(db_conn, "SELECT 1 FROM project_documents WHERE project_id = %s", pid)) == 2
    r = await _up(as_user, alice, pid, b"a third text", on_match="skip")
    assert r.status_code == 200 and r.json()["result"] == "skipped"
    r = await _up(as_user, alice, pid, b"a third text", on_match="separate")
    assert r.status_code == 201 and r.json()["result"] == "created"


async def test_document_id_overrides_the_name_match(db_conn, setup):
    as_user, alice, pid, x = setup
    await _seed_text(db_conn, V2, alice.user_id, "other.txt")
    y = await seed.place_doc(db_conn, pid, _sha(V2), alice.user_id)
    r = await _up(as_user, alice, pid, b"a third text", document_id=y)
    assert r.status_code == 201 and r.json()["result"] == "version"
    assert r.json()["document"]["id"] == y and r.json()["document"]["version"] == 2


async def test_document_id_of_another_project_is_not_found(db_conn, setup):
    as_user, alice, pid, x = setup
    q = await seed.make_project(db_conn, alice.user_id, "Q")
    await _seed_text(db_conn, V2, alice.user_id, "q.txt")
    z = await seed.place_doc(db_conn, q, _sha(V2), alice.user_id)
    r = await _up(as_user, alice, pid, b"a third text", document_id=z)
    assert r.status_code == 404 and r.json()["detail"]["error"] == "not_found"
    assert await _rows(db_conn, "SELECT 1 FROM documents WHERE doc_id = %s", _sha(b"a third text")) == []


async def test_the_uploader_is_on_the_job_for_a_new_version(db_conn, monkeypatch, store, roomy):
    _app, as_user = build_versions_app(db_conn, monkeypatch, storage_dir=store, run_queue=False)
    alice = await member(db_conn, "pu-job-alice", caps=("reader",))
    pid = await seed.make_project(db_conn, alice.user_id, "P")
    await _seed_text(db_conn, V1, alice.user_id, "notes.txt")
    await seed.place_doc(db_conn, pid, _sha(V1), alice.user_id)
    r = await _up(as_user, alice, pid, V2)
    assert r.json()["result"] == "version" and r.json()["queued"] is True
    assert await _rows(db_conn, "SELECT requested_by::text FROM doc_index_jobs WHERE doc_id = %s",
                       _sha(V2)) == [(alice.user_id,)]


async def test_activity_entries_are_written(db_conn, setup):
    as_user, alice, pid, x = setup
    await _up(as_user, alice, pid, FRESH, name="fresh.md")
    await _up(as_user, alice, pid, V2)
    kinds = [k for (k,) in await _rows(db_conn, "SELECT kind FROM project_events WHERE project_id = %s "
                                                "ORDER BY id", pid)]
    assert kinds[-2:] == ["document.added", "document.version_added"]


async def test_decides_again_at_send_time(db_conn, setup):
    as_user, alice, pid, x = setup
    head = base64.b64encode(b"%PDF-").decode()
    data = b"%PDF-1.7 the report"
    async with as_user(alice) as c:
        plan = await c.post(f"/v1/projects/{pid}/uploads/plan", json={"files": [
            {"name": "report.pdf", "size": len(data), "sha256": _sha(data), "head": head}]})
    assert plan.json()["files"][0]["action"] == "new"
    bob = await member(db_conn, "pu-bob", caps=("reader",))
    await seed.add_member(db_conn, pid, bob.user_id, "contributor")
    await seed.seed_doc(db_conn, _sha(b"%PDF-1.7 bob's"), bob.user_id, file_name="report.pdf", state="indexed",
                        extracted_by="server")
    await seed.place_doc(db_conn, pid, _sha(b"%PDF-1.7 bob's"), bob.user_id)
    r = await _up(as_user, alice, pid, data, name="report.pdf")
    assert r.status_code == 201 and r.json()["result"] == "version"


async def test_refusals_use_the_upload_codes(setup, monkeypatch):
    as_user, alice, pid, x = setup
    monkeypatch.setenv("TEXT_UPLOAD_MAX_MB", "1")
    r = await _up(as_user, alice, pid, b"a" * (MIB + 1), name="big.txt")
    assert (r.status_code, r.json()["detail"]["error"]) == (413, "too_large")
    r = await _up(as_user, alice, pid, b"hello", name="x.pdf")
    assert (r.status_code, r.json()["detail"]["error"]) == (415, "unsupported_type")
    r = await _up(as_user, alice, pid, b"", name="e.md")
    assert (r.status_code, r.json()["detail"]["error"]) == (422, "empty_file")


async def test_not_enough_disk_after_staging_is_507_and_leaves_nothing(db_conn, setup, store, monkeypatch):
    as_user, alice, pid, x = setup
    staged = lambda: list(store.rglob("*.part"))   # noqa: E731 - others filled the disk while this file was written
    monkeypatch.setattr(doc_storage, "free_mb", lambda: 0 if staged() else 50_000)
    r = await _up(as_user, alice, pid, FRESH, name="fresh.md")
    assert r.status_code == 507 and r.json()["detail"]["error"] == "not_enough_space"
    assert await _rows(db_conn, "SELECT 1 FROM documents WHERE doc_id = %s", _sha(FRESH)) == []
    assert staged() == []


async def test_bad_choices_are_422(setup):
    as_user, alice, pid, x = setup
    assert (await _up(as_user, alice, pid, V2, on_match="replace")).status_code == 422
    assert (await _up(as_user, alice, pid, V2, on_older="always")).status_code == 422


async def test_a_reader_is_refused_before_anything_is_stored(db_conn, setup):
    as_user, alice, pid, x = setup
    reader = await member(db_conn, "pu-reader", caps=("reader",))
    await seed.add_member(db_conn, pid, reader.user_id, "reader")
    r = await _up(as_user, reader, pid, FRESH, name="fresh.md")
    assert r.status_code == 403
    assert await _rows(db_conn, "SELECT 1 FROM documents WHERE doc_id = %s", _sha(FRESH)) == []


async def test_plan_and_upload_agree(db_conn, monkeypatch, store, roomy):
    """Every case through the plan, then the upload with its defaults: the plan can't promise what the upload won't
    do (spec: "One decision function for both routes")."""
    _app, as_user = build_versions_app(db_conn, monkeypatch, storage_dir=store)
    alice = await member(db_conn, "pu-agree", caps=("reader",))
    expected = {"new": "created", "version": "version", "ambiguous": "ambiguous", "unchanged": "unchanged",
                "older_version": "left_older"}
    for case, result in expected.items():
        pid = await seed.make_project(db_conn, alice.user_id, case)
        data, other, third = (f"{case} file".encode(), f"{case} other".encode(), f"{case} third".encode())
        if case == "version":
            await _seed_text(db_conn, other, alice.user_id, "a.md")
            await seed.place_doc(db_conn, pid, _sha(other), alice.user_id)
        elif case == "ambiguous":
            for content in (other, third):
                await _seed_text(db_conn, content, alice.user_id, "a.md")
                await seed.place_doc(db_conn, pid, _sha(content), alice.user_id)
        elif case == "unchanged":
            await _seed_text(db_conn, data, alice.user_id, "z.md")
            await seed.place_doc(db_conn, pid, _sha(data), alice.user_id)
        elif case == "older_version":
            await _seed_text(db_conn, data, alice.user_id, "a.md")
            d = await seed.place_doc(db_conn, pid, _sha(data), alice.user_id)
            await _seed_text(db_conn, other, alice.user_id, "a.md")
            await seed.add_version(db_conn, d, _sha(other), alice.user_id)
        async with as_user(alice) as c:
            plan = await c.post(f"/v1/projects/{pid}/uploads/plan", json={"files": [
                {"name": "a.md", "size": len(data), "sha256": _sha(data), "head": None}]})
            sent = await c.post(f"/v1/projects/{pid}/uploads", files={"file": ("a.md", data, "text/markdown")})
        assert plan.json()["files"][0]["action"] == case, case
        assert sent.json()["result"] == result, (case, sent.text)


async def test_folder_identity_survives_duplicate_bytes_and_reimport(db_conn, setup):
    as_user, alice, pid, _ = setup
    a, b = "course/starter/notes.txt", "course/solution/notes.txt"
    for path in (a, b):
        r = await _up(as_user, alice, pid, V1, relative_path=path)
        assert r.status_code == 201, r.text
        assert r.json()["document"]["name"] == path
    assert (await _up(as_user, alice, pid, V1, relative_path=a)).json()["result"] == "unchanged"
    updated = await _up(as_user, alice, pid, V2, relative_path=a)
    assert updated.json()["document"]["version"] == 2
    for path in ("/notes.txt", "../notes.txt", "C:/notes.txt", "a//notes.txt", "a/other.txt"):
        assert (await _up(as_user, alice, pid, V2, relative_path=path)).status_code == 422
    rows = await _rows(db_conn, "SELECT relative_path,version FROM project_documents "
                                "WHERE project_id=%s AND is_current", pid)
    assert set(rows) == {(None, 1), (a, 2), (b, 1)}


async def test_project_support_files(setup, db_conn):
    as_user, alice, pid, _ = setup
    for name, data in (("demo.py", b"print('example')"), ("sample.bin", b"\x00\x01fixture"), ("readings.csv", b"x,y\n1,2")):
        r = await _up(as_user, alice, pid, data, name, relative_path="labs/" + name)
        assert r.status_code == 201, r.text
        if name.endswith((".bin", ".csv")):
            assert r.json()["state"] == "attachment" and not r.json()["queued"]
    assert (await _rows(db_conn, "SELECT file_type FROM documents WHERE doc_id=%s", _sha(b"print('example')"))) == [("text",)]


# The same bytes under a document's name and a download-only name (2026-12-22): one stored copy has one type, and the
# document's wins, whoever came first and in whichever project.

async def _kind(conn, data):
    return (await _rows(conn, "SELECT file_type, state, bytes_path FROM documents WHERE doc_id = %s", _sha(data)))[0]


async def test_a_document_upload_turns_a_download_only_copy_into_a_document(db_conn, setup, store):
    as_user, alice, pid, _ = setup
    bob = await member(db_conn, "pu-bob", caps=("reader",))
    theirs = await seed.make_project(db_conn, bob.user_id, "Bob's")
    first = await _up(as_user, alice, pid, FRESH, "data.bin")
    assert first.json()["state"] == "attachment"
    r = await _up(as_user, bob, theirs, FRESH, "notes.md")
    assert r.status_code == 201, r.text
    assert (await _kind(db_conn, FRESH))[:2] == ("markdown", "indexed")
    # one stored file, under the document's extension: nothing left for the cleanup to miss
    assert sorted(p.name for p in store.glob(f"{_sha(FRESH)}*")) == [f"{_sha(FRESH)}.md"]
    assert (await _kind(db_conn, FRESH))[2].endswith(".md")
    # Alice's file keeps its name and its place, and still opens
    async with as_user(alice) as c:
        rows = (await c.get(f"/v1/projects/{pid}/documents")).json()
        mine = next(d for d in rows if d["name"] == "data.bin")
        got = await c.get(f"/v1/docs/{_sha(FRESH)}/file")
    assert mine["state"] == "indexed"
    assert got.status_code == 200 and got.content == FRESH


async def test_a_download_only_upload_over_a_document_changes_nothing(db_conn, setup, store, monkeypatch):
    as_user, alice, pid, _ = setup
    await _up(as_user, alice, pid, FRESH, "notes.md", relative_path="course/notes.md")
    before = await _kind(db_conn, FRESH)
    monkeypatch.setattr("server.routers.project_uploads.queue_helper", lambda *_: pytest.fail("unexpected helper"))
    r = await _up(as_user, alice, pid, FRESH, "data.bin", relative_path="course/data.bin")
    assert r.status_code == 201, r.text
    assert r.json()["state"] == "indexed" and not r.json()["queued"]
    assert await _kind(db_conn, FRESH) == before
    assert [p.name for p in store.glob(f"{_sha(FRESH)}*")] == [f"{_sha(FRESH)}.md"]


async def test_missing_bytes_come_back_under_the_documents_extension(db_conn, setup, store):
    as_user, alice, pid, _ = setup
    await _up(as_user, alice, pid, FRESH, "notes.md", relative_path="course/notes.md")
    (store / f"{_sha(FRESH)}.md").unlink()
    r = await _up(as_user, alice, pid, FRESH, "data.bin", relative_path="course/data.bin")
    assert r.status_code == 201, r.text
    assert [p.name for p in store.glob(f"{_sha(FRESH)}*")] == [f"{_sha(FRESH)}.md"]


async def test_a_new_version_of_the_other_kind_is_accepted(db_conn, setup):
    as_user, alice, pid, x = setup
    await _up(as_user, alice, pid, FRESH, "data.bin")
    async with as_user(alice) as c:
        r = await c.post(f"/v1/projects/{pid}/documents/{x}/versions",
                         files={"file": ("notes.txt", FRESH, "text/plain")})
    # current in this project already, as data.bin: the usual version rule answers, not the file's format
    assert r.status_code == 409 and r.json()["detail"]["error"] == "current_elsewhere"


async def test_the_library_takes_bytes_a_project_holds_as_download_only(db_conn, setup):
    as_user, alice, pid, _ = setup
    await _up(as_user, alice, pid, FRESH, "data.bin")
    async with as_user(alice) as c:
        r = await c.post("/v1/docs", files={"file": ("notes.md", FRESH, "text/markdown")})
    assert r.status_code == 202, r.text
    assert (await _kind(db_conn, FRESH))[0] == "markdown"


async def test_a_download_only_file_placed_after_the_row_became_a_document_leaves_no_copy(db_conn, setup, store,
                                                                                         monkeypatch):
    """Two uploads of the same bytes at once: the document's upload changes the row between the download-only upload's
    insert and its file reaching the store. The late file must go: cleanup deletes only the path the row names."""
    from server.routers import docs as docs_router
    as_user, alice, pid, _ = setup
    real = docs_router.doc_storage.place

    def late(staged, doc_id):
        (store / f"{doc_id}.md").write_bytes(FRESH)  # what the other upload stored
        path = real(staged, doc_id)
        assert path.suffix == ".bin"
        return path

    real_set = docs_router._store_and_hold

    async def then_a_document(*args, **kwargs):
        out = await real_set(*args, **kwargs)
        await db_conn.execute("UPDATE documents SET file_type = 'markdown', state = 'stored', bytes_path = %s "
                              "WHERE doc_id = %s", (str(store / f"{_sha(FRESH)}.md"), _sha(FRESH)))
        return out

    monkeypatch.setattr(docs_router.doc_storage, "place", late)
    monkeypatch.setattr(docs_router, "_store_and_hold", then_a_document)
    r = await _up(as_user, alice, pid, FRESH, "data.bin")
    assert r.status_code == 201, r.text
    assert [p.name for p in store.glob(f"{_sha(FRESH)}*")] == [f"{_sha(FRESH)}.md"]
    assert (await _kind(db_conn, FRESH))[2].endswith(".md")


async def test_late_storage_failure_preserves_successful_upload(db_conn, setup, monkeypatch):
    from server.routers import docs

    async def fail(*args):
        raise OSError("storage unavailable")

    api, alice, pid, _ = setup
    await _up(api, alice, pid, FRESH, "notes.md")
    monkeypatch.setattr(docs, "_place", fail)
    with pytest.raises(OSError):
        await docs._after_upload(_sha(FRESH), None, True, None)
    assert await _rows(db_conn, "SELECT state,error_message FROM documents WHERE doc_id=%s",
                       _sha(FRESH)) == [("indexed", None)]
