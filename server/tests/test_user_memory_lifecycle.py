"""Unit and route tests for user memory pinning, inactive archive shelf,
in-place replacement, .env limits, per-note local marks, and privacy-safe compaction.

The tests on the in-memory fake connection need no PostgreSQL server; the ones taking
`db_conn` run the real SQL against the test database (migration 046 included).
"""
from __future__ import annotations

import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport
from psycopg.types.json import Jsonb

from server.auth import deps
from server.chat.tools import ToolContext
from server.chat.tools import remember_about_user as mem_tool
from server.routers import user_memory as memory_router
from server.services import helper, user_memory
from server.tests.chat_harness import member, shim_pool

SQL_046 = Path(user_memory.__file__).resolve().parents[1] / "sql" / "046_user_memory_local_notes.sql"


def test_env_limits_out_of_range_fall_back_to_defaults():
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


def test_normalize_scope_keeps_local_marks_through_archive():
    # The mark is keyed by casefold and spelled as the note is: "A" marks "a".
    pushed = user_memory.normalize_scope(["a", "b", "c"], local=["A"], limits=user_memory.MemoryLimits(max_notes=2))
    assert pushed.notes == ["b", "c"]
    assert pushed.archived == ["a"]
    assert pushed.local == ["a"]

    # Restored from Inactive to active, the note keeps its mark.
    restored = user_memory.normalize_scope(["b", "c", "a"], archived=[], local=["a"])
    assert restored.notes == ["b", "c", "a"]
    assert restored.archived == []
    assert restored.local == ["a"]

    # A mark for text that is no longer on the card is dropped.
    assert user_memory.normalize_scope(["b"], local=["a"]).local == []


def test_merge_preserving_pins_distinguishes_reworded_vs_dropped():
    existing = user_memory.ScopeRecord(
        notes=[
            "Prefers plain English",
            "Likes Python code examples",
            "Currently studying optics Chapter 3",
        ],
        pinned=["Prefers plain English"],
        archived=[],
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

    @asynccontextmanager
    async def transaction(self):
        yield self

    async def execute(self, sql: str, params=()):
        q = " ".join(sql.split())
        if q.startswith("SELECT pg_advisory_xact_lock"):
            return _Cur([])
        if q.startswith("SELECT memory_enabled FROM users"):
            return _Cur([(self.memory_enabled,)])
        if q.startswith("UPDATE users SET memory_enabled"):
            self.memory_enabled = bool(params[0])
            return _Cur([])
        if q.startswith("UPDATE chat_sessions SET user_context_snapshot = NULL"):
            self.invalidated += 1
            return _Cur([])
        if q.startswith("SELECT notes, pinned_notes, archived_notes, local_notes, local_only FROM user_memories"):
            _, kind, sid = params
            r = self.rows.get((kind, sid))
            if not r:
                return _Cur([])
            return _Cur([(list(r["notes"]), list(r["pinned"]), list(r["archived"]), list(r["local"]),
                          r["local_only"])])
        if q.startswith("INSERT INTO user_memories"):
            _, kind, sid, notes_j, pinned_j, archived_j, local_j, rendered, local_only = params
            self.rows[(kind, sid)] = {
                "notes": list(notes_j.obj),
                "pinned": list(pinned_j.obj),
                "archived": list(archived_j.obj),
                "local": list(local_j.obj),
                "rendered": rendered,
                "local_only": bool(local_only),   # written as bool(local_notes), never ORed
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
        if q.startswith("SELECT scope_kind, scope_id, notes, pinned_notes, archived_notes, local_notes, local_only, "
                        "updated_at"):
            out = []
            for (kind, sid), r in self.rows.items():
                out.append((kind, sid, list(r["notes"]), list(r["pinned"]), list(r["archived"]), list(r["local"]),
                            r["local_only"], r["updated_at"]))
            return _Cur(out)
        if q.startswith("SELECT id::text, name, description") and "FROM assistant_profiles" in q:
            return _Cur([])
        if q.startswith("SELECT DISTINCT p.id::text, p.name FROM projects"):
            return _Cur([])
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
    async def early_is_local(_conn, model_id):
        return model_id.startswith("ollama:")

    monkeypatch.setattr(helper, "chat_model_is_local", early_is_local)
    ctx = ToolContext(uid, None, mode="guide", personalize=True, model="openrouter:m")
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
    # A second local note pushes the cloud-OK "Prefers academic jargon" to Inactive, unmarked.
    await mem_tool.TOOL.execute({"note": "Wants proofs checked line by line"}, local_ctx)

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
        # Only the notes the local model wrote are marked.
        assert listed["globalLocal"] == ["Likes step-by-step proofs", "Wants proofs checked line by line"]
        # The only compactable notes are local and the helper is cloud.
        assert listed["globalCanCompact"] is False
        assert listed["globalPinned"] == ["Prefers plain English"]
        assert len(listed["globalArchived"]) >= 1

        # Cloud helper must be refused with 409 local_only: the local notes need a local helper, and the
        # cloud-OK part (one pinned note) has nothing to compact.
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
        # Only the local partition was compacted: its merge is local, and the local note it dropped keeps its
        # mark on the Inactive list. The typed pinned note and the archived cloud note stay unmarked.
        assert body["globalLocal"] == ["Likes step-by-step proofs with clear steps", "Wants proofs checked line by line"]


# ---- Per-note local marks (migration 046), on the real schema ----

TYPED = "Prefers metric units"
LEARNED_LOCALLY = "Studies for the bar exam"


async def _global_record(conn, user_id: str) -> user_memory.ScopeRecord:
    return await user_memory.get_scope_record(conn, user_id, "global")


async def _metric_card(conn, sub: str = "alice"):
    """A typed note, then a local chat's write that adds one new note."""
    person = await member(conn, sub)
    await user_memory.replace_scope_state(conn, user_id=person.user_id, scope_kind="global", notes=[TYPED])
    await user_memory.replace_scope_state(
        conn, user_id=person.user_id, scope_kind="global",
        notes=[TYPED, LEARNED_LOCALLY], mark_local_only=True,
    )
    return person


async def test_local_write_marks_only_new_text(db_conn):
    alice = await _metric_card(db_conn)
    record = await _global_record(db_conn, alice.user_id)
    assert record.local == [LEARNED_LOCALLY]
    assert record.local_only is True
    # Older readers still see the card flag, written as bool(local_notes).
    cur = await db_conn.execute(
        "SELECT local_only FROM user_memories WHERE user_id = %s AND scope_kind = 'global'", (alice.user_id,),
    )
    assert (await cur.fetchone())[0] is True


async def test_compose_hides_local_notes_from_cloud_turns(db_conn):
    alice = await _metric_card(db_conn)
    cloud = await user_memory.compose_user_context(db_conn, user_id=alice.user_id, include_local=False)
    assert "metric" in cloud
    assert "bar exam" not in cloud
    # The default is the cloud-safe one.
    assert await user_memory.compose_user_context(db_conn, user_id=alice.user_id) == cloud
    local = await user_memory.compose_user_context(db_conn, user_id=alice.user_id, include_local=True)
    assert "metric" in local
    assert "bar exam" in local

    # The active card's local notes are hidden the same way.
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="profile", scope_id="tutor-1",
        notes=["Finished torts chapter 2"], mark_local_only=True,
    )
    assert "torts" not in await user_memory.compose_user_context(db_conn, user_id=alice.user_id, profile_id="tutor-1")
    assert "torts" in await user_memory.compose_user_context(
        db_conn, user_id=alice.user_id, profile_id="tutor-1", include_local=True,
    )

    # A card whose notes are all local gives a cloud turn no header at all.
    bob = await member(db_conn, "bob")
    await user_memory.replace_scope_state(
        db_conn, user_id=bob.user_id, scope_kind="global", notes=[LEARNED_LOCALLY], mark_local_only=True,
    )
    assert "Person's preferences" not in await user_memory.compose_user_context(db_conn, user_id=bob.user_id)
    assert "Person's preferences" in await user_memory.compose_user_context(
        db_conn, user_id=bob.user_id, include_local=True,
    )


async def test_snapshot_rebuilt_when_chat_switches_to_cloud(db_conn):
    alice = await _metric_card(db_conn)
    now = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc)
    await db_conn.execute(
        "INSERT INTO chat_sessions (id, title, model, user_id, updated_at) "
        "VALUES ('s-switch', 'Study', 'ollama:m', %s, %s)",
        (alice.user_id, now),
    )

    async def load(chat_is_local: bool) -> str:
        return await user_memory.load_session_user_context(
            db_conn, session_id="s-switch", user_id=alice.user_id, chat_is_local=chat_is_local, now=now,
        )

    async def stored_local():
        cur = await db_conn.execute("SELECT user_context_local FROM chat_sessions WHERE id = 's-switch'")
        return (await cur.fetchone())[0]

    assert "bar exam" in await load(True)
    assert await stored_local() is True

    # Same session, same minute, now on a cloud model: the local snapshot is not reused.
    cloud_snap = await load(False)
    assert "metric" in cloud_snap
    assert "bar exam" not in cloud_snap
    assert await stored_local() is False

    # Same locality inside the TTL: the stored snapshot is reused, even though the card changed.
    await user_memory.upsert_note(db_conn, user_id=alice.user_id, note="Likes short quizzes")
    assert await load(False) == cloud_snap

    # A snapshot stored before 046 has no locality (NULL): it never matches, so it is rebuilt.
    await db_conn.execute(
        "UPDATE chat_sessions SET user_context_snapshot = %s, user_context_local = NULL WHERE id = 's-switch'",
        ("- " + LEARNED_LOCALLY,),
    )
    rebuilt = await load(False)
    assert "bar exam" not in rebuilt
    assert "short quizzes" in rebuilt
    assert await stored_local() is False


