"""C2.1 Task 3: a chat scoped to a project (spec §5.1, §5.10, §5.12).

The scope is the project's current documents (list_project_documents), stored
on the session and re-checked on every turn. This task is plumbing: search
over the scope keeps today's cross-document cosine sort as the baseline."""
from __future__ import annotations

import dataclasses
import json

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport

from server.auth import authz, deps
from server.chat import context as ctx_mod
from server.chat import orchestrator, store
from server.chat.config import ChatConfig, load_chat_config
from server.chat.orchestrator import TurnRequest, run_turn
from server.chat.project_scope import load_project_scope
from server.chat.tools import ToolContext, available_tools, run_tool
from server.chat.tools import read_document_pages as rp_tool
from server.chat.tools import search_documents as sd_tool
from server.llm.types import CallSettings, Finish, ToolCall, ToolCallReady, Usage
from server.routers import chat_sessions as sessions_router
from server.services import doc_pipeline
from server.services.embeddings import EMBEDDING_DIM, current_profile
from server.tests import seed
from server.tests.chat_harness import FakeRouter, member, reply, shim_pool
from server.tests.test_chat_turns import _post, app  # noqa: F401 — the route client fixture

A1, A2, B, C, D = ("a" * 64, "b" * 64, "c" * 64, "e" * 64, "f" * 64)


def _vec(*head):
    return "[" + ",".join(str(x) for x in list(head) + [0] * (EMBEDDING_DIM - len(head))) + "]"


async def _doc(conn, doc_id, holder, name, *, state="indexed", pages=3):
    """Content under the current embedding profile, so ensure_current leaves
    it alone (no background rebuild)."""
    await seed.seed_doc(conn, doc_id, holder.user_id, file_name=name, state=state)
    await conn.execute("UPDATE documents SET page_count = %s, embedding_profile = %s WHERE doc_id = %s",
                       (pages, current_profile(), doc_id))


async def _chunk(conn, doc_id, ord_, page, text, vec=None):
    await conn.execute(
        "INSERT INTO doc_chunks (doc_id, ord, page, chunk_type, text, text_hash, embedding, embedding_model) "
        "VALUES (%s, %s, %s, 'page', %s, %s, %s::vector, 'm')",
        (doc_id, ord_, page, text, f"h{doc_id[:4]}{ord_}", vec or _vec(1)))


async def _two_doc_project(conn, name="Handbook", caps=("chat",)):
    """Alice's project with Alpha.md (v1 then v2: v2 current) and Beta.md."""
    alice = await member(conn, "alice", caps=caps)
    pid = await seed.make_project(conn, alice.user_id, name)
    await _doc(conn, A1, alice, "Alpha.md")
    await _doc(conn, A2, alice, "Alpha v2.md")
    await _doc(conn, B, alice, "Beta.md")
    alpha = await seed.place_doc(conn, pid, A1, alice.user_id, file_name="Alpha.md")
    await seed.add_version(conn, alpha, A2, alice.user_id, file_name="Alpha.md")
    await seed.place_doc(conn, pid, B, alice.user_id, file_name="Beta.md")
    return alice, pid


# ---- the scope ----

async def test_scope_lists_only_current_versions_in_project_order(db_conn):
    alice, pid = await _two_doc_project(db_conn)
    scope = await load_project_scope(db_conn, alice.user_id, pid, open_doc_id=None)
    assert (scope.project_id, scope.name) == (pid, "Handbook")
    assert [(d.ref, d.doc.doc_id, d.name) for d in scope.docs] == [(1, A2, "Alpha.md"), (2, B, "Beta.md")]
    assert [d.doc.page_count for d in scope.docs] == [3, 3]


def test_large_library_reserves_real_names_and_numbers_repeats_in_one_pass(monkeypatch):
    from server.chat import project_scope

    attempts = 0
    numbered = project_scope._numbered

    def count(name, n):
        nonlocal attempts
        attempts += 1
        return numbered(name, n)

    monkeypatch.setattr(project_scope, "_numbered", count)
    files = ["README.md", "readme.md"] * 500 + ["README.md (2)", "readme.md (750)"]
    result = project_scope.unique_names(files)
    assert result[:3] == ["README.md", "readme.md (3)", "README.md (4)"]
    assert result[-3:] == ["readme.md (1002)", "README.md (2)", "readme.md (750)"]
    assert len(set(s.casefold() for s in result)) == len(files)
    assert attempts <= 3 * len(files)


async def test_duplicate_names_get_a_number(db_conn):
    alice = await member(db_conn, "alice")
    pid = await seed.make_project(db_conn, alice.user_id)
    for doc_id in (A1, B):
        await _doc(db_conn, doc_id, alice, "Notes.md")
        await seed.place_doc(db_conn, pid, doc_id, alice.user_id)
    scope = await load_project_scope(db_conn, alice.user_id, pid, open_doc_id=None)
    assert [d.name for d in scope.docs] == ["Notes.md", "Notes.md (2)"]
    assert {d.doc.doc_id for d in scope.docs} == {A1, B}
    # A document really named "Notes.md (2)" keeps its name; the repeat skips it.
    await _doc(db_conn, C, alice, "Notes.md (2)")
    await seed.place_doc(db_conn, pid, C, alice.user_id)
    scope = await load_project_scope(db_conn, alice.user_id, pid, open_doc_id=None)
    assert [d.name for d in scope.docs] == ["Notes.md", "Notes.md (3)", "Notes.md (2)"]
    assert scope.docs[2].doc.doc_id == C


