"""/v1/projects/{pid}/documents (V1 spec §5.1): shapes, refusals and the
admin-only-through-a-role rule. The rules themselves are tested in
test_doc_versions_write.py; this file tests the HTTP layer."""
import uuid

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport
from psycopg import errors as pg_errors

from server.auth import deps
from server.http_errors import install_handlers
from server.routers import project_documents as pd_router
from server.routers import project_history
from server.routers import projects as projects_router
from server.services import doc_versions
from server.tests import seed
from server.tests.chat_harness import member

pytestmark = pytest.mark.asyncio

C1, C2, C3 = "1" * 64, "2" * 64, "3" * 64


def _client(db_conn, principal):
    app = FastAPI()
    install_handlers(app)  # as server/app.py does

    async def _conn():
        yield db_conn
    app.dependency_overrides[deps.get_conn] = _conn
    app.dependency_overrides[deps.get_current_user] = lambda: principal
    app.include_router(projects_router.router)
    app.include_router(pd_router.router)
    app.include_router(project_history.router)
    return httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://t")


@pytest.fixture
async def proj(db_conn):
    alice = await member(db_conn, "rt-alice", caps=("reader",))
    pid = await seed.make_project(db_conn, alice.user_id, "P")
    for doc, name in ((C1, "report.pdf"), (C2, "report-2.pdf"), (C3, "other.pdf")):
        await seed.seed_doc(db_conn, doc, alice.user_id, file_name=name, state="indexed")
    x = await seed.place_doc(db_conn, pid, C1, alice.user_id)
    return alice, pid, x


async def test_list_history_add_restore_delete_merge_remove(db_conn, proj):
    alice, pid, x = proj
    base = f"/v1/projects/{pid}/documents"
    async with _client(db_conn, alice) as c:
        [row] = (await c.get(base)).json()
        assert (row["id"], row["name"], row["version"], row["versions_count"]) == (x, "report.pdf", 1, 1)
        r = await c.post(f"{base}/{x}/versions/from-library", json={"doc_id": C2, "note": "v2"})
        assert r.status_code == 201
        assert r.json() == {"version": 2, "doc_id": C2, "restored_from": None, "state": "indexed"}
        assert [v["version"] for v in (await c.get(f"{base}/{x}/versions")).json()] == [2, 1]
        r = await c.post(f"{base}/{x}/versions/1/restore")
        assert r.status_code == 201 and r.json()["restored_from"] == 1
        assert (await c.delete(f"{base}/{x}/versions/2")).status_code == 204
        y = await seed.place_doc(db_conn, pid, C3, alice.user_id)
        r = await c.post(f"{base}/{x}/merge", json={"from": y})
        assert r.status_code == 200 and r.json()["name"] == "other.pdf"
        assert (await c.delete(f"{base}/{x}")).status_code == 204
        assert (await c.get(base)).json() == []


async def test_a_deadlock_is_a_503_busy_not_a_500(db_conn, proj, monkeypatch):
    """Spec §4.4's safety net: if Postgres still breaks a lock cycle by
    aborting this request, the caller gets the busy refusal and can retry."""
    alice, pid, x = proj

    async def deadlocked(*_a, **_k):
        raise pg_errors.DeadlockDetected("deadlock detected")
    monkeypatch.setattr(doc_versions, "add_version", deadlocked)
    async with _client(db_conn, alice) as c:
        r = await c.post(f"/v1/projects/{pid}/documents/{x}/versions/from-library",
                         json={"doc_id": C2})
    assert r.status_code == 503
    assert r.json() == {"detail": {"error": "busy", "message": "Please try again."}}


async def test_refusal_shapes(db_conn, proj):
    alice, pid, x = proj
    base = f"/v1/projects/{pid}/documents"
    async with _client(db_conn, alice) as c:
        r = await c.post(f"{base}/{x}/versions/from-library", json={"doc_id": C1})
        assert r.status_code == 409
        assert r.json()["detail"]["error"] == "already_current"
        assert r.json()["detail"]["document"] == {"id": x, "name": "report.pdf", "version": 1}
        assert (await c.delete(f"{base}/{x}/versions/1")).json()["detail"]["error"] == "is_current"
        assert (await c.get(f"{base}/{uuid.uuid4()}/versions")).status_code == 404
        assert (await c.get(f"{base}/not-a-uuid/versions")).status_code == 422
        r = await c.post(f"{base}/{x}/versions/from-library", json={"doc_id": "NOT-HEX"})
        assert r.status_code == 422
        r = await c.post(f"{base}/{x}/merge", json={"from": x})
        assert r.json()["detail"]["error"] == "merge_self"