async def test_migration_046_backfills_local_only_cards(db_conn):
    alice = await member(db_conn, "alice")
    # A card as 045 left it: flagged local, no per-note marks.
    await db_conn.execute(
        "INSERT INTO user_memories (user_id, scope_kind, scope_id, notes, archived_notes, rendered, local_only, local_notes) "
        "VALUES (%s, 'global', '', %s, %s, '- x', TRUE, '[]'::jsonb)",
        (alice.user_id, Jsonb(["x"]), Jsonb(["y"])),
    )
    backfill = next(line for line in SQL_046.read_text().splitlines() if line.startswith("UPDATE user_memories"))
    await db_conn.execute(backfill)

    record = await _global_record(db_conn, alice.user_id)
    assert record.local == ["x", "y"]
    assert record.local_only is True
    # Every note on it, active or inactive, is hidden from cloud turns.
    assert await user_memory.compose_user_context(db_conn, user_id=alice.user_id) == ""


async def test_settings_put_local_list_releases_one_note(db_conn):
    alice = await member(db_conn, "alice")
    first, second = LEARNED_LOCALLY, "Reads case law at night"
    notes = [first, second]
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global", notes=notes, mark_local_only=True,
    )
    assert (await _global_record(db_conn, alice.user_id)).local == notes

    # local=None (a Settings save that doesn't send marks) keeps them.
    await user_memory.replace_scope_state(db_conn, user_id=alice.user_id, scope_kind="global", notes=notes, local=None)
    assert (await _global_record(db_conn, alice.user_id)).local == notes

    # A list replaces them: releasing one note leaves the other marked.
    await user_memory.replace_scope_state(db_conn, user_id=alice.user_id, scope_kind="global", notes=notes, local=[first])
    record = await _global_record(db_conn, alice.user_id)
    assert record.local == [first]
    assert record.local_only is True

    # Releasing the last one clears the card flag too.
    await user_memory.replace_scope_state(db_conn, user_id=alice.user_id, scope_kind="global", notes=notes, local=[])
    record = await _global_record(db_conn, alice.user_id)
    assert record.local == []
    assert record.local_only is False


async def test_upsert_match_local_and_local_keys(db_conn):
    alice = await member(db_conn, "alice")
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global",
        notes=["Studies contract law at night"], mark_local_only=True,
    )
    # A cloud turn's `replaces` must not land on a local note: the new note is added instead.
    res = await user_memory.upsert_note_detailed(
        db_conn, user_id=alice.user_id, note="Studies contract law on weekends",
        replaces="contract law", match_local=False,
    )
    assert res.replaced is None
    assert res.notes == ["Studies contract law at night", "Studies contract law on weekends"]
    assert res.local_keys == frozenset({"studies contract law at night"})
    record = await _global_record(db_conn, alice.user_id)
    assert record.local == ["Studies contract law at night"]

    # The default still matches local notes (a local turn may reword its own note); the old key stays in local_keys.
    res = await user_memory.upsert_note_detailed(
        db_conn, user_id=alice.user_id, note="Studies contract law at dawn",
        replaces="contract law at night", mark_local_only=True,
    )
    assert res.replaced == "Studies contract law at night"
    assert {"studies contract law at night", "studies contract law at dawn"} <= res.local_keys
    assert (await _global_record(db_conn, alice.user_id)).local == ["Studies contract law at dawn"]


# ---- Background review (consolidate_session) and local notes ----

CLOUD_HELPER = helper.HelperConfig(model="openrouter:cloud-helper", timeout_s=5.0, input_chars=6000, num_ctx=None, local=False)
LOCAL_HELPER = helper.HelperConfig(model="ollama:local-helper", timeout_s=5.0, input_chars=6000, num_ctx=8192, local=True)
TYPED_REWORDED = "Prefers metric units and SI notation"
NEW_NOTE = "Wants worked examples before theory"