async def test_two_long_names_that_differ_after_the_cap_stay_two_documents_everywhere(db_conn):
    """Final review M1. Two 136-character names that differ only after character 120 are the same once capped,
    so the second gets " (2)". That name must reach the model whole, in the map and the first line, and be the
    one the scope note saves: the model cites the name it was shown, and that citation must open document 2."""
    from server.chat.project_map import build_map
    from server.chat.prompt import NAME_CAP, system_rules
    from server.chat.sources import cited_pages
    alice = await member(db_conn, "alice")
    pid = await seed.make_project(db_conn, alice.user_id)
    head = ("Annual report of the regional archive on the migration of its collections " * 2)[:120]
    assert len(head) == 120 and not head.endswith(" ")
    first, second = head + "-first-part1.pdf", head + "-second-part.pdf"
    assert len(first) == len(second) == 136
    for doc_id, name in ((A1, first), (B, second)):
        await _doc(db_conn, doc_id, alice, name)
        await seed.place_doc(db_conn, pid, doc_id, alice.user_id, file_name=name)
    scope = await load_project_scope(db_conn, alice.user_id, pid, open_doc_id=B)
    names = [d.name for d in scope.docs]
    assert names == [head + "…", head[:NAME_CAP - 5].rstrip() + "… (2)"]
    assert all(len(n) <= NAME_CAP + 1 for n in names)

    lines = build_map(scope, {}, 100_000).text.splitlines()[1:3]
    shown = [line.split('"')[1] for line in lines]
    assert shown == names                                                    # the map shows each name whole
    rules = system_rules(None, [], has_pins=False, has_map=True, project=scope)
    assert f'The user has "{names[1]}" (number 2) open in the reader.' in rules
    note = orchestrator._scope_note(scope)
    assert [d["name"] for d in note["documents"]] == names and [d["docId"] for d in note["documents"]] == [A1, B]

    # The model cites document 2 by the name the map gave it: that is document 2's, not document 1's.
    cited = cited_pages(f"Details are in ({shown[1]}, page 2).", [d["name"] for d in note["documents"]])
    assert cited == {names[1]: {2}}
    assert next(d["docId"] for d in note["documents"] if d["name"] in cited) == B


async def test_unindexed_documents_are_listed_not_searchable(db_conn, monkeypatch):
    alice = await member(db_conn, "alice")
    pid = await seed.make_project(db_conn, alice.user_id)
    await _doc(db_conn, A1, alice, "A failed.pdf", state="failed")
    await _doc(db_conn, B, alice, "B indexing.pdf", state="indexing")
    await _doc(db_conn, C, alice, "C indexed.pdf")
    await _doc(db_conn, D, alice, "D old model.pdf")
    # Indexed under another embedding model: ensure_current reads it as reindexing.
    await db_conn.execute("UPDATE documents SET embedding_profile = 'old|x', embedding_model = 'old-model' "
                          "WHERE doc_id = %s", (D,))
    for doc_id in (A1, B, C, D):
        await seed.place_doc(db_conn, pid, doc_id, alice.user_id)
    scope = await load_project_scope(db_conn, alice.user_id, pid, open_doc_id=None)
    assert [(d.ref, d.doc.state) for d in scope.docs] == [
        (1, "failed"), (2, "indexing"), (3, "indexed"), (4, "reindexing")]
    assert [d.doc.doc_id for d in scope.searchable] == [C]


async def test_open_document_is_marked_only_when_in_the_project(db_conn):
    alice, pid = await _two_doc_project(db_conn)
    await _doc(db_conn, C, alice, "Elsewhere.md")

    async def marked(open_doc_id):
        scope = await load_project_scope(db_conn, alice.user_id, pid, open_doc_id=open_doc_id)
        return [d.doc.doc_id for d in scope.docs if d.open_in_reader]

    assert await marked(B) == [B]
    assert await marked(A1) == []     # an old version: not a current document of the project
    assert await marked(C) == []      # not in the project
    assert await marked(None) == []


async def test_loading_the_scope_needs_membership(db_conn):
    _, pid = await _two_doc_project(db_conn)
    bob = await member(db_conn, "bob")
    with pytest.raises(LookupError):
        await load_project_scope(db_conn, bob.user_id, pid, open_doc_id=None)


# ---- access, every turn (the route) ----

def _body(**context):
    return {"message": {"content": "What is in this project?"}, "model": "ollama:m",
            "context": {"timezone": "UTC", **context}}


async def _count(conn, sql, params=()):
    return (await (await conn.execute(sql, params)).fetchone())[0]


async def test_turn_for_a_non_member_is_404_and_clears_the_session_scope(db_conn, app):
    owner = await member(db_conn, "owner")
    alice = await member(db_conn, "alice")
    pid = await seed.make_project(db_conn, owner.user_id, members=[(alice.user_id, "reader")])
    await db_conn.execute("INSERT INTO chat_sessions (id, user_id, scope_project_id) VALUES ('s-1', %s, %s)",
                          (alice.user_id, pid))
    await db_conn.execute("DELETE FROM project_members WHERE project_id = %s AND user_id = %s",
                          (pid, alice.user_id))   # alice left the project
    r = await _post(app, alice, body=_body(project_id=pid))
    assert r.status_code == 404
    assert r.json()["detail"] == {"error": "not_found", "message": authz.PROJECT_NOT_FOUND}
    assert await store.session_scope("s-1", alice.user_id) is None
    assert await _count(db_conn, "SELECT count(*) FROM chat_messages") == 0   # refused before begin_turn
    assert app[1].calls == []


async def test_admin_who_is_not_a_member_gets_404(db_conn, app):
    owner = await member(db_conn, "owner")
    admin = dataclasses.replace(await member(db_conn, "root"), role="admin")
    pid = await seed.make_project(db_conn, owner.user_id)
    r = await _post(app, admin, body=_body(project_id=pid))
    assert r.status_code == 404 and r.json()["detail"]["error"] == "not_found"
    assert await _count(db_conn, "SELECT count(*) FROM chat_sessions") == 0


async def test_a_project_id_that_is_not_a_uuid_is_422(db_conn, app):
    r = await _post(app, await member(db_conn, "alice"), body=_body(project_id="not-a-uuid"))
    assert r.status_code == 422 and r.json()["detail"]["error"] == "invalid_request"