async def test_from_library_needs_my_verified_upload(db_conn, proj):
    alice, pid, x = proj
    bob = await member(db_conn, "rt-bob", caps=("reader",))
    await seed.add_member(db_conn, pid, bob.user_id, "contributor")
    async with _client(db_conn, bob) as c:
        r = await c.post(f"/v1/projects/{pid}/documents/{x}/versions/from-library",
                         json={"doc_id": C2})
    assert r.status_code == 404  # bob holds no upload entry for C2


async def test_note_length_is_the_services_rule_not_pydantics(db_conn, proj):
    """P14: a 501-character note is refused by clean_note (422 note_too_long),
    the same code the multipart route gives — not by a pydantic max_length."""
    alice, pid, x = proj
    async with _client(db_conn, alice) as c:
        r = await c.post(f"/v1/projects/{pid}/documents/{x}/versions/from-library",
                         json={"doc_id": C2, "note": "n" * 501})
    assert r.status_code == 422
    assert r.json()["detail"]["error"] == "note_too_long"


async def test_project_history_controls(db_conn, proj):
    alice, pid, x = proj
    bob = await member(db_conn, "review-bob", caps=("reader",))
    base = f"/v1/projects/{pid}/history"
    add = f"/v1/projects/{pid}/documents/{x}/versions/from-library"
    async with _client(db_conn, alice) as a, _client(db_conn, bob) as b:
        assert (await b.get(base)).status_code in (403, 404)
        await seed.add_member(db_conn, pid, bob.user_id)
        await db_conn.execute("INSERT INTO library_entries(user_id,doc_id,added_via,verified) VALUES (%s,%s,'upload',true)", (bob.user_id, C2))
        name = {"name": "renamed.pdf", "version": 1}
        assert (await b.patch(f"{base}/{x}/name", json=name)).status_code == 403
        assert (await a.patch(f"{base}/{x}/name", json=name)).status_code == 204
        sid = (await a.post(base+"/snapshots", json={"name": "first"})).json()["id"]
        policy = {"review_required": True, "max_versions": 1, "max_bytes": None}
        assert (await a.put(base+"/policy", json=policy)).status_code == 204
        assert (await b.post(add, json={"doc_id": C2})).status_code == 409
        rid = (await b.post(f"{base}/{x}/reviews", json={"doc_id": C2})).json()["id"]
        assert (await b.get(base)).json()["reviews"][0]["mine"]
        review = base+"/reviews/"+rid
        assert (await b.post(review, json={"approve": True})).status_code == 403
        assert "version_limit" in (await a.post(review, json={"approve": True})).text
        await a.put(base+"/policy", json=dict(policy, max_versions=None, max_bytes=1))
        assert "storage_limit" in (await a.post(review, json={"approve": True})).text
        await a.put(base+"/policy", json=dict(policy, max_versions=None))
        for doc, text in [(C1, "old"), (C2, "new")]:
            await db_conn.execute("INSERT INTO doc_chunks(doc_id,ord,page,chunk_type,text,text_hash,embedding_model) "
                                  "VALUES (%s,0,1,'page',%s,%s,'m')", (doc, text, doc))
        diff = (await a.get(review+"/changes")).json()
        assert "+new" in diff["lines"]
        assert (await a.post(review, json={"approve": True})).status_code == 204
        assert (await b.get(f"{base}/{x}/compare?before=1&after=2")).json() == diff
        assert (await a.patch(f"{base}/{x}/name", json=name)).status_code == 409
        assert (await b.get(base+"/snapshots/"+sid)).json()[0]["name"] == "renamed.pdf"
        assert (await a.delete(base+"/snapshots/"+sid)).status_code == 204


async def test_proposal_requires_another_reviewer_and_matching_base(db_conn, proj):
    alice, pid, x = proj
    bob = await member(db_conn, "review-maintainer", caps=("reader",))
    await seed.add_member(db_conn, pid, bob.user_id, role="maintainer")
    base = f"/v1/projects/{pid}/history"
    async with _client(db_conn, alice) as a, _client(db_conn, bob) as b:
        rid = (await a.post(f"{base}/{x}/reviews", json={"doc_id": C2})).json()["id"]
        review = base+"/reviews/"+rid
        assert "self_review" in (await a.post(review, json={"approve": True})).text
        assert (await a.post(f"/v1/projects/{pid}/documents/{x}/versions/from-library",
                             json={"doc_id": C3})).status_code == 201
        assert (await b.get(base)).json()["reviews"][0]["stale"]
        assert (await b.get(review+"/changes")).status_code == 409
        assert "stale_version" in (await b.post(review, json={"approve": True})).text
        assert (await a.post(review, json={"approve": False})).status_code == 204
        assert (await b.get(base)).json()["reviews"] == []