async def _review_setup(conn, monkeypatch, *, chat_model: str, reply: str) -> tuple[str, list[tuple[str, str]]]:
    """A global card with typed note TYPED and local note LEARNED_LOCALLY, a two-turn session on `chat_model`, and a
    patched helper that records (model, prompt) and returns `reply`. The configured helper is the cloud one."""
    shim_pool(monkeypatch, conn, user_memory, helper)
    alice = await _metric_card(conn)
    asked: list[tuple[str, str]] = []

    async def fake_load_config(_conn, env=None):
        return CLOUD_HELPER

    async def fake_is_local(_conn, model_id):
        return not model_id or model_id.startswith("ollama:")

    async def fake_config_for(_conn, model_id, env=None):
        return LOCAL_HELPER

    async def fake_ask(cfg, _system, user_prompt, **kw):
        asked.append((cfg.model, user_prompt))
        return reply

    async def fake_over_budget(_conn, _uid):
        return False

    monkeypatch.setattr(helper, "load_config", fake_load_config)
    monkeypatch.setattr(helper, "chat_model_is_local", fake_is_local)
    monkeypatch.setattr(helper, "config_for", fake_config_for)
    monkeypatch.setattr(helper, "ask", fake_ask)
    monkeypatch.setattr(helper, "over_budget", fake_over_budget)

    await conn.execute(
        "INSERT INTO chat_sessions (id, title, model, user_id) VALUES ('s-review', 'Study', %s, %s)",
        (chat_model, alice.user_id),
    )
    await conn.execute(
        "INSERT INTO chat_messages (id, session_id, role, content, timestamp, status, model) VALUES "
        "('rv-u1', 's-review', 'user', 'Please show me worked examples before the theory, in SI units.', 1, 'complete', %s),"
        "('rv-a1', 's-review', 'assistant', 'Sure: here is a worked example in SI units first.', 2, 'complete', %s)",
        (chat_model, chat_model),
    )
    return alice.user_id, asked


CLOUD_REPLY = '{"global": ["%s", "%s"], "scoped": []}' % (TYPED_REWORDED, NEW_NOTE)


async def test_cloud_review_never_sees_local_notes(db_conn, monkeypatch):
    uid, asked = await _review_setup(db_conn, monkeypatch, chat_model="openrouter:cloud-chat", reply=CLOUD_REPLY)
    assert await user_memory.consolidate_session("s-review", uid, "openrouter:cloud-chat") is True

    assert len(asked) == 1
    prompt = asked[0][1]
    assert TYPED in prompt
    assert "bar exam" not in prompt

    record = await _global_record(db_conn, uid)
    # The local note is carried through untouched and stays marked; the review's output is cloud-OK.
    assert LEARNED_LOCALLY in record.notes
    assert TYPED_REWORDED in record.notes
    assert NEW_NOTE in record.notes
    assert record.local == [LEARNED_LOCALLY]
    # A reworded note is not "dropped": nothing lands on the Inactive list.
    assert record.archived == []


async def test_cloud_review_runs_on_cloud_helper_when_card_has_local_notes(db_conn, monkeypatch):
    uid, asked = await _review_setup(db_conn, monkeypatch, chat_model="openrouter:cloud-chat", reply=CLOUD_REPLY)
    assert (await _global_record(db_conn, uid)).local_only is True
    # Nothing local is sent, so the card's local note no longer forces a local helper.
    assert await user_memory.consolidate_session("s-review", uid, "openrouter:cloud-chat") is True
    assert [model for model, _ in asked] == [CLOUD_HELPER.model]


async def test_local_review_still_marks_new_notes_local(db_conn, monkeypatch):
    reply = '{"global": ["%s", "%s", "%s"], "scoped": []}' % (TYPED, LEARNED_LOCALLY, NEW_NOTE)
    uid, asked = await _review_setup(db_conn, monkeypatch, chat_model="ollama:local-chat", reply=reply)
    assert await user_memory.consolidate_session("s-review", uid, "ollama:local-chat") is True

    # A local chat's review runs on a local model and sees every note.
    assert [model for model, _ in asked] == [LOCAL_HELPER.model]
    assert "bar exam" in asked[0][1]
    record = await _global_record(db_conn, uid)
    assert record.local == [LEARNED_LOCALLY, NEW_NOTE]


async def test_cloud_review_overflow_archives_merged_notes_before_local_ones(db_conn, monkeypatch):
    reply = '{"global": ["Topic alpha", "Topic beta", "Topic gamma"], "scoped": []}'
    uid, _ = await _review_setup(db_conn, monkeypatch, chat_model="openrouter:cloud-chat", reply=reply)
    monkeypatch.setenv("USER_MEMORY_MAX_NOTES", "3")
    assert await user_memory.consolidate_session("s-review", uid, "openrouter:cloud-chat") is True

    record = await _global_record(db_conn, uid)
    # Four notes for three slots: the merged note goes to Inactive, the carried local note stays active.
    assert record.notes == ["Topic beta", "Topic gamma", LEARNED_LOCALLY]
    assert record.archived == ["Topic alpha", TYPED]
    assert record.local == [LEARNED_LOCALLY]


async def test_cloud_review_skips_write_when_card_changed_during_helper_call(db_conn, monkeypatch):
    uid, asked = await _review_setup(db_conn, monkeypatch, chat_model="openrouter:cloud-chat", reply=CLOUD_REPLY)

    async def racing_ask(cfg, _system, user_prompt, **kw):
        asked.append((cfg.model, user_prompt))
        # While the helper thinks, the person deletes the local note in Settings.
        await user_memory.replace_scope_state(db_conn, user_id=uid, scope_kind="global", notes=[TYPED])
        return CLOUD_REPLY

    monkeypatch.setattr(helper, "ask", racing_ask)
    assert await user_memory.consolidate_session("s-review", uid, "openrouter:cloud-chat") is False
    assert len(asked) == 1
    record = await _global_record(db_conn, uid)
    # The review's write is skipped: the deleted local note is not written back (unmarked), and the card is
    # exactly what the concurrent write left.
    assert LEARNED_LOCALLY not in record.notes
    assert record == user_memory.ScopeRecord(notes=[TYPED], pinned=[], archived=[], local=[])


# ---- Compact runs per partition: cloud-OK notes and local notes never meet in one helper call ----

TYPED_2 = "Wants SI notation"
TYPED_MERGED = "Prefers metric units and SI notation"
LOCAL_2 = "Reviews torts every evening"
LOCAL_MERGED = "Studies for the bar exam and torts each evening"


