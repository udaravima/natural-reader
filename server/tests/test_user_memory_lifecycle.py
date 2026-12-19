"""Unit and route tests for user memory pinning, inactive archive shelf,
in-place replacement, .env limits, and privacy-safe compaction.

Runs both inside the full pytest suite and standalone (`--noconftest`) without
needing a PostgreSQL server.
"""
from __future__ import annotations

import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport

from server.auth import deps
from server.chat.tools import ToolContext
from server.chat.tools import remember_about_user as mem_tool
from server.routers import user_memory as memory_router
from server.services import helper, user_memory


def test_env_limits_and_clamping():
    lim = user_memory.get_limits({
        "USER_MEMORY_MAX_NOTES": "12",
        "USER_MEMORY_NOTE_MAX_CHARS": "220",
        "USER_MEMORY_SCOPE_MAX_CHARS": "3000",
        "USER_MEMORY_ARCHIVED_MAX_NOTES": "40",
        "USER_MEMORY_SESSION_TTL_S": "600",
        "USER_MEMORY_CONSOLIDATE_TURNS": "6",
    })
    assert lim.max_notes == 12
    assert lim.note_max_chars == 220
    assert lim.scope_max_chars == 3000
    assert lim.archived_max_notes == 40
    assert lim.session_ttl_s == 600
    assert lim.consolidate_turns == 6

    # Out-of-range values fall back safely to defaults.
    clamped = user_memory.get_limits({
        "USER_MEMORY_MAX_NOTES": "999",
        "USER_MEMORY_NOTE_MAX_CHARS": "5",
        "USER_MEMORY_SCOPE_MAX_CHARS": "999999",
        "USER_MEMORY_ARCHIVED_MAX_NOTES": "-1",
    })
    assert clamped.max_notes == user_memory.MAX_NOTES_PER_SCOPE
    assert clamped.note_max_chars == user_memory.NOTE_MAX_CHARS
    assert clamped.scope_max_chars == user_memory.SCOPE_MAX_CHARS
    assert clamped.archived_max_notes == user_memory.ARCHIVED_MAX_NOTES


def test_normalize_scope_protects_pinned_and_archives_evicted():
    lim = user_memory.MemoryLimits(max_notes=3, note_max_chars=150, scope_max_chars=1200, archived_max_notes=5)

    # Pin #1 is the oldest note, but unpinned #2 is evicted first into archived.
    ns = user_memory.normalize_scope(
        ["Prefers plain English", "Topic A", "Topic B", "Topic C"],
        pinned=["Prefers plain English"],
        archived=["Older archived"],
        limits=lim,
    )
    assert ns.notes == ["Prefers plain English", "Topic B", "Topic C"]
    assert ns.pinned == ["Prefers plain English"]
    assert ns.evicted == ["Topic A"]
    assert ns.archived == ["Topic A", "Older archived"]

    # When every active slot is already pinned, a new unpinned note goes straight to archived.
    all_pinned = user_memory.normalize_scope(
        ["Rule 1", "Rule 2", "Rule 3", "AI extra note"],
        pinned=["Rule 1", "Rule 2", "Rule 3"],
        limits=lim,
    )
    assert all_pinned.notes == ["Rule 1", "Rule 2", "Rule 3"]
    assert all_pinned.evicted == ["AI extra note"]
    assert all_pinned.archived == ["AI extra note"]


def test_merge_preserving_pins_distinguishes_reworded_vs_dropped():
    existing = user_memory.ScopeRecord(
        notes=[
            "Prefers plain English",
            "Likes Python code examples",
            "Currently studying optics Chapter 3",
        ],
        pinned=["Prefers plain English"],
        archived=[],
        local_only=False,
    )
    # Suppose LLM forgot the pinned note, reworded the Python note, and dropped optics.
    final_notes, final_pins, next_archived = user_memory._merge_preserving_pins(
        existing,
        proposed=["Likes short Python code examples with diagrams"],
        llm_dropped=[],
    )
    assert "Prefers plain English" in final_notes
    assert final_pins == ["Prefers plain English"]
    # Reworded Python note must NOT clutter archived; dropped optics note MUST be preserved.
    assert "Currently studying optics Chapter 3" in next_archived
    assert "Likes Python code examples" not in next_archived