async def test_absent_project_id_keeps_the_stored_scope_and_null_clears_it(db_conn, app):
    alice, pid = await _two_doc_project(db_conn)
    router = app[1]

    assert (await _post(app, alice, body=_body(project_id=pid))).status_code == 200
    assert await store.session_scope("s-1", alice.user_id) == pid
    assert "search_documents" in router.calls[-1]["tools"]          # the project's documents

    assert (await _post(app, alice, body=_body())).status_code == 200
    assert await store.session_scope("s-1", alice.user_id) == pid    # kept
    assert "search_documents" in router.calls[-1]["tools"]          # still a project turn

    assert (await _post(app, alice, body=_body(project_id=None))).status_code == 200
    assert await store.session_scope("s-1", alice.user_id) is None   # cleared
    assert "search_documents" not in router.calls[-1]["tools"]      # general chat

    # The stored scope is re-checked: a member who left gets 404 without sending one.
    await store.set_session_scope("s-1", alice.user_id, pid)
    owner = await member(db_conn, "owner2")
    await seed.add_member(db_conn, pid, owner.user_id, "owner")
    await db_conn.execute("DELETE FROM project_members WHERE project_id = %s AND user_id = %s",
                          (pid, alice.user_id))
    calls = len(router.calls)
    r = await _post(app, alice, body=_body())
    assert r.status_code == 404 and r.json()["detail"]["error"] == "not_found"
    assert await store.session_scope("s-1", alice.user_id) is None
    assert len(router.calls) == calls


async def test_set_session_scope_touches_only_the_callers_session(db_conn, monkeypatch):
    shim_pool(monkeypatch, db_conn, store)
    alice, pid = await _two_doc_project(db_conn)
    bob = await member(db_conn, "bob")
    await db_conn.execute("INSERT INTO chat_sessions (id, user_id) VALUES ('s-1', %s)", (alice.user_id,))
    await store.set_session_scope("s-1", bob.user_id, pid)
    assert await store.session_scope("s-1", alice.user_id) is None
    assert await store.session_scope("s-1", bob.user_id) is None


# ---- session meta ----

def _sessions_client(app_, principal):
    application, current = app_
    current["p"] = principal
    return httpx.AsyncClient(transport=ASGITransport(app=application), base_url="http://t")


@pytest.fixture
def sessions_app(db_conn, monkeypatch):
    shim_pool(monkeypatch, db_conn, store, sessions_router)
    application = FastAPI()
    application.include_router(sessions_router.router)
    current: dict = {}
    application.dependency_overrides[deps.get_current_user] = lambda: current["p"]
    return application, current


async def test_session_meta_carries_scope_project_name_for_members_only(db_conn, sessions_app):
    alice, pid = await _two_doc_project(db_conn)
    await db_conn.execute("INSERT INTO chat_sessions (id, user_id, scope_project_id) VALUES ('s-1', %s, %s)",
                          (alice.user_id, pid))
    await db_conn.execute("INSERT INTO chat_sessions (id, user_id) VALUES ('s-2', %s)", (alice.user_id,))

    async def meta():
        async with _sessions_client(sessions_app, alice) as c:
            listed = {s["id"]: s["scopeProject"] for s in (await c.get("/v1/chat/sessions")).json()}
            got = (await c.get("/v1/chat/sessions/s-1")).json()["scopeProject"]
            plain = (await c.get("/v1/chat/sessions/s-2")).json()["scopeProject"]
        return listed, got, plain

    listed, got, plain = await meta()
    assert listed == {"s-1": {"id": pid, "name": "Handbook"}, "s-2": None}
    assert got == {"id": pid, "name": "Handbook"} and plain is None

    owner = await member(db_conn, "owner2")
    await seed.add_member(db_conn, pid, owner.user_id, "owner")
    await db_conn.execute("DELETE FROM project_members WHERE project_id = %s AND user_id = %s",
                          (pid, alice.user_id))
    listed, got, _ = await meta()
    assert listed["s-1"] == {"id": pid, "name": None} and got == {"id": pid, "name": None}


# ---- the tools in project scope ----

async def _project_ctx(conn, monkeypatch, open_doc_id=None):
    """Alice's two-document project with pages to read, as a turn's ToolContext. `open_doc_id`: the document the
    reader has open (the turn's doc_id)."""
    shim_pool(monkeypatch, conn, rp_tool, sd_tool)
    alice, pid = await _two_doc_project(conn)
    await _chunk(conn, A2, 0, 1, "Alpha page one.")
    await _chunk(conn, A2, 1, 2, "Alpha page two.")
    await _chunk(conn, B, 0, 1, "Beta page one.", _vec(1, 1))
    await _chunk(conn, B, 1, 2, "Beta page two.", _vec(0, 1))
    scope = await load_project_scope(conn, alice.user_id, pid, open_doc_id=open_doc_id)
    return ToolContext(alice.user_id, None, project=scope, question="q")


async def _call(ctx, name, args):
    return await run_tool(ToolCall("c1", name, args), ctx, available_tools(ctx))


async def test_read_document_pages_needs_a_document_in_project_scope(db_conn, monkeypatch):
    ctx = await _project_ctx(db_conn, monkeypatch)
    missing = await _call(ctx, "read_document_pages", {"first_page": 1})
    assert not missing.ok
    assert "1. \"Alpha.md\"" in missing.result["error"] and "2. \"Beta.md\"" in missing.result["error"]

    run = await _call(ctx, "read_document_pages", {"document": 2, "first_page": 1, "last_page": 2})
    assert run.ok
    assert run.result["pages"] == [{"ref": 2, "page": 1, "text": "Beta page one."},
                                   {"ref": 2, "page": 2, "text": "Beta page two."}]
    assert ctx.evidence == [(B, 1, "Beta page one."), (B, 2, "Beta page two.")]
    # No single docId: a project reply's "(page N)" mustn't open one document (R3).
    assert "docId" not in run.summary["result_summary"]
    assert run.summary["result_summary"]["document"] == {"docId": B, "docName": "Beta.md"}

    by_name = await _call(ctx, "read_document_pages", {"document": "alpha.MD", "first_page": 2})
    assert by_name.result["pages"] == [{"ref": 1, "page": 2, "text": "Alpha page two."}]
    assert (await _call(ctx, "read_document_pages", {"document": "2", "first_page": 2})).result["pages"][0]["ref"] == 2
    unknown = await _call(ctx, "read_document_pages", {"document": "Gamma.md", "first_page": 1})
    assert unknown.result["error"].startswith("Unknown document: Gamma.md.") and "2. \"Beta.md\"" in unknown.result["error"]