async def _compact_setup(conn, monkeypatch, *, helper_cfg, reply_for, with_local: bool = True):
    """A global card with typed TYPED, TYPED_2 (and local LEARNED_LOCALLY, LOCAL_2), a configured helper, and a patched
    helper call that records (model, prompt) and answers `reply_for(prompt)`."""
    shim_pool(monkeypatch, conn, user_memory, helper)
    alice = await member(conn, "alice")
    typed = [TYPED, TYPED_2]
    await user_memory.replace_scope_state(conn, user_id=alice.user_id, scope_kind="global", notes=typed)
    if with_local:
        await user_memory.replace_scope_state(
            conn, user_id=alice.user_id, scope_kind="global",
            notes=[*typed, LEARNED_LOCALLY, LOCAL_2], mark_local_only=True,
        )
    asked: list[tuple[str, str]] = []

    async def fake_load_config(_conn, env=None):
        return helper_cfg

    async def fake_ask(cfg, _system, user_prompt, **kw):
        asked.append((cfg.model, user_prompt))
        return reply_for(user_prompt)

    async def fake_over_budget(_conn, _uid):
        return False

    monkeypatch.setattr(helper, "load_config", fake_load_config)
    monkeypatch.setattr(helper, "ask", fake_ask)
    monkeypatch.setattr(helper, "over_budget", fake_over_budget)
    return alice.user_id, asked


def _compact_reply(prompt: str) -> str:
    merged = LOCAL_MERGED if "bar exam" in prompt else TYPED_MERGED
    return '{"notes": ["%s"], "dropped": []}' % merged


async def test_compact_partitions_local_and_cloud_notes(db_conn, monkeypatch):
    uid, asked = await _compact_setup(db_conn, monkeypatch, helper_cfg=CLOUD_HELPER, reply_for=_compact_reply)
    # Settings offers Compact on this card: its two typed notes can go to the cloud helper.
    assert (await user_memory.list_memories(db_conn, uid))["globalCanCompact"] is True
    # The local notes are left as they are: the helper is a cloud one, so the response says so.
    assert await user_memory.compact_scope(uid, "global") == (True, "local_skipped")

    # Only the cloud-OK notes went to the cloud helper.
    assert len(asked) == 1
    model, prompt = asked[0]
    assert model == CLOUD_HELPER.model
    assert "metric" in prompt
    assert "bar exam" not in prompt
    assert "torts" not in prompt

    record = await _global_record(db_conn, uid)
    # The typed notes were merged, unmarked; the local notes are untouched and still local.
    assert record.notes == [TYPED_MERGED, LEARNED_LOCALLY, LOCAL_2]
    assert record.local == [LEARNED_LOCALLY, LOCAL_2]


async def test_compact_local_partition_marks_output_local(db_conn, monkeypatch):
    uid, asked = await _compact_setup(db_conn, monkeypatch, helper_cfg=LOCAL_HELPER, reply_for=_compact_reply)
    assert await user_memory.compact_scope(uid, "global") == (True, "ok")

    # Two helper calls, one per partition; no call saw both kinds.
    assert len(asked) == 2
    assert not any("metric" in prompt and "bar exam" in prompt for _, prompt in asked)

    record = await _global_record(db_conn, uid)
    assert record.notes == [TYPED_MERGED, LOCAL_MERGED]
    assert record.local == [LOCAL_MERGED]


async def test_compact_skips_write_when_card_changed_during_helper_call(db_conn, monkeypatch):
    uid, asked = await _compact_setup(
        db_conn, monkeypatch, helper_cfg=CLOUD_HELPER, reply_for=_compact_reply, with_local=False,
    )

    async def racing_ask(cfg, _system, user_prompt, **kw):
        asked.append((cfg.model, user_prompt))
        # While the helper thinks, the person deletes one note in Settings.
        await user_memory.replace_scope_state(db_conn, user_id=uid, scope_kind="global", notes=[TYPED])
        return _compact_reply(user_prompt)

    monkeypatch.setattr(helper, "ask", racing_ask)
    assert await user_memory.compact_scope(uid, "global") == (False, "changed")
    assert len(asked) == 1
    assert await _global_record(db_conn, uid) == user_memory.ScopeRecord(notes=[TYPED], pinned=[], archived=[], local=[])


# ---- Mark rules at the edges ----

async def test_local_write_restoring_cloud_ok_inactive_note_stays_unmarked(db_conn):
    alice = await member(db_conn, "alice")
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global", notes=["Prefers plain English"], archived=[TYPED],
    )
    # A local chat's write brings the typed Inactive note back word for word: it is an existing cloud-OK note.
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global",
        notes=["Prefers plain English", TYPED], archived=[], mark_local_only=True,
    )
    record = await _global_record(db_conn, alice.user_id)
    assert record.notes == ["Prefers plain English", TYPED]
    assert record.local == []


async def test_cloud_write_matching_local_note_text_keeps_mark(db_conn):
    alice = await member(db_conn, "alice")
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global", notes=[LEARNED_LOCALLY], mark_local_only=True,
    )
    # A cloud-side write of the same text in another case is the same note (casefold key): the mark stays.
    recased = "studies for the BAR EXAM"
    await user_memory.replace_scope_state(db_conn, user_id=alice.user_id, scope_kind="global", notes=[recased])
    record = await _global_record(db_conn, alice.user_id)
    assert record.notes == [recased]
    assert record.local == [recased]
    assert record.local_only is True


# ---- the remember tool in a cloud turn never reads or echoes local notes ----

def _cloud_ctx(uid, **kw):
    return ToolContext(uid, None, mode="guide", personalize=True, model="openrouter:m", **kw)


async def _run_remember(ctx, args):
    return await mem_tool.TOOL.execute(args, ctx)


def _patch_locality(monkeypatch, value):
    async def fake(_conn, _model):
        if isinstance(value, Exception):
            raise value
        return value
    monkeypatch.setattr(helper, "chat_model_is_local", fake)


async def test_remember_in_cloud_turn_does_not_replace_local_note(db_conn, monkeypatch):
    shim_pool(monkeypatch, db_conn, mem_tool, user_memory)
    _patch_locality(monkeypatch, False)
    alice = await member(db_conn, "alice")
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global", notes=[LEARNED_LOCALLY], mark_local_only=True,
    )
    result = await _run_remember(_cloud_ctx(alice.user_id), {
        "note": "Studies for the bar exam in May", "replaces": LEARNED_LOCALLY,
    })
    assert result["saved"] is True
    assert "replaced" not in result
    record = await _global_record(db_conn, alice.user_id)
    assert record.notes == [LEARNED_LOCALLY, "Studies for the bar exam in May"]
    assert record.local == [LEARNED_LOCALLY]