def test_match_replace_index():
    notes = ["Learning Python basics", "Prefers plain English", "Studying linear algebra"]
    assert user_memory._match_replace_index(notes, "learning python basics") == 0
    assert user_memory._match_replace_index(notes, "Python basics") == 0
    assert user_memory._match_replace_index(notes, "short") is None
    assert user_memory._match_replace_index(["Topic alpha one", "Topic alpha two"], "Topic alpha") is None


class _FakeMemoryConn:
    """Minimal in-memory stand-in for `users`, `chat_sessions`, and `user_memories`."""

    def __init__(self, user_id: str):
        self.user_id = user_id
        self.memory_enabled = True
        self.rows: dict[tuple[str, str], dict] = {}
        self.invalidated = 0

    async def execute(self, sql: str, params=()):
        q = " ".join(sql.split())
        if q.startswith("SELECT memory_enabled FROM users"):
            return _Cur([(self.memory_enabled,)])
        if q.startswith("UPDATE users SET memory_enabled"):
            self.memory_enabled = bool(params[0])
            return _Cur([])
        if q.startswith("UPDATE chat_sessions SET user_context_snapshot = NULL"):
            self.invalidated += 1
            return _Cur([])
        if q.startswith("SELECT notes, pinned_notes, archived_notes, local_only FROM user_memories"):
            _, kind, sid = params
            r = self.rows.get((kind, sid))
            if not r:
                return _Cur([])
            return _Cur([(list(r["notes"]), list(r["pinned"]), list(r["archived"]), r["local_only"])])
        if q.startswith("INSERT INTO user_memories"):
            _, kind, sid, notes_j, pinned_j, archived_j, rendered, local_only = params
            prev = self.rows.get((kind, sid))
            self.rows[(kind, sid)] = {
                "notes": list(notes_j.obj),
                "pinned": list(pinned_j.obj),
                "archived": list(archived_j.obj),
                "rendered": rendered,
                "local_only": (prev["local_only"] if prev else False) or bool(local_only),
                "updated_at": datetime.now(timezone.utc),
            }
            return _Cur([])
        if q.startswith("DELETE FROM user_memories"):
            if len(params) == 1:
                n = len(self.rows)
                self.rows.clear()
                return _Cur([], rowcount=n)
            if len(params) == 3:
                _, kind, sid = params
                existed = (kind, sid) in self.rows
                self.rows.pop((kind, sid), None)
                return _Cur([], rowcount=1 if existed else 0)
            return _Cur([], rowcount=0)
        if q.startswith("SELECT scope_kind, scope_id, notes, pinned_notes, archived_notes, local_only, updated_at"):
            out = []
            for (kind, sid), r in self.rows.items():
                out.append((kind, sid, list(r["notes"]), list(r["pinned"]), list(r["archived"]), r["local_only"], r["updated_at"]))
            return _Cur(out)
        raise AssertionError(f"Unhandled SQL in fake conn: {q}")


class _Cur:
    def __init__(self, rows, rowcount: int | None = None):
        self._rows = rows
        self.rowcount = len(rows) if rowcount is None else rowcount

    async def fetchone(self):
        return self._rows[0] if self._rows else None

    async def fetchall(self):
        return list(self._rows)


class _FakePool:
    def __init__(self, conn: _FakeMemoryConn):
        self._conn = conn

    @asynccontextmanager
    async def connection(self):
        yield self._conn