# ---- Task 22 (o): a missing document in a project means the one open in the reader ----

async def test_read_document_pages_without_a_document_reads_the_open_one(db_conn, monkeypatch):
    """Walk observation 6d: the model asked for the document open in the reader and left `document` out, twice, and
    each time the error cost a tool round."""
    ctx = await _project_ctx(db_conn, monkeypatch, open_doc_id=B)
    for args in ({"first_page": 1}, {"document": None, "first_page": 1}, {"document": "", "first_page": 1}):
        run = await _call(ctx, "read_document_pages", args)
        assert run.ok, args
        assert run.result["pages"] == [{"ref": 2, "page": 1, "text": "Beta page one."}]
        assert run.result["documents"] == [{"ref": 2, "name": "Beta.md"}]
    assert ctx.evidence[-1] == (B, 1, "Beta page one.")
    # A document that is named is still the one asked for.
    other = await _call(ctx, "read_document_pages", {"document": 1, "first_page": 2})
    assert other.result["pages"] == [{"ref": 1, "page": 2, "text": "Alpha page two."}]


def _outlined(ctx, *doc_ids):
    """A context whose map was shortened, so document_outline is offered, with an outline for each document."""
    import dataclasses

    from server.services.doc_outlines import Outline, OutlineEntry
    outlines = {d: Outline((OutlineEntry(1, f"Heading of {d[:1]}", 1),), "", "headings") for d in doc_ids}
    return dataclasses.replace(ctx, map_shortened=True, outlines=outlines)


async def test_document_outline_without_a_document_gives_the_open_ones(db_conn, monkeypatch):
    ctx = _outlined(await _project_ctx(db_conn, monkeypatch, open_doc_id=B), A2, B)
    for args in ({}, {"document": None}, {"document": ""}):
        run = await _call(ctx, "document_outline", args)
        assert run.ok, args
        assert run.result["document"] == {"ref": 2, "name": "Beta.md"}
        assert run.result["outline"] == [{"level": 1, "text": f"Heading of {B[:1]}", "page": 1}]
    assert (await _call(ctx, "document_outline", {"document": 1})).result["document"] == {"ref": 1, "name": "Alpha.md"}


async def test_without_an_open_document_the_missing_one_is_still_an_error(db_conn, monkeypatch):
    ctx = _outlined(await _project_ctx(db_conn, monkeypatch), A2, B)
    for name, args in (("read_document_pages", {"first_page": 1}), ("document_outline", {})):
        run = await _call(ctx, name, args)
        assert run.result == {"error": "document is required: use a number or name from the list: "
                                       "1. \"Alpha.md\", 2. \"Beta.md\"."}, name


async def test_an_open_document_outside_the_project_is_no_default(db_conn, monkeypatch):
    """The reader has some other document open: it is not one of the project's, so nothing is assumed."""
    ctx = _outlined(await _project_ctx(db_conn, monkeypatch, open_doc_id=D), A2, B)
    for name, args in (("read_document_pages", {"first_page": 1}), ("document_outline", {})):
        run = await _call(ctx, name, args)
        assert not run.ok and run.result["error"].startswith("document is required:"), name
        assert not any(d.open_in_reader for d in ctx.project.docs)


async def test_an_open_document_that_is_not_searchable_is_no_default(db_conn, monkeypatch):
    shim_pool(monkeypatch, db_conn, rp_tool)
    alice = await member(db_conn, "alice")
    pid = await seed.make_project(db_conn, alice.user_id)
    await _doc(db_conn, A1, alice, "Ready.md")
    await _doc(db_conn, B, alice, "Scan.pdf", state="failed")
    for doc_id in (A1, B):
        await seed.place_doc(db_conn, pid, doc_id, alice.user_id)
    scope = await load_project_scope(db_conn, alice.user_id, pid, open_doc_id=B)    # the failed one is open
    ctx = ToolContext(alice.user_id, None, project=scope)
    run = await _call(ctx, "read_document_pages", {"first_page": 1})
    assert run.result == {"error": "document is required: use a number or name from the list: 1. \"Ready.md\"."}


async def test_a_document_scope_chat_is_unchanged_by_the_default(db_conn, monkeypatch):
    """Document scope always read the open document; nothing about it moves."""
    shim_pool(monkeypatch, db_conn, rp_tool)
    alice, _ = await _two_doc_project(db_conn)
    await _chunk(db_conn, B, 0, 1, "Beta page one.")
    from server.services.doc_search import readable_doc
    ctx = ToolContext(alice.user_id, await readable_doc(db_conn, B, alice.user_id))
    assert (await _call(ctx, "read_document_pages", {"first_page": 1})).result["pages"][0]["ref"] == 1


async def test_a_document_that_isnt_searchable_is_named_as_such(db_conn, monkeypatch):
    shim_pool(monkeypatch, db_conn, rp_tool)
    alice = await member(db_conn, "alice")
    pid = await seed.make_project(db_conn, alice.user_id)
    await _doc(db_conn, A1, alice, "Ready.md")
    await _doc(db_conn, B, alice, "Scan.pdf", state="failed")
    for doc_id in (A1, B):
        await seed.place_doc(db_conn, pid, doc_id, alice.user_id)
    ctx = ToolContext(alice.user_id, None,
                      project=await load_project_scope(db_conn, alice.user_id, pid, open_doc_id=None))
    run = await _call(ctx, "read_document_pages", {"document": "Scan.pdf", "first_page": 1})
    assert run.result == {"error": 'Document 2 ("Scan.pdf") isn\'t searchable yet.'}
    # search_documents says the same, not "Unknown document" (it is in the project's map)
    search = await _call(ctx, "search_documents", {"query": "scan", "documents": [2]})
    assert search.result == {"error": 'Document 2 ("Scan.pdf") isn\'t searchable yet.'}
    both = await _call(ctx, "search_documents", {"query": "scan", "documents": ["Scan.pdf", "Nope.md", 1]})
    assert both.result == {"error": 'Document 2 ("Scan.pdf") isn\'t searchable yet. Unknown document: Nope.md. '
                                    'Use a number or name from the list: 1. "Ready.md".'}