async def test_remember_in_cloud_turn_hides_evicted_local_notes(db_conn, monkeypatch):
    shim_pool(monkeypatch, db_conn, mem_tool, user_memory)
    _patch_locality(monkeypatch, False)
    alice = await member(db_conn, "alice")
    cloud_ok = ["Prefers plain English", "Wants SI units"]
    # The cloud-OK notes are written first, in a non-local write; then a local chat adds one note. Only it is marked.
    await user_memory.replace_scope_state(db_conn, user_id=alice.user_id, scope_kind="global", notes=cloud_ok)
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global", notes=[LEARNED_LOCALLY, *cloud_ok], mark_local_only=True,
    )
    assert (await _global_record(db_conn, alice.user_id)).local == [LEARNED_LOCALLY]
    # The operator then lowers the cap to 2: one more note pushes out two (the local one and the first typed one).
    monkeypatch.setenv("USER_MEMORY_MAX_NOTES", "2")
    result = await _run_remember(_cloud_ctx(alice.user_id), {"note": "Likes worked examples"})
    assert LEARNED_LOCALLY not in str(result)
    assert result["archived"] == [cloud_ok[0]]
    assert result["hiddenLocalNotes"] == 1
    after = await _global_record(db_conn, alice.user_id)
    assert LEARNED_LOCALLY in after.archived
    assert cloud_ok[0] in after.archived


@pytest.mark.parametrize("how", ["raises", "empty"])
async def test_remember_marks_local_when_locality_unknown(db_conn, monkeypatch, how):
    shim_pool(monkeypatch, db_conn, mem_tool, user_memory)
    _patch_locality(monkeypatch, RuntimeError("router down") if how == "raises" else False)
    alice = await member(db_conn, "alice")
    ctx = _cloud_ctx(alice.user_id)
    if how == "empty":
        ctx = ToolContext(alice.user_id, None, mode="guide", personalize=True, model="")
    result = await _run_remember(ctx, {"note": "Works night shifts"})
    assert result["saved"] is True
    record = await _global_record(db_conn, alice.user_id)
    assert record.local == ["Works night shifts"]


# ---- Settings: card names, adaptive profiles, releasing marks ----

async def test_list_memories_names_cards_without_leaking(db_conn):
    from server.services import profile_library
    from server.tests.seed import make_project

    alice = await member(db_conn, "alice")
    await profile_library.create_profile(
        db_conn, name="Librarian", description="d", text="t", updated_by=None)   # the default, never adaptive
    pid = await make_project(db_conn, alice.user_id, "Thesis")
    live = await profile_library.create_profile(
        db_conn, name="Tutor", description="d", text="t", updated_by=None, personalize=True)
    off = await profile_library.create_profile(
        db_conn, name="Quiet", description="d", text="t", updated_by=None, personalize=True)
    await db_conn.execute("UPDATE assistant_profiles SET enabled = FALSE WHERE id = %s", (off.id,))
    gone_id = str(uuid.uuid4())
    for kind, sid in (("project", pid), ("profile", live.id), ("profile", off.id), ("profile", gone_id)):
        await user_memory.replace_scope_state(
            db_conn, user_id=alice.user_id, scope_kind=kind, scope_id=sid, notes=["A note"])

    def by_id(listed):
        return {s["scopeId"]: s for s in listed["scopes"]}

    cards = by_id(await user_memory.list_memories(db_conn, alice.user_id))
    assert (cards[pid]["scopeName"], cards[pid]["scopeAvailable"]) == ("Thesis", True)
    assert (cards[live.id]["scopeName"], cards[live.id]["scopeAvailable"]) == ("Tutor", True)
    assert (cards[off.id]["scopeName"], cards[off.id]["scopeAvailable"]) == ("Quiet", False)
    assert (cards[gone_id]["scopeName"], cards[gone_id]["scopeAvailable"]) == (None, False)

    # Leaving the project (deleting the person's membership row) takes the name away.
    await db_conn.execute("DELETE FROM project_members WHERE project_id = %s AND user_id = %s", (pid, alice.user_id))
    cards = by_id(await user_memory.list_memories(db_conn, alice.user_id))
    assert (cards[pid]["scopeName"], cards[pid]["scopeAvailable"]) == (None, False)
    # The project is renamed after the person left: the new name never reaches them.
    await db_conn.execute("UPDATE projects SET name = 'Secret rename' WHERE id = %s", (pid,))
    assert "Secret rename" not in str(await user_memory.list_memories(db_conn, alice.user_id))


async def test_list_memories_adaptive_profiles(db_conn):
    from server.services import profile_library

    alice = await member(db_conn, "alice")
    await profile_library.create_profile(
        db_conn, name="Librarian", description="d", text="t", updated_by=None)   # the default, never adaptive
    assert (await user_memory.list_memories(db_conn, alice.user_id))["adaptiveProfiles"] == []
    made = await profile_library.create_profile(
        db_conn, name="Tutor", description="d", text="t", updated_by=None, personalize=True)
    await profile_library.create_profile(
        db_conn, name="Plain", description="d", text="t", updated_by=None, personalize=False)
    assert (await user_memory.list_memories(db_conn, alice.user_id))["adaptiveProfiles"] == [
        {"id": made.id, "name": "Tutor"}]
    await db_conn.execute("UPDATE assistant_profiles SET enabled = FALSE WHERE id = %s", (made.id,))
    assert (await user_memory.list_memories(db_conn, alice.user_id))["adaptiveProfiles"] == []


async def test_put_notes_accepts_local_list(db_conn):
    alice = await member(db_conn, "alice")
    notes = [TYPED, LEARNED_LOCALLY]
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global", notes=notes, mark_local_only=True)
    app = FastAPI()

    async def _conn_override():
        yield db_conn

    app.dependency_overrides[deps.get_conn] = _conn_override
    app.dependency_overrides[deps.get_current_user] = lambda: alice
    app.include_router(memory_router.router)
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as client:
        omitted = await client.put("/v1/me/memory/notes", json={"scopeKind": "global", "notes": notes})
        assert omitted.json()["globalLocal"] == notes
        released = await client.put("/v1/me/memory/notes", json={"scopeKind": "global", "notes": notes, "local": []})
        assert released.status_code == 200
        assert released.json()["globalLocal"] == []
        assert released.json()["globalLocalOnly"] is False


# ---- Compact fixes carried over from the Task 1 review ----

def test_can_compact_counts_per_partition():
    can = user_memory._can_compact
    # Two typed notes and a cloud helper: yes. One typed + one local, any helper: no part has two notes.
    assert can(["a", "b"], [], [], True, False) is True
    assert can(["a", "b"], [], ["b"], True, True) is False
    assert can(["a", "b"], [], ["b"], True, False) is False
    # Two local notes need a local helper.
    assert can(["a", "b"], [], ["a", "b"], True, False) is False
    assert can(["a", "b"], [], ["a", "b"], True, True) is True
    # Pinned notes don't count; no helper at all means no.
    assert can(["a", "b", "c"], ["a"], ["c"], True, True) is False
    assert can(["a", "b"], [], [], False, False) is False