@pytest.mark.asyncio
async def test_remember_tool_replaces_pin_guard_overflow_and_compact_privacy(monkeypatch):
    uid = str(uuid.uuid4())
    conn = _FakeMemoryConn(uid)
    pool = _FakePool(conn)
    monkeypatch.setattr(user_memory, "get_pool", lambda: pool)
    monkeypatch.setattr(mem_tool, "get_pool", lambda: pool)
    monkeypatch.setenv("USER_MEMORY_MAX_NOTES", "3")

    # Seed one pinned note and two unpinned notes.
    await user_memory.replace_scope_state(
        conn, user_id=uid, scope_kind="global", scope_id="",
        notes=["Prefers plain English", "Learning Python basics", "Studying vectors"],
        pinned=["Prefers plain English"],
    )

    # 1. `replaces` updates an unpinned note in place without overflowing.
    ctx = ToolContext(uid, None, mode="guide", personalize=True, model="")
    r1 = await mem_tool.TOOL.execute(
        {"note": "Comfortable with Python basics; learning async", "replaces": "Learning Python basics"},
        ctx,
    )
    assert r1["saved"] is True and r1["replaced"] == "Learning Python basics"
    assert "archived" not in r1
    assert conn.rows[("global", "")]["notes"] == [
        "Prefers plain English",
        "Comfortable with Python basics; learning async",
        "Studying vectors",
    ]

    # 2. `replaces` refuses to overwrite a user-pinned note; overflows oldest unpinned to archived instead.
    r2 = await mem_tool.TOOL.execute(
        {"note": "Prefers academic jargon", "replaces": "Prefers plain English"},
        ctx,
    )
    assert r2["saved"] is True
    assert "pinned" in r2["message"].lower()
    assert "Prefers plain English" in conn.rows[("global", "")]["notes"]
    assert r2["archived"] == ["Comfortable with Python basics; learning async"]
    assert "Comfortable with Python basics; learning async" in conn.rows[("global", "")]["archived"]

    # 3. Writing from a local model flags `local_only=True`, blocking cloud compaction in Settings.
    async def fake_is_local(_conn, model_id):
        return model_id.startswith("ollama:")

    async def fake_cloud_helper(_conn, env=None):
        return helper.HelperConfig(model="openrouter:cloud", timeout_s=5.0, input_chars=6000, num_ctx=None, local=False)

    async def fake_over_budget(_conn, _uid):
        return False

    monkeypatch.setattr(helper, "chat_model_is_local", fake_is_local)
    monkeypatch.setattr(helper, "load_config", fake_cloud_helper)
    monkeypatch.setattr(helper, "over_budget", fake_over_budget)
    monkeypatch.setattr(user_memory, "schedule_scope_compaction", lambda *a, **kw: False)

    local_ctx = ToolContext(uid, None, mode="guide", personalize=True, model="ollama:llama3")
    await mem_tool.TOOL.execute({"note": "Likes step-by-step proofs"}, local_ctx)
    assert conn.rows[("global", "")]["local_only"] is True

    app = FastAPI()

    async def _conn_override():
        yield conn

    app.dependency_overrides[deps.get_conn] = _conn_override
    app.dependency_overrides[deps.get_current_user] = lambda: deps.Principal(
        user_id=uid, email="alice@example.com", role="member", capabilities=frozenset({"chat"}),
    )
    app.include_router(memory_router.router)

    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as client:
        listed = (await client.get("/v1/me/memory")).json()
        assert listed["globalLocalOnly"] is True
        assert listed["globalCanCompact"] is False
        assert listed["globalPinned"] == ["Prefers plain English"]
        assert len(listed["globalArchived"]) >= 1

        # Cloud helper must be refused with 409 local_only.
        refused = await client.post("/v1/me/memory/compact", json={"scopeKind": "global", "scopeId": ""})
        assert refused.status_code == 409

        # Switching to a local helper allows compaction and preserves pinned notes!
        async def fake_local_helper(_conn, env=None):
            return helper.HelperConfig(model="ollama:helper", timeout_s=5.0, input_chars=6000, num_ctx=8192, local=True)

        async def fake_ask(_cfg, _sys, _prompt, **kw):
            return '{"notes": ["Likes step-by-step proofs with clear steps"], "dropped": ["Prefers academic jargon"]}'

        monkeypatch.setattr(helper, "load_config", fake_local_helper)
        monkeypatch.setattr(helper, "ask", fake_ask)

        compacted = await client.post("/v1/me/memory/compact", json={"scopeKind": "global", "scopeId": ""})
        assert compacted.status_code == 200
        body = compacted.json()
        assert body["compacted"] is True
        assert "Prefers plain English" in body["global"]
        assert "Likes step-by-step proofs with clear steps" in body["global"]
        assert "Prefers academic jargon" in body["globalArchived"]