async def test_search_documents_covers_the_project_sorted_by_cosine(db_conn, monkeypatch):
    ctx = await _project_ctx(db_conn, monkeypatch)

    async def fake_embed(text):
        return [1.0] + [0.0] * (EMBEDDING_DIM - 1)

    monkeypatch.setattr(sd_tool, "embed_query", fake_embed)
    run = await _call(ctx, "search_documents", {"query": "page", "k": 3})
    assert run.ok
    assert run.result["documents"] == [{"ref": 1, "name": "Alpha.md"}, {"ref": 2, "name": "Beta.md"}]
    # One ranking across documents (Task 8): every passage has the word "page", so here it is also the cosine
    # order: Alpha's two at 1.0, then Beta's 0.71.
    assert [(p["ref"], p["page"]) for p in run.result["passages"]] == [(1, 1), (1, 2), (2, 1)]
    assert ctx.evidence[-1] == (B, 1, "Beta page one.")
    summary = run.summary["result_summary"]
    assert "docId" not in summary
    assert [p["docId"] for p in summary["passages"]] == [A2, A2, B]


async def test_a_project_search_miss_is_limited_to_the_selection(db_conn, monkeypatch):
    """Task 14: "in the document" would be false of a project; document scope keeps its own wording
    (test_chat_tools: test_passages_below_the_floor_are_dropped_and_none_left_says_so)."""
    from dataclasses import replace

    from server.chat.config import ChatConfig
    ctx = await _project_ctx(db_conn, monkeypatch)

    async def fake_embed(text):
        return [1.0] + [0.0] * (EMBEDDING_DIM - 1)

    monkeypatch.setattr(sd_tool, "embed_query", fake_embed)
    strict = replace(ctx, cfg=ChatConfig(search_min_score=1.01))       # nothing reaches the floor
    run = await _call(strict, "search_documents", {"query": "zzzqx"})
    assert run.ok and run.result["passages"] == []
    assert "no matching passages in the selected documents" in run.result["message"]
    assert "without guessing or citing" in run.result["message"]
    narrowed = await _call(strict, "search_documents", {"query": "zzzqx", "documents": [1]})
    assert narrowed.result["message"] == run.result["message"]
    assert not strict.evidence


async def test_a_document_scope_turn_keeps_its_single_document_tools(db_conn, monkeypatch):
    """Document scope is unchanged: no `document` needed, ref 1, the open document."""
    shim_pool(monkeypatch, db_conn, rp_tool)
    alice, _ = await _two_doc_project(db_conn)
    await _chunk(db_conn, B, 0, 1, "Beta page one.")
    from server.services.doc_search import readable_doc
    ctx = ToolContext(alice.user_id, await readable_doc(db_conn, B, alice.user_id))
    run = await _call(ctx, "read_document_pages", {"first_page": 1})
    assert run.result["pages"] == [{"ref": 1, "page": 1, "text": "Beta page one."}]
    assert run.summary["result_summary"]["docId"] == B
    assert ctx.evidence == [(B, 1, "Beta page one.")]


async def test_read_document_pages_ignores_document_in_document_scope(db_conn, monkeypatch):
    """A small model fills `document` in with a near-name; with one open document that must not cost a round."""
    shim_pool(monkeypatch, db_conn, rp_tool)
    alice, _ = await _two_doc_project(db_conn)
    await _chunk(db_conn, B, 0, 1, "Beta page one.")
    from server.services.doc_search import readable_doc
    ctx = ToolContext(alice.user_id, await readable_doc(db_conn, B, alice.user_id))
    for value in ("the beta document", "Alpha.md", 7, "2"):
        run = await _call(ctx, "read_document_pages", {"document": value, "first_page": 1})
        assert run.ok, value
        assert run.result["pages"] == [{"ref": 1, "page": 1, "text": "Beta page one."}]


# ---- the turn ----

def test_project_tool_rounds_config():
    assert ChatConfig().project_max_tool_rounds == 5
    assert load_chat_config({"CHAT_PROJECT_MAX_TOOL_ROUNDS": "8"}).project_max_tool_rounds == 8
    assert load_chat_config({"CHAT_PROJECT_MAX_TOOL_ROUNDS": "21"}).project_max_tool_rounds == 5
    assert load_chat_config({"CHAT_PROJECT_MAX_TOOL_ROUNDS": "0"}).project_max_tool_rounds == 0


async def _project_turn(conn, monkeypatch, router, text="q", cfg=None):
    shim_pool(monkeypatch, conn, store, orchestrator, ctx_mod, sd_tool)

    async def fake_embed(text):
        return [1.0] + [0.0] * (EMBEDDING_DIM - 1)

    monkeypatch.setattr(sd_tool, "embed_query", fake_embed)
    monkeypatch.setattr(ctx_mod, "embed_query", fake_embed)
    alice, pid = await _two_doc_project(conn)
    await _chunk(conn, A2, 0, 1, "The Alpha deployment uses ZEPHYR-9 nodes.")
    await _chunk(conn, B, 0, 4, "Beta covers the ZEPHYR-9 rollout schedule.")
    claim = await store.begin_turn(session_id="s-1", user_id=alice.user_id, model_id="ollama:m", text=text,
                                   attachments=[], new_session_pins=None, scope_project_id=pid)
    req = TurnRequest(user_id=alice.user_id, session_id="s-1", model_id="ollama:m", text=text, attachments=(),
                      settings=CallSettings(), doc_id=B, timezone="UTC", project_id=pid)
    events = [e async for e in run_turn(req, claim, router=router, cfg=cfg or ChatConfig(), deployment_budget=None)]
    return events, claim


def _search_step(i):
    return [ToolCallReady(ToolCall(f"c{i}", "search_documents", {"query": f"zephyr {i}"})),
            Usage(5, 5), Finish("tool_calls")]