async def test_compact_keeps_overlong_typed_note_after_limit_lowered(db_conn, monkeypatch):
    long_a = "Prefers answers that start with a short summary and then walk through each step slowly"
    long_b = "Wants every unit written out in full and checked against the original problem statement"
    shim_pool(monkeypatch, db_conn, user_memory, helper)
    alice = await member(db_conn, "alice")
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global", notes=[long_a, long_b])
    monkeypatch.setenv("USER_MEMORY_NOTE_MAX_CHARS", "40")
    asked = []

    async def fake_load_config(_conn, env=None):
        return CLOUD_HELPER

    async def fake_ask(cfg, _system, user_prompt, **kw):
        asked.append(user_prompt)
        return '{"notes": ["Wants short, checked answers"], "dropped": []}'

    async def fake_over_budget(_conn, _uid):
        return False

    monkeypatch.setattr(helper, "load_config", fake_load_config)
    monkeypatch.setattr(helper, "ask", fake_ask)
    monkeypatch.setattr(helper, "over_budget", fake_over_budget)
    assert await user_memory.compact_scope(alice.user_id, "global") == (True, "ok")
    assert len(asked) == 1
    record = await _global_record(db_conn, alice.user_id)
    assert record.notes == ["Wants short, checked answers"]
    assert record.local == []


async def test_compact_with_helper_off_answers_helper_off(db_conn, monkeypatch):
    uid, asked = await _compact_setup(
        db_conn, monkeypatch, helper_cfg=helper.HelperConfig(model="", timeout_s=5.0, input_chars=6000, num_ctx=None, local=False),
        reply_for=_compact_reply)
    # Make the local notes the only compactable ones: pin the typed pair.
    await user_memory.replace_scope_state(
        db_conn, user_id=uid, scope_kind="global", notes=[TYPED, TYPED_2, LEARNED_LOCALLY, LOCAL_2], pinned=[TYPED, TYPED_2])
    assert await user_memory.compact_scope(uid, "global") == (False, "helper_off")
    assert asked == []


async def test_compact_reports_local_part_skipped(db_conn, monkeypatch):
    uid, asked = await _compact_setup(db_conn, monkeypatch, helper_cfg=CLOUD_HELPER, reply_for=_compact_reply)
    app = FastAPI()

    async def _conn_override():
        yield db_conn

    app.dependency_overrides[deps.get_conn] = _conn_override
    app.dependency_overrides[deps.get_current_user] = lambda: deps.Principal(
        user_id=uid, email="alice@x.io", role="member", capabilities=frozenset({"chat"}))
    app.include_router(memory_router.router)
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as client:
        res = await client.post("/v1/me/memory/compact", json={"scopeKind": "global"})
    assert res.status_code == 200
    assert res.json()["compacted"] is True
    assert res.json()["localSkipped"] is True


async def test_compact_never_sends_dropped_include_note_to_cloud(db_conn, monkeypatch):
    uid, asked = await _compact_setup(
        db_conn, monkeypatch, helper_cfg=CLOUD_HELPER, reply_for=_compact_reply, with_local=False)
    monkeypatch.setenv("USER_MEMORY_ARCHIVED_MAX_NOTES", "0")   # an evicted note is not kept anywhere
    ghost = "Studies for the bar exam each evening"
    await user_memory.compact_scope(uid, "global", include_notes=[ghost])
    assert asked and all("bar exam" not in prompt for _, prompt in asked)


# ---- A trivial rewording of a typed note stays cloud-OK ----

METRIC = "Prefers metric units in every answer"


async def _local_write(conn, uid, notes):
    await user_memory.replace_scope_state(conn, user_id=uid, scope_kind="global", notes=notes, mark_local_only=True)
    return await _global_record(conn, uid)


async def test_local_write_trivial_rewording_keeps_cloud_ok(db_conn):
    alice = await member(db_conn, "alice")
    await user_memory.replace_scope_state(db_conn, user_id=alice.user_id, scope_kind="global", notes=[METRIC])
    record = await _local_write(db_conn, alice.user_id, [METRIC + "."])
    assert record.notes == [METRIC + "."] and record.local == []
    record = await _local_write(db_conn, alice.user_id, ["PREFERS metric units, in every Answer!"])
    assert record.local == []


async def test_local_write_adding_words_marks_local(db_conn):
    alice = await member(db_conn, "alice")
    await user_memory.replace_scope_state(db_conn, user_id=alice.user_id, scope_kind="global", notes=[METRIC])
    record = await _local_write(db_conn, alice.user_id, [METRIC + " except exams"])
    assert record.local == [METRIC + " except exams"]


async def test_local_write_negation_marks_local(db_conn):
    alice = await member(db_conn, "alice")
    await user_memory.replace_scope_state(db_conn, user_id=alice.user_id, scope_kind="global", notes=[METRIC])
    record = await _local_write(db_conn, alice.user_id, ["Does not prefer metric units in every answer"])
    assert record.local == ["Does not prefer metric units in every answer"]


async def test_local_write_merging_two_cloud_notes_marks_local(db_conn):
    alice = await member(db_conn, "alice")
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global", notes=[METRIC, "Likes worked examples first"])
    merged = "Prefers metric units and worked examples"
    record = await _local_write(db_conn, alice.user_id, [merged])
    assert record.local == [merged]


# ---- Final-review fix wave ----

# Item 3: a local write keeps a note cloud-OK only if its word sequence equals one cloud-OK note's.

async def _typed_then_local(conn, typed: str, local_text: str) -> user_memory.ScopeRecord:
    alice = await member(conn, "alice")
    await user_memory.replace_scope_state(conn, user_id=alice.user_id, scope_kind="global", notes=[typed])
    return await _local_write(conn, alice.user_id, [local_text])


async def test_local_write_dropping_negation_marks_local(db_conn):
    record = await _typed_then_local(db_conn, "Is not vegetarian", "Is vegetarian")
    assert record.local == ["Is vegetarian"]


async def test_local_write_reordering_marks_local(db_conn):
    record = await _typed_then_local(db_conn, "Prefers cats over dogs", "Prefers dogs over cats")
    assert record.local == ["Prefers dogs over cats"]


async def test_local_write_sinhala_negation_dropped_marks_local(db_conn):
    record = await _typed_then_local(db_conn, "මස් කන්නේ නැත", "මස් කන්නේ")
    assert record.local == ["මස් කන්නේ"]


async def test_local_write_tamil_negation_dropped_marks_local(db_conn):
    record = await _typed_then_local(db_conn, "இறைச்சி சாப்பிடுவதில்லை", "இறைச்சி சாப்பிடுவது")
    assert record.local == ["இறைச்சி சாப்பிடுவது"]