async def test_snapshot_recovery_and_opt_in_retention(db_conn, proj):
    alice, pid, x = proj
    bob = await member(db_conn, "retain-bob", caps=("reader",))
    await seed.add_member(db_conn, pid, bob.user_id)
    base = f"/v1/projects/{pid}/history"
    docs = f"/v1/projects/{pid}/documents"
    add = f"{docs}/{x}/versions/from-library"
    async with _client(db_conn, alice) as a, _client(db_conn, bob) as b:
        rule = dict(max_versions=1, max_bytes=None, review_required=False, prune_versions=True)
        assert (await a.put(base+"/policy", json=rule)).status_code == 422
        rule["max_versions"] = 2
        assert (await b.put(base+"/policy", json=rule)).status_code == 403
        assert (await a.put(base+"/policy", json=rule)).status_code == 204
        assert (await a.get(base)).json()["prune_versions"]
        sid = (await a.post(base+"/snapshots", json={"name": "stable"})).json()["id"]
        restore = f"{base}/snapshots/{sid}/restore"
        assert (await a.post(add, json={"doc_id": C2})).status_code == 201
        assert (await b.post(restore)).status_code == 403
        assert (await a.post(add, json={"doc_id": C3})).status_code == 409
        rule["max_versions"] = 3
        await a.put(base+"/policy", json=rule)
        assert (await a.post(add, json={"doc_id": C3})).status_code == 201
        assert (await a.post(restore)).json() == {"changed": 1}
        assert (await a.post(restore)).json() == {"changed": 0}
        versions = (await a.get(f"{docs}/{x}/versions")).json()
        assert [v["version"] for v in versions] == [4, 3, 1]
        assert versions[0]["doc_id"] == C1
        assert versions[0]["file_name"] == "report.pdf"


async def test_snapshot_missing_file_rolls_back_earlier_restores(db_conn, proj):
    alice, pid, x = proj
    y = await seed.place_doc(db_conn, pid, C3, alice.user_id, file_name="zzz.pdf")
    base = f"/v1/projects/{pid}/history"
    docs = f"/v1/projects/{pid}/documents"
    async with _client(db_conn, alice) as a:
        sid = (await a.post(base+"/snapshots", json={"name": "two"})).json()["id"]
        assert (await a.post(f"{docs}/{x}/versions/from-library", json={"doc_id": C2})).status_code == 201
        assert (await a.delete(f"{docs}/{y}")).status_code == 204
        assert (await a.post(f"{base}/snapshots/{sid}/restore")).status_code == 409
        assert (await a.get(docs)).json()[0]["doc_id"] == C2
        assert len((await a.get(f"{docs}/{x}/versions")).json()) == 2


async def test_move_preserves_versions_and_searches_only_current_text(db_conn, proj):
    alice, pid, x = proj
    base = f"/v1/projects/{pid}"
    path = "course/labs/report.pdf"
    async with _client(db_conn, alice) as c:
        move = f"{base}/history/{x}/name"
        data = {"version": 1, "previous_name": "report.pdf", "name": path}
        assert (await c.patch(move, json=data)).status_code == 204
        assert (await c.patch(move, json=data)).status_code == 409
        assert (await c.get(base + "/documents")).json()[0]["name"] == path
        await db_conn.execute("INSERT INTO doc_chunks(doc_id,ord,text,text_hash) VALUES (%s,1,'calibration','abc')", (C1,))
        async def matches():
            return (await c.post(base + "/documents/find-text", json={"query": "calibration"})).json()
        assert await matches() == [x]
        assert (await c.post(f"{base}/documents/{x}/versions/from-library", json={"doc_id": C2})).status_code == 201
        assert await matches() == []
        doc = (await c.get(base + "/documents")).json()[0]
        assert (doc["name"], doc["version"]) == (path, 2)


async def test_comparison_requires_access_and_two_retained_versions_with_text(db_conn, proj):
    owner, pid, document = proj
    outsider = await member(db_conn, "outsider", caps=("reader",))
    url = f"/v1/projects/{pid}/history/{document}/compare?before=1&after=2"
    versions = f"/v1/projects/{pid}/documents/{document}/versions"
    async with _client(db_conn, owner) as client:
        assert (await client.get(url)).status_code == 404
        assert (await client.post(versions + "/from-library", json={"doc_id": C2})).status_code == 201
        for doc, text in [(C1, "old"), (C2, "new")]:
            response = await client.get(url)
            assert response.status_code == 409 and response.json()["detail"]["error"] == "no_text"
            await db_conn.execute(
                "INSERT INTO doc_chunks(doc_id,ord,page,chunk_type,text,text_hash,embedding_model) "
                "VALUES (%s,0,1,'page',%s,%s,'m')", (doc, text, doc))
        lines = (await client.get(url)).json()["lines"]
        assert "-old" in lines and "+new" in lines
        async with _client(db_conn, outsider) as other:
            assert (await other.get(url)).status_code in (403, 404)
        assert (await client.delete(versions + "/1")).status_code == 204
        assert (await client.get(url)).status_code == 404