async def test_project_scope_uses_project_tool_rounds(db_conn, monkeypatch):
    router = FakeRouter(steps=[_search_step(i) for i in range(6)])
    events, _ = await _project_turn(db_conn, monkeypatch, router)
    # ChatConfig().max_tool_rounds is 3: a project turn has CHAT_PROJECT_MAX_TOOL_ROUNDS (5).
    assert [bool(c["tools"]) for c in router.calls] == [True] * 5 + [False]
    assert sum(e["type"] == "tool-input-available" for e in events) == 5
    assert json.loads(router.calls[5]["messages"][-1].content)["message"].endswith(orchestrator.LAST_ROUND_NOTE)
    assert events[-1]["type"] == "finish" and events[-1]["finishReason"] == "max-steps"


async def test_a_project_turn_gets_source_chips_by_document(db_conn, monkeypatch):
    """Task 15 lifts ruling R3: the chips are grouped by document, so a project reply has them. The cited page is
    Beta's own (page 4), however the search ordered the two documents."""
    router = FakeRouter(steps=[_search_step(0), reply("Beta covers the ZEPHYR-9 rollout schedule (Beta.md, page 4).")])
    events, claim = await _project_turn(db_conn, monkeypatch, router)
    tool_out = next(e for e in events if e["type"] == "tool-output-available")
    assert tool_out["output"]["chunk_count"] == 2   # it searched both documents
    sources = next(e for e in events if e["type"] == "data-sources")
    assert "docId" not in sources and "pages" not in sources
    assert sources["documents"] == [{"docId": A2, "docName": "Alpha.md", "pages": [1], "used": False},
                                    {"docId": B, "docName": "Beta.md", "pages": [4], "used": True}]
    cur = await db_conn.execute("SELECT status, doc_context FROM chat_messages WHERE id = %s", (claim.turn_id,))
    status, doc_context = await cur.fetchone()
    assert status == "complete"
    assert {"kind": "sources", "documents": sources["documents"]} in doc_context["notes"]


async def test_a_project_turn_prefetches_across_the_whole_project(db_conn, monkeypatch):
    """Task 8 end to end: the orchestrator hands the project's documents to the prefetch, the note names each
    document that gave passages, and the model reads them as a search_documents result before its turn."""
    router = FakeRouter(steps=[reply("Both cover ZEPHYR-9 (Alpha.md, page 1; Beta.md, page 4).")])
    events, claim = await _project_turn(db_conn, monkeypatch, router, text="zephyr nodes",
                                        cfg=ChatConfig(prefetch="on"))
    note, scope = next(e for e in events if e["type"] == "data-context")["items"]
    assert note["kind"] == "prefetch" and "docId" not in note and note["count"] == 2
    assert scope == {"kind": "scope", "documents": [{"ref": 1, "docId": A2, "name": "Alpha.md"},
                                                    {"ref": 2, "docId": B, "name": "Beta.md"}]}
    assert note["documents"] == [{"docId": A2, "docName": "Alpha.md", "count": 1, "pages": [1]},
                                 {"docId": B, "docName": "Beta.md", "count": 1, "pages": [4]}]
    sent = router.calls[0]["messages"]
    assert [m.role for m in sent] == ["system", "user", "assistant", "tool"]
    result = json.loads(sent[-1].content)
    assert sorted((p["ref"], p["page"]) for p in result["passages"]) == [(1, 1), (2, 4)]
    assert [d["name"] for d in result["documents"]] == ["Alpha.md", "Beta.md"]
    cur = await db_conn.execute("SELECT doc_context FROM chat_messages WHERE id = %s", (claim.turn_id,))
    saved = (await cur.fetchone())[0]["notes"]
    assert saved[:2] == [note, scope]                                  # then the sources note, written at the end
    assert saved[2]["kind"] == "sources" and [d["pages"] for d in saved[2]["documents"]] == [[1], [4]]


async def test_library_scope_rechecks_access_and_excludes_old_versions(db_conn):
    from server.chat.project_scope import load_library_scope
    alice, pid = await _two_doc_project(db_conn)
    await db_conn.execute("DELETE FROM library_entries WHERE user_id = %s", (alice.user_id,))
    bob = await member(db_conn, "bob")
    await _doc(db_conn, C, bob, "Private")
    await _doc(db_conn, D, alice, "My notes")
    scope = await load_library_scope(db_conn, alice.user_id, open_doc_id=C)
    assert {d.doc.doc_id for d in scope.docs} == {A2, B, D}
    assert not any(d.open_in_reader for d in scope.docs)
    await db_conn.execute("DELETE FROM project_members WHERE project_id = %s", (pid,))
    scope = await load_library_scope(db_conn, alice.user_id, open_doc_id=A2)
    assert [d.doc.doc_id for d in scope.docs] == [D]


async def test_library_turn_requires_reader_and_unambiguous_scope(db_conn, app):
    alice = await member(db_conn, "alice")
    body = {"message": {"content": "Find notes"}, "model": "ollama:m", "context": {"library": True}}
    assert (await _post(app, alice, body=body)).status_code == 403
    reader = await member(db_conn, "reader", caps=("chat", "reader"))
    await _doc(db_conn, C, reader, "notes.md")
    mixed = {**body, "context": {"library": True, "project_id": "11111111-1111-1111-1111-111111111111"}}
    assert (await _post(app, reader, body=mixed)).status_code == 422
    response = await _post(app, reader, body=body)
    assert response.status_code == 200
    assert 'notes.md' in app[1].calls[0]["messages"][0].content