def test_word_tokenizer_keeps_vowel_signs_virama_and_joiners_inside_words():
    assert user_memory._words("இறைச்சி") == ["இறைச்சி"]
    assert user_memory._words("මස් කන්නේ නැත") == ["මස්", "කන්නේ", "නැත"]
    assert user_memory._words("ශ්\u200dරී") == ["ශ්\u200dරී"]   # a zero-width joiner stays inside the word
    assert user_memory._words("Prefers metric, units!") == ["prefers", "metric", "units"]
    assert user_memory._words("!!!") == []
    # A symbol (Unicode S*: math, currency, modifier, emoji) is its own one-character word; punctuation is not.
    assert user_memory._words("Prefers C++") == ["prefers", "c", "+", "+"]
    assert user_memory._words("Budget is $500.") == ["budget", "is", "$", "500"]
    assert user_memory._words("Loves 🐶!") == ["loves", "🐶"]
    assert user_memory._words("Timezone UTC-5") == ["timezone", "utc", "-", "5"]


@pytest.mark.parametrize(("typed", "reworded"), [
    ("Sleeps < 6 hours", "Sleeps > 6 hours"),
    ("Budget is $500", "Budget is €500"),
    ("Loves 🐶", "Loves 🐱"),
    ("Prefers C++", "Prefers C"),
    ("Timezone UTC+5", "Timezone UTC-5"),
])
async def test_local_write_symbol_change_marks_local(db_conn, typed, reworded):
    record = await _typed_then_local(db_conn, typed, reworded)
    assert record.local == [reworded]


# Item 4: a card flagged local with no per-note marks (only a pre-046 build writes that) reads as all-Local.

async def test_flagged_card_without_marks_reads_as_all_local(db_conn):
    alice = await member(db_conn, "alice")
    await db_conn.execute(
        "INSERT INTO user_memories (user_id, scope_kind, scope_id, notes, archived_notes, rendered, local_only, local_notes) "
        "VALUES (%s, 'global', '', %s, %s, '- x', TRUE, '[]'::jsonb)",
        (alice.user_id, Jsonb(["x"]), Jsonb(["y"])),
    )
    record = await _global_record(db_conn, alice.user_id)
    assert record.local == ["x", "y"]
    assert await user_memory.compose_user_context(db_conn, user_id=alice.user_id) == ""
    assert "x" in await user_memory.compose_user_context(db_conn, user_id=alice.user_id, include_local=True)
    listed = await user_memory.list_memories(db_conn, alice.user_id)
    assert listed["globalLocal"] == ["x", "y"]
    assert listed["globalLocalOnly"] is True
    # The next write, even a cloud-side one, persists the marks.
    await user_memory.replace_scope_state(db_conn, user_id=alice.user_id, scope_kind="global", notes=["x", "z"])
    cur = await db_conn.execute(
        "SELECT local_notes, local_only FROM user_memories WHERE user_id = %s AND scope_kind = 'global'",
        (alice.user_id,),
    )
    assert tuple(await cur.fetchone()) == (["x", "y"], True)


# Item 1: a chat switched from a local model to a cloud one is reviewed as a local chat.

async def _switch_session_to_cloud(conn, early_model: str | None) -> None:
    """Turn the review session into: one turn on `early_model` (None = no model recorded), then one cloud turn."""
    await conn.execute(
        "UPDATE chat_messages SET model = %s WHERE id IN ('rv-u1', 'rv-a1')", (early_model,),
    )
    await conn.execute(
        "INSERT INTO chat_messages (id, session_id, role, content, timestamp, status, model) VALUES "
        "('rv-u2', 's-review', 'user', 'And keep using SI units in the next example as well, please.', 3, 'complete', %s),"
        "('rv-a2', 's-review', 'assistant', 'Of course: the next example is in SI units too.', 4, 'complete', %s)",
        ("openrouter:cloud-chat", "openrouter:cloud-chat"),
    )


@pytest.mark.parametrize("early_model", ["ollama:local-chat", None])
async def test_switched_chat_review_skipped_without_local_helper(db_conn, monkeypatch, early_model):
    uid, asked = await _review_setup(db_conn, monkeypatch, chat_model="openrouter:cloud-chat", reply=CLOUD_REPLY)
    await _switch_session_to_cloud(db_conn, early_model)
    before = await _global_record(db_conn, uid)
    assert await user_memory.consolidate_session("s-review", uid, "openrouter:cloud-chat") is False
    # The configured helper is a cloud one and the current model is cloud: no local model may run it.
    assert asked == []
    assert await _global_record(db_conn, uid) == before


async def test_switched_chat_review_runs_on_local_helper_and_marks_output(db_conn, monkeypatch):
    uid, asked = await _review_setup(db_conn, monkeypatch, chat_model="openrouter:cloud-chat", reply=CLOUD_REPLY)

    async def local_helper(_conn, env=None):
        return LOCAL_HELPER

    monkeypatch.setattr(helper, "load_config", local_helper)
    await _switch_session_to_cloud(db_conn, "ollama:local-chat")
    assert await user_memory.consolidate_session("s-review", uid, "openrouter:cloud-chat") is True
    assert [model for model, _ in asked] == [LOCAL_HELPER.model]
    record = await _global_record(db_conn, uid)
    local_keys = {n.casefold() for n in record.local}
    # Everything the review wrote from the local turn is Local; the earlier local note keeps its mark.
    assert TYPED_REWORDED.casefold() in local_keys
    assert NEW_NOTE.casefold() in local_keys
    assert LEARNED_LOCALLY.casefold() in local_keys


# Items 2 and 5: the remember tool never echoes Local note text, in any turn; turn locality picks the match rule.

def _local_privacy():
    from server.chat.privacy import PrivacyEnvelope
    return PrivacyEnvelope(chat_model_id="ollama:m", chat_model_key="ollama:m", chat_is_local=True,
                           has_real_values=False)


def _cloud_privacy():
    from server.chat.privacy import PrivacyEnvelope
    return PrivacyEnvelope(chat_model_id="openrouter:m", chat_model_key="openrouter:m", chat_is_local=False,
                           has_real_values=False)


def _local_ctx(uid):
    return ToolContext(uid, None, mode="guide", personalize=True, model="ollama:m", privacy=_local_privacy())


def _echoed(result: dict) -> list[str]:
    """Every note text the tool result carries, except the new note itself."""
    out = [result.get("replaced")] + list(result.get("archived") or [])
    return [t for t in out if t]


async def test_remember_in_local_turn_never_echoes_evicted_local_notes(db_conn, monkeypatch):
    shim_pool(monkeypatch, db_conn, mem_tool, user_memory)
    _patch_locality(monkeypatch, True)
    scheduled: list[tuple] = []
    monkeypatch.setattr(user_memory, "schedule_scope_compaction",
                        lambda *a, **kw: scheduled.append(tuple(kw.get("include_notes", ()))) or True)
    alice = await member(db_conn, "alice")
    cloud_ok = ["Prefers plain English", "Wants SI units"]
    await user_memory.replace_scope_state(db_conn, user_id=alice.user_id, scope_kind="global", notes=cloud_ok)
    # A Local note learned in another chat sits first on the card.
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global", notes=[LEARNED_LOCALLY, *cloud_ok], mark_local_only=True,
    )
    monkeypatch.setenv("USER_MEMORY_MAX_NOTES", "2")
    result = await _run_remember(_local_ctx(alice.user_id), {"note": "Likes worked examples"})
    assert LEARNED_LOCALLY not in _echoed(result)
    assert result["archived"] == [cloud_ok[0]]
    assert result["hiddenLocalNotes"] == 1
    # A local turn still hands the pushed-out Local note to compaction (local helpers only).
    assert scheduled == [(LEARNED_LOCALLY, cloud_ok[0])]


async def test_remember_in_local_turn_never_echoes_replaced_local_note(db_conn, monkeypatch):
    shim_pool(monkeypatch, db_conn, mem_tool, user_memory)
    _patch_locality(monkeypatch, True)
    alice = await member(db_conn, "alice")
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global", notes=[LEARNED_LOCALLY], mark_local_only=True,
    )
    result = await _run_remember(_local_ctx(alice.user_id), {
        "note": "Studies for the bar exam in May", "replaces": LEARNED_LOCALLY,
    })
    assert result["saved"] is True
    assert LEARNED_LOCALLY not in _echoed(result)
    assert "replaced" not in result
    assert result["hiddenLocalNotes"] == 1
    record = await _global_record(db_conn, alice.user_id)
    # A local turn may update a Local note in place; the new text is Local too.
    assert record.notes == ["Studies for the bar exam in May"]
    assert record.local == ["Studies for the bar exam in May"]


async def test_remember_cloud_turn_failed_lookup_marks_local_without_matching_local(db_conn, monkeypatch):
    shim_pool(monkeypatch, db_conn, mem_tool, user_memory)
    _patch_locality(monkeypatch, RuntimeError("router down"))
    alice = await member(db_conn, "alice")
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global", notes=[LEARNED_LOCALLY], mark_local_only=True,
    )
    ctx = ToolContext(alice.user_id, None, mode="guide", personalize=True, model="openrouter:m",
                      privacy=_cloud_privacy())
    result = await _run_remember(ctx, {"note": "Studies for the bar exam in May", "replaces": LEARNED_LOCALLY})
    # The turn is cloud (the envelope says so): `replaces` never lands on the Local note, nor echoes it.
    assert LEARNED_LOCALLY not in _echoed(result)
    record = await _global_record(db_conn, alice.user_id)
    assert record.notes == [LEARNED_LOCALLY, "Studies for the bar exam in May"]
    # The failed lookup still marks the new note Local: the safe side.
    assert record.local == [LEARNED_LOCALLY, "Studies for the bar exam in May"]


# Item 6: upsert reads the card FOR UPDATE, so a concurrent writer waits instead of being overwritten.

async def test_upsert_locks_the_card_while_rewriting_it(db_conn, monkeypatch):
    alice = await member(db_conn, "alice")
    seen: list[bool] = []
    real = user_memory.get_scope_record

    async def spy(conn, user_id, scope_kind, scope_id="", *, for_update=False):
        seen.append(for_update)
        return await real(conn, user_id, scope_kind, scope_id, for_update=for_update)

    monkeypatch.setattr(user_memory, "get_scope_record", spy)
    await user_memory.upsert_note_detailed(db_conn, user_id=alice.user_id, note="Likes worked examples")
    assert seen and seen[0] is True


async def test_remember_summary_says_updated_when_local_note_replaced(db_conn, monkeypatch):
    shim_pool(monkeypatch, db_conn, mem_tool, user_memory)
    _patch_locality(monkeypatch, True)
    alice = await member(db_conn, "alice")
    await user_memory.replace_scope_state(
        db_conn, user_id=alice.user_id, scope_kind="global", notes=[LEARNED_LOCALLY], mark_local_only=True,
    )
    new_text = "Studies for the bar exam in May"
    result = await _run_remember(_local_ctx(alice.user_id), {"note": new_text, "replaces": LEARNED_LOCALLY})
    # The replaced text is withheld (Local), but a text-free flag still says the note was updated.
    assert "replaced" not in result
    assert result["updated"] is True
    assert mem_tool.TOOL.summarize({}, result, None)["summary_text"] == f"Updated memory: {new_text}"
    # A plain save is not an update.
    plain = await _run_remember(_local_ctx(alice.user_id), {"note": "Likes worked examples"})
    assert "updated" not in plain
    assert mem_tool.TOOL.summarize({}, plain, None)["summary_text"] == "Remembered: Likes worked examples"


async def test_compact_keeps_successful_partition_on_timeout(db_conn, monkeypatch):
    def reply(prompt):
        if "bar exam" in prompt:
            raise helper.HelperError("timeout")
        return _compact_reply(prompt)

    uid, _ = await _compact_setup(db_conn, monkeypatch, helper_cfg=LOCAL_HELPER, reply_for=reply)
    assert await user_memory.compact_scope(uid, "global") == (True, "partial")
    record = await _global_record(db_conn, uid)
    assert record.notes == [TYPED_MERGED, LEARNED_LOCALLY, LOCAL_2]
    assert record.local == [LEARNED_LOCALLY, LOCAL_2]


async def test_numeric_edits_from_local_chat_remain_local(db_conn):
    user = await member(db_conn, "numeric")
    write = dict(user_id=user.user_id, scope_kind="global")
    await user_memory.replace_scope_state(db_conn, **write, notes=["5 degrees", "50", "1 5 hours"])
    edits = ["-5 degrees", "50%", "1.5 hours"]
    record = await user_memory.replace_scope_state(db_conn, **write, notes=edits, mark_local_only=True)
    assert record.local == edits


async def test_empty_memory_scope_serializes_first_writers(db_conn):
    from psycopg import AsyncConnection, errors
    from server.tests.dbutil import TEST_URL

    uid = str(uuid.uuid4())
    await user_memory.get_scope_record(db_conn, uid, "global", "", for_update=True)
    async with await AsyncConnection.connect(TEST_URL) as other:
        await other.execute("SET LOCAL lock_timeout = '200ms'")
        await user_memory.get_scope_record(other, uid, "profile", "separate", for_update=True)
        with pytest.raises(errors.LockNotAvailable):
            async with other.transaction():
                await user_memory.get_scope_record(other, uid, "global", "", for_update=True)