async def test_selected_projects_check_every_membership_and_deduplicate(db_conn):
    from server.chat.project_scope import load_selected_scope
    owner, first = await _two_doc_project(db_conn)
    second = await seed.make_project(db_conn, owner.user_id, "Notes")
    await seed.place_doc(db_conn, second, B, owner.user_id, file_name="Copy.md")
    await _doc(db_conn, C, owner, "Alpha.md")
    await seed.place_doc(db_conn, second, C, owner.user_id, file_name="Alpha.md")
    await _doc(db_conn, D, owner, "Outside.md")
    reader = await member(db_conn, "reader")
    for pid in (first, second):
        await seed.add_member(db_conn, pid, reader.user_id, role="reader")
    ids = (first, second)
    scope = await load_selected_scope(db_conn, reader.user_id, ids)
    assert {d.doc.doc_id for d in scope.docs} == {A2, B, C}
    assert len({d.name for d in scope.docs}) == len(scope.docs) == 3
    await db_conn.execute("DELETE FROM project_members WHERE user_id=%s AND project_id=%s", (reader.user_id, second))
    with pytest.raises(LookupError):
        await load_selected_scope(db_conn, reader.user_id, ids)


async def test_selection_turn_excludes_unselected_files_and_refuses_invalid_scope(db_conn, app):
    reader = await member(db_conn, "reader", caps=("chat", "reader"))
    first, second, outside = [await seed.make_project(db_conn, reader.user_id, name)
                              for name in ("First", "Second", "Outside")]
    for pid, doc, name in [(first, A1, "North.md"), (second, B, "South.md"), (outside, C, "Other.md")]:
        await _doc(db_conn, doc, reader, name)
        await seed.place_doc(db_conn, pid, doc, reader.user_id, file_name=name)
    body = {"message": {"content": "Find notes"}, "model": "ollama:m"}
    for ids, status in [([], 422), ([first, "11111111-1111-1111-1111-111111111111"], 404)]:
        assert (await _post(app, reader, body={**body, "context": {"project_ids": ids}})).status_code == status
    assert (await _post(app, reader, body={**body, "context": {"project_ids": [first], "library": True}})).status_code == 422
    response = await _post(app, reader, body={**body, "context": {"project_ids": [first, second, first]}})
    assert response.status_code == 200
    prompt = app[1].calls[0]["messages"][0].content
    assert "North.md" in prompt and "South.md" in prompt and "Other.md" not in prompt


async def test_file_filter_applies_before_retrieval(db_conn, app):
    from server.chat.project_scope import load_selected_scope
    alice, pid = await _two_doc_project(db_conn, caps=("chat", "reader"))
    row = await (await db_conn.execute(
        "UPDATE project_documents SET relative_path='labs/starter/lesson.md' "
        "WHERE project_id=%s AND is_current AND doc_id=%s RETURNING project_doc_id", (pid, A2))).fetchone()
    scope = await load_selected_scope(db_conn, alice.user_id, (str(pid),), {str(pid): {str(row[0])}})
    assert [(d.name, d.doc.doc_id) for d in scope.docs] == [("labs/starter/lesson.md", A2)]
    empty = await load_selected_scope(db_conn, alice.user_id, (str(pid),), {str(pid): {"gone"}})
    assert not empty.docs
    response = await _post(app, alice, body={
        "message": {"content": "Find notes"}, "model": "ollama:m",
        "context": {"project_ids": [str(pid)], "project_files": {str(pid): [str(row[0])]}},
    })
    assert response.status_code == 200
    prompt = app[1].calls[0]["messages"][0].content
    assert "labs/starter/lesson.md" in prompt and "Beta.md" not in prompt


async def test_follow_link_into_selected_handbook_without_reading_another_course(db_conn, monkeypatch):
    from server.chat.project_scope import load_selected_scope
    from unittest.mock import AsyncMock

    shim_pool(monkeypatch, db_conn, sd_tool, rp_tool)
    embed = AsyncMock(return_value=[1.0] + [0.0] * (EMBEDDING_DIM - 1))
    monkeypatch.setattr(sd_tool, "embed_query", embed)
    user = await member(db_conn, "student")
    pid = await seed.make_project(db_conn, user.user_id)
    ids = []
    for doc, path, content in (
        (A1, "first/Schedule.md", "Lab 7 requires Quartz. See Handbook.md."),
        (B, "first/Handbook.md", "Quartz requires a timing plot."),
        (C, "second/Handbook.md", "Quartz requires a voltage trace."),
    ):
        await _doc(db_conn, doc, user, path.split("/")[-1], pages=1)
        ids.append(str(await seed.place_doc(db_conn, pid, doc, user.user_id)))
        await db_conn.execute("UPDATE project_documents SET relative_path=%s WHERE project_doc_id=%s", (path, ids[-1]))
        await _chunk(db_conn, doc, 0, 1, content)
    selected = await load_selected_scope(db_conn, user.user_id, (str(pid),), {str(pid): set(ids[:2])})
    ctx = ToolContext(user.user_id, None, project=selected)
    first = await _call(ctx, "search_documents", {"query": "Lab 7", "documents": ["Schedule.md"]})
    assert "Quartz" in first.result["passages"][0]["text"]
    second = await _call(ctx, "read_document_pages", {"document": "Handbook.md", "first_page": 1})
    assert "timing plot" in second.result["pages"][0]["text"]
    assert {doc for doc, _, _ in ctx.evidence} == {A1, B}
    denied = await _call(ctx, "read_document_pages", {"document": "second/Handbook.md", "first_page": 1})
    assert not denied.ok
    embed.assert_awaited_once()


@pytest.mark.parametrize("action", ["stop", "reread", "search", "expand"])
async def test_course_partial_evidence_across_tool_choices(db_conn, monkeypatch, tmp_path, action):
    """Hold the answer fixed while changing which evidence reaches the router."""
    from server import db
    from server.evals import project_qa as pq

    shim_pool(monkeypatch, db_conn, db, store, orchestrator, ctx_mod, sd_tool, rp_tool)
    monkeypatch.setenv("DOC_STORAGE_DIR", str(tmp_path))
    alice = await member(db_conn, "course")
    docs = pq.project_documents("course")
    pid, ids = await pq.seed_project(db_conn, alice.user_id, docs, name="Course")
    case = next(c for c in pq.COURSE_CASES if c.name == "prerequisite")
    schedule, handbook = case.pages
    for (name, data), doc_id in zip(docs, ids, strict=True):
        await db_conn.execute("UPDATE documents SET state='indexed', page_count=1, embedding_profile=%s "
                              "WHERE doc_id=%s", (current_profile(), doc_id))
        # In the expansion control only the first handbook excerpt matches by vector.
        if action == "expand" and name == handbook[0]:
            first, rest = data.decode().split(" and ", 1)
            await _chunk(db_conn, doc_id, 0, 1, first, _vec(1))
            await _chunk(db_conn, doc_id, 1, 1, "and " + rest, _vec(0, 1))
            continue
        vec = _vec(1) if name == schedule[0] else _vec(0, 1)
        await _chunk(db_conn, doc_id, 0, 1, data.decode(), vec)

    async def embed(text):
        return [1.0] + [0.0] * (EMBEDDING_DIM - 1)

    monkeypatch.setattr(ctx_mod, "embed_query", embed)
    monkeypatch.setattr(sd_tool, "embed_query", embed)
    steps = []
    if action == "search":
        steps.append([ToolCallReady(ToolCall("lookup", "search_documents", {"query": "Amber"})),
                      Usage(5, 5), Finish("tool_calls")])
    elif action in ("reread", "expand"):
        doc = schedule[0] if action == "reread" else handbook[0]
        steps.append([ToolCallReady(ToolCall("read", "read_document_pages", {"document": doc, "first_page": 1})),
                      Usage(5, 5), Finish("tool_calls")])
    steps.append(reply("Amber (modules/Schedule.md, page 1)."))
    router = FakeRouter(steps=steps)
    result = await pq._ask(case, names=list(pq.COURSE), web_offered=False, user_id=alice.user_id,
                           project_id=pid, model="ollama:m", think="off", router=router,
                           cfg=ChatConfig(prefetch="on"), budget=None)
    assert not result.error and not result.passed
    assert result.evidence[schedule] == {"Amber"}
    if action in ("reread", "expand"):
        assert result.tools == ["read_document_pages"]
        read = router.calls[1]["messages"][-1]
        assert (doc, 1) in [(name, page) for name, page, _ in pq._input_passages([read])]
    first_input = list(pq._input_passages(router.calls[0]["messages"]))
    assert not any("loopback log" in text for _, _, text in first_input)
    if action == "expand":
        assert any("timing diagram" in text for _, _, text in first_input)
    if action in ("search", "expand"):
        assert result.evidence[handbook] == {"timing diagram", "loopback log"}
    else:
        assert handbook not in result.evidence


async def test_selected_project_followup_keeps_paths_filters_and_rechecks_access(db_conn, app, monkeypatch):
    from unittest.mock import AsyncMock

    shim_pool(monkeypatch, db_conn, rp_tool)
    monkeypatch.setattr(sd_tool, "embed_query", AsyncMock(return_value=[1.0] + [0.0] * (EMBEDDING_DIM - 1)))
    owner = await member(db_conn, "owner")
    reader = await member(db_conn, "reader", caps=("chat", "reader"))
    north, south = [await seed.make_project(db_conn, owner.user_id, name) for name in ("North", "South")]
    for pid in (north, south):
        await seed.add_member(db_conn, pid, reader.user_id, role="reader")
    files = {}
    for pid, doc, path, text in (
        (north, A1, "labs/Guide.md", "Quartz requires a diagram."),
        (north, B, "archive/Guide.md", "Quartz requires a notebook."),
        (south, C, "labs/Guide.md", "Quartz requires a trace."),
    ):
        await _doc(db_conn, doc, owner, "Guide.md", pages=1)
        files[doc] = str(await seed.place_doc(db_conn, pid, doc, owner.user_id))
        await db_conn.execute("UPDATE project_documents SET relative_path=%s WHERE project_doc_id=%s",
                              (path, files[doc]))
        await _chunk(db_conn, doc, 0, 1, text)

    context = {"project_ids": [north, south, north], "project_files": {north: [files[A1]]}}

    async def ask(text):
        return await _post(app, reader, body={"message": {"content": text}, "model": "ollama:m",
                                              "context": context})

    router = app[1]
    north_answer = "A diagram (North/labs/Guide.md, page 1)."
    south_answer = "A trace (South/labs/Guide.md, page 1)."
    router.steps = [
        [ToolCallReady(ToolCall("search", "search_documents", {"query": "Quartz"})), Finish("tool_calls")],
        reply(north_answer),
        [ToolCallReady(ToolCall("read", "read_document_pages",
                                {"document": "South/labs/Guide.md", "first_page": 1})), Finish("tool_calls")],
        reply(south_answer),
    ]
    assert (await ask("What does Quartz require in North?")).status_code == 200
    found = json.loads(router.calls[1]["messages"][-1].content)
    assert {d["name"] for d in found["documents"]} == {"North/labs/Guide.md", "South/labs/Guide.md"}
    assert {p["text"] for p in found["passages"]} == {"Quartz requires a diagram.", "Quartz requires a trace."}
    assert (await ask("And in South?")).status_code == 200
    messages = router.calls[3]["messages"]
    assert any(m.role == "assistant" and "A diagram" in m.content for m in messages)
    read = json.loads(messages[-1].content)
    assert [d["name"] for d in read["documents"]] == ["South/labs/Guide.md"]
    assert [p["text"] for p in read["pages"]] == ["Quartz requires a trace."]
    await db_conn.execute("DELETE FROM project_members WHERE project_id=%s AND user_id=%s", (south, reader.user_id))
    assert (await ask("Read it again.")).status_code == 404
    rows = await (await db_conn.execute(
        "SELECT content, doc_context FROM chat_messages WHERE session_id='s-1' AND role='assistant'")).fetchall()
    assert len(rows) == 2
    expected = {north_answer: A1, south_answer: C}
    assert {answer for answer, _ in rows} == set(expected)
    for answer, saved in rows:
        sources = next(n["documents"] for n in saved["notes"] if n["kind"] == "sources")
        assert all(d["docId"] in {A1, C} for d in sources)
        assert [d["docId"] for d in sources if d["used"]] == [expected[answer]]
    assert len(router.calls) == 4
