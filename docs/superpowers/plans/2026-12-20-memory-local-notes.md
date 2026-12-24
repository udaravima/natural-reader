# Memory: keep locally learned notes away from cloud models — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Notes learned in a chat on a deployer-controlled (local) model never reach a cloud model, by any path; Settings shows which notes are local and lets the person release one; memory cards show names; the panel says when no assistant uses notes.

**Architecture:** Replace the sticky per-card `local_only` flag with a per-note set `local_notes` (casefold text keys, covering active and inactive notes, like `pinned_notes`). The prompt builder filters local notes out for cloud turns, and the session snapshot remembers which kind of turn it was built for. The remember tool never matches or echoes a local note in a cloud turn.

**Tech Stack:** Python 3.13 / FastAPI / psycopg 3 / Postgres 16 (plain `.sql` migrations), React (Vite) + Vitest.

**Spec:** decisions taken with the owner on 2026-12-20 in session (no separate spec file). They are listed as Global Constraints below.

**Changed during execution:** reviews and a live wire run changed several rules below. The marking rule became "a note from a local write stays cloud-visible only if it has the same words and symbols in the same order as one cloud-visible note (case, Unicode punctuation and spacing ignored)". A cloud chat's review never sees Local notes. A switched chat's review is local while local turns are in its window. Compact runs per partition. Background writers skip a write when the card changed. The remember tool never echoes Local text. The shipped behaviour is described in `docs/DEPLOYMENT.md` ("Learning memory").

## Global Constraints

- A note learned in a local chat (remember tool, background review, Compact on a local model) is **local**. Notes typed in Settings are not local. A local note is never sent to a cloud model: not in `<user_context>`, not in a tool result, not to a cloud helper.
- Marks are per note, keyed by `casefold()` of the note text, and follow the note between active and Inactive lists.
- When a local write produces a note whose text is not exactly an existing cloud-OK note (a rewording, a merge), that note is local.
- Existing cards with `local_only = TRUE` are backfilled with **every** note (active and inactive) marked local. We don't know which ones came from the local chat, so we assume all of them did.
- `user_memories.local_only` stays, written as `bool(local_notes)` on every write, so migration 046's Down stays simple and older readers keep working.
- A person can release a local note ("Allow in cloud chats"). This is their consent. Editing a local note in Settings keeps its mark.
- Env limits keep the repo convention: an out-of-range value falls back to the default (as in `helper.py`, `chat/reader.py`, `speech/window.py`). Only the misnamed test changes.
- The Librarian stays non-adaptive (`profile_library.py` `builtin_guarded` unchanged).
- Tests: `source .superpowers/sdd/2026-12-20-memory-privacy/testenv.sh` before **every** pytest run (scratch Postgres :5434). Never `git stash`. Never test against the compose Keycloak. No commits without the owner's per-commit approval.

## Review Focus

1. **A chat that switches from a local model to a cloud model within 30 minutes:** the cloud turn must not reuse the snapshot built for the local turn. Test in Task 1.
2. **A cloud turn's `remember_about_user` call whose `replaces` text fuzzy-matches a local note:** the local note must not be overwritten or echoed back; the new note is added instead. Test in Task 2.
3. **A cloud turn that pushes a local note out of a full card:** the tool result must not contain that note's text. Test in Task 2.
4. **A card with `local_only = TRUE` from before 046:** after migration, every note on it, active or inactive, is local and is hidden from cloud turns. Test in Task 1.
5. **Editing, restoring or swapping a local note in Settings:** the mark stays. Releasing one note leaves the others marked. Test in Task 3 (frontend).

---

### Task 1: Per-note local marks in the store, and a locality-aware prompt

**Files:**
- Create: `server/sql/046_user_memory_local_notes.sql`
- Modify: `server/services/user_memory.py` (dataclasses ~L80–105, `normalize_scope` ~L251, `compose_user_context` ~L341, `load_session_user_context` ~L378, `get_scope_record` ~L414, `replace_scope_state` ~L437, `upsert_note_detailed` ~L527, `list_memories` ~L614, `consolidate_session` ~L930)
- Test: `server/tests/test_user_memory_lifecycle.py`

**Interfaces:**
- Produces:
  - `ScopeRecord.local: list[str]` (default empty). `ScopeRecord.local_only` stays and is computed as `bool(local)`.
  - `NormalizedScope.local: list[str]`.
  - `normalize_scope(items, *, pinned=(), archived=(), local=(), limits=None) -> NormalizedScope`. `local` keeps only the keys present in the result's notes ∪ archived, spelled as in those lists.
  - `replace_scope_state(conn, *, user_id, scope_kind, scope_id="", notes, pinned=None, archived=None, local=None, mark_local_only=False, invalidate_snapshots=False)`. `local=None` keeps the existing marks for texts still present. A list replaces them (intersected with present texts). `mark_local_only=True` also marks every resulting note whose casefold key wasn't an existing cloud-OK note (active or inactive) before the write.
  - `upsert_note_detailed(..., match_local: bool = True)`. When False, `replaces` matching skips local notes.
  - `UpsertResult.local_keys: frozenset[str]`: casefold keys local before **or** after the write.
  - `compose_user_context(conn, *, user_id, project_id=None, profile_id=None, include_local: bool = False) -> str`. Note the safe default.
  - `load_session_user_context(conn, *, session_id, user_id, project_id=None, profile_id=None, chat_is_local: bool = False, now=None) -> str`.
  - `list_memories` adds `globalLocal: list[str]` and per scope `local: list[str]`. It keeps `globalLocalOnly` and `localOnly`, now computed.

- [ ] **Step 1: Write migration 046**

```sql
-- Per-note local marks for user memory, and the locality a chat's memory snapshot was built for.
-- Down (manual; the runner never runs it):
--   BEGIN;
--   ALTER TABLE user_memories DROP COLUMN IF EXISTS local_notes;
--   ALTER TABLE chat_sessions DROP COLUMN IF EXISTS user_context_local;
--   DELETE FROM schema_migrations WHERE version = 46;
--   COMMIT;
ALTER TABLE user_memories
    ADD COLUMN IF NOT EXISTS local_notes JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(local_notes) = 'array');
UPDATE user_memories SET local_notes = notes || archived_notes WHERE local_only AND local_notes = '[]'::jsonb;
ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS user_context_local BOOLEAN;
INSERT INTO schema_migrations(version) VALUES (46) ON CONFLICT DO NOTHING;
```

- [ ] **Step 2: Write the failing tests** in `server/tests/test_user_memory_lifecycle.py`:
  - `test_normalize_scope_keeps_local_marks_through_archive`: `normalize_scope(["a","b","c"], local=["A"], limits=MemoryLimits(max_notes=2))` evicts "a" to archived; `result.local == ["a"]`. Then `normalize_scope(["b","c","a"], archived=[], local=["a"])` gives `local == ["a"]`.
  - `test_local_write_marks_only_new_text`: seed global `["Prefers metric units"]` (typed). `replace_scope_state(..., notes=["Prefers metric units","Studies for the bar exam"], mark_local_only=True)` gives `record.local == ["Studies for the bar exam"]`, `record.local_only is True`.
  - `test_compose_hides_local_notes_from_cloud_turns`: with that card, `compose_user_context(include_local=False)` contains "metric" and not "bar exam". `include_local=True` contains both. A card whose notes are all local yields no "Person's preferences" header for a cloud turn.
  - `test_snapshot_rebuilt_when_chat_switches_to_cloud` (Review Focus 1): create a session, call `load_session_user_context(chat_is_local=True)`, which contains "bar exam". Call again with `chat_is_local=False` at the same `now`: no "bar exam", and `chat_sessions.user_context_local` is now FALSE. A third call with `False` returns the stored snapshot (assert by changing the card without invalidating, then checking the text is unchanged).
  - `test_migration_046_backfills_local_only_cards` (Review Focus 4): insert a row the 045 way (`local_only=TRUE`, notes `["x"]`, archived `["y"]`, `local_notes` `[]`), run the 046 `UPDATE` statement, and assert `get_scope_record(...).local == ["x","y"]`.
  - `test_settings_put_local_list_releases_one_note`: card with two local notes. `replace_scope_state(..., notes=same, local=[first])` gives `record.local == [first]`. `local=None` keeps both.
  - Rename `test_env_limits_and_clamping` to `test_env_limits_out_of_range_fall_back_to_defaults` (body unchanged).

- [ ] **Step 3: Run and see them fail**

Run: `source .superpowers/sdd/2026-12-20-memory-privacy/testenv.sh && .venv/bin/python -m pytest -q server/tests/test_user_memory_lifecycle.py`
Expected: the new tests FAIL (unexpected keyword `local` / `include_local` / `chat_is_local`).

- [ ] **Step 4: Implement the interfaces above.** Notes:
  - `get_scope_record` selects `local_notes`.
  - The upsert SQL writes `local_notes` and sets `local_only = EXCLUDED.local_only` (computed), replacing the `OR`.
  - `compose_user_context` renders from `notes` and `local_notes` with `_render_bullets`, not from `rendered`. With `include_local=False` it drops notes whose key is in the local set.
  - `load_session_user_context` reuses a snapshot only when the TTL check passes **and** the stored `user_context_local` equals `chat_is_local` (NULL never matches). It stores both values when it rebuilds.
  - In `consolidate_session` and `compact_scope`, the existing `require_local` / `rec.local_only` logic now reads the computed flag. Change `chat_local = bool(chat_model) and await helper.chat_model_is_local(...)` to `chat_local = await helper.chat_model_is_local(conn, chat_model)`, which treats an empty model as local.

- [ ] **Step 5: Run the memory suites**

Run: `source .superpowers/sdd/2026-12-20-memory-privacy/testenv.sh && .venv/bin/python -m pytest -q server/tests/test_user_memory_lifecycle.py server/tests/test_adaptive_profiles.py`
Expected: all pass. The baseline before this work was 20 passed.

- [ ] **Step 6: Stop and ask the owner before committing** (`feat(memory): per-note local marks and cloud-safe user context`).

### Task 2: Wire the turn's locality through, and stop the remember tool echoing local notes

**Files:**
- Modify: `server/chat/orchestrator.py` (`personalize_on` block ~L867, `_load_user_context` ~L1114)
- Modify: `server/chat/tools/remember_about_user.py` (~L74–115)
- Test: `server/tests/test_adaptive_profiles.py` (or the existing remember-tool test file if one exists. Grep for `remember_about_user` under `server/tests` first.)

**Interfaces:**
- Consumes: `load_session_user_context(..., chat_is_local=...)`, `upsert_note_detailed(..., match_local=...)`, `UpsertResult.local_keys` (Task 1).
- Produces: `_load_user_context(*, session_id, user_id, project_id, profile_id, chat_is_local: bool) -> str`. The remember tool result in a cloud turn never contains local note text. When it drops any, it adds `hiddenLocalNotes: int`.

- [ ] **Step 1: Write the failing tests**
  - `test_orchestrator_passes_turn_locality_to_user_context`: patch `user_memory.load_session_user_context` and run the narrowest existing orchestrator path the adaptive-profile tests already use. Assert it was called with `chat_is_local=privacy.chat_is_local` for a cloud model (False) and for a local one (True).
  - `test_remember_in_cloud_turn_does_not_replace_local_note` (Review Focus 2): card has local note "Studies for the bar exam". The tool runs in a cloud turn (`privacy.local_only` False, `chat_model_is_local` patched False) with note "Studies for the bar exam in May" and `replaces="Studies for the bar exam"`. The local note is still present, the new note was added, and `"replaced" not in result`.
  - `test_remember_in_cloud_turn_hides_evicted_local_notes` (Review Focus 3): card full (limits via env `USER_MEMORY_MAX_NOTES=2`), oldest note local. A cloud-turn save evicts it. `result.get("archived", [])` has no local text and `result["hiddenLocalNotes"] == 1`.
  - `test_remember_marks_local_when_locality_check_fails`: `chat_model_is_local` raises, so the saved note is in `record.local`. Same when `ctx.model` is empty.

- [ ] **Step 2: Run and see them fail**

Run: `source .superpowers/sdd/2026-12-20-memory-privacy/testenv.sh && .venv/bin/python -m pytest -q server/tests/test_adaptive_profiles.py`
Expected: new tests FAIL.

- [ ] **Step 3: Implement.**
  - Orchestrator: pass `chat_is_local=privacy.chat_is_local` (already set by `PrivacyEnvelope.for_turn` from the resolved provider).
  - Tool: compute locality as `privacy.local_only or await helper.chat_model_is_local(conn, chat_model)`, with any exception meaning local. Pass `match_local=local_only`. If the turn isn't local, filter `res.evicted` and `res.replaced` through `res.local_keys` before building `out`.

- [ ] **Step 4: Run the chat and memory suites**

Run: `source .superpowers/sdd/2026-12-20-memory-privacy/testenv.sh && .venv/bin/python -m pytest -q server/tests -k "memory or adaptive or orchestrator or privacy"`
Expected: all pass.

- [ ] **Step 5: Stop and ask the owner before committing** (`fix(memory): never send locally learned notes to cloud models`).

### Task 3: Settings: Local badges, release, card names, the "no assistant learns" hint

**Files:**
- Modify: `server/routers/user_memory.py` (`MemoryNotesIn` ~L28, PUT ~L61)
- Modify: `server/services/user_memory.py` `list_memories`: names and `adaptiveProfiles`
- Modify: `src/components/settings/PersonalizationSection.jsx` (card ~L12–130, panel ~L357–500)
- Test: `server/tests/test_user_memory_lifecycle.py`, `src/components/settings/PersonalizationSection.test.jsx`

**Interfaces:**
- Consumes: `replace_scope_state(..., local=...)`, `list_memories` `globalLocal` / `local` (Task 1); `profile_library.list_profiles(conn, enabled_only=...)`.
- Produces:
  - `MemoryNotesIn.local: list[str] | None = Field(default=None, max_length=200)`, passed through as `local=`.
  - `GET /v1/me/memory` adds `adaptiveProfiles: [{"id": str, "name": str}]` (enabled profiles with `personalize`) and per scope `scopeName: str | None` and `scopeAvailable: bool`.
    - A project's name only if the user is a current member (`project_members` can hold several rows per project since 042, so use `DISTINCT`).
    - A profile's name if it still exists. `scopeAvailable` means it is enabled.

- [ ] **Step 1: Write the failing backend tests**
  - `test_list_memories_names_cards_without_leaking`: a project card whose project the user belongs to gives `scopeName == project name`, `scopeAvailable True`. After removing the membership: `scopeName is None`, `scopeAvailable False`. A deleted profile gives `None`/False. A disabled profile gives its name and False.
  - `test_list_memories_adaptive_profiles`: on a fresh DB (only the Librarian) the list is `[]`. After creating an enabled `personalize=True` profile it is `[{"id", "name"}]`.
  - `test_put_notes_accepts_local_list`: PUT with `local=[]` releases every mark; omitting `local` keeps them.

- [ ] **Step 2: Write the failing frontend tests** (`PersonalizationSection.test.jsx`, server response mocked in the real shape):
  - A local note shows a "Local" badge with the tooltip text below. Clicking **Allow in cloud chats** sends a PUT whose `local` omits only that note (Review Focus 5).
  - Editing a local note sends the edited text inside `local`. Restoring an inactive local note keeps it in `local`.
  - `adaptiveProfiles: []` shows the hint. A non-empty list shows "Used in chats with: <names>" instead.
  - A card with `scopeName: "Thesis"` is titled "Project: Thesis". A card with `scopeAvailable: false, scopeName: null` is titled "A project you're no longer in" (profile: "A deleted profile"). A disabled profile is titled "Profile: <name> (turned off)".

- [ ] **Step 3: Run both and see them fail**

Run: `source .superpowers/sdd/2026-12-20-memory-privacy/testenv.sh && .venv/bin/python -m pytest -q server/tests/test_user_memory_lifecycle.py && npx vitest run src/components/settings/PersonalizationSection.test.jsx`
Expected: new tests FAIL.

- [ ] **Step 4: Implement.** Exact copy:
  - Badge: `Local`, tooltip `Learned in a chat on your own server's model. Not shown to cloud models.`
  - Action: `Allow in cloud chats`.
  - Hint (no adaptive profile): `None of your assistants learn yet. Notes you add here are kept, but no chat uses them until an administrator turns on "Learn and adapt to each person" for a profile.`
  - Replace the line `Local model chats never send memory updates to cloud models.` with `Notes learned in chats on your own server's models are marked Local and are never shown to cloud models.`
  - Keep the existing `Local-only (cloud compact off)` label (it is about Compact).

- [ ] **Step 5: Run backend, frontend and lint**

Run: `source .superpowers/sdd/2026-12-20-memory-privacy/testenv.sh && .venv/bin/python -m pytest -q server/tests -k "memory or adaptive" && npx vitest run src/components/settings && npx eslint src/components/settings/PersonalizationSection.jsx`
Expected: all pass, no lint errors.

- [ ] **Step 6: Stop and ask the owner before committing** (`feat(memory): local badges, card names and a hint when no assistant learns`).

### Task 4: Docs, wire proof, app walk

**Files:**
- Modify: `docs/USER_GUIDE.md` ("Where the notes go", the cards list and the controls table), `docs/DEPLOYMENT.md` ("Which model reads the notes", the migration paragraph), `docs/ARCHITECTURE.md` (migration list), `docs/MAINTENANCE.md` (downgrade bullet: 046's Down is manual and loses which notes were local, so after a downgrade and re-upgrade only cards still flagged `local_only` are re-marked, all notes at once), `CHANGELOG.md` `[Unreleased]` (Privacy fix line first, then Settings changes).

- [ ] **Step 1: Update the docs** to match Tasks 1–3, and remove the sentence that says local notes still reach cloud chats.
- [ ] **Step 2: Wire proof.** Put a streaming logging proxy in front of a provider marked **cloud** in model settings, forwarding to the local model server. Run the backend from this branch against the scratch DB and the throwaway Keycloak (:18081). Teach a note in a local-model chat, then ask in a cloud-marked chat in the same and in a new session. Grep the logged request bodies: the local note's text must be absent and a typed note present. Keep the logs under `.superpowers/sdd/2026-12-20-memory-privacy/` (not committed).
- [ ] **Step 3: Browser walk** of Settings → Chat → Personalization: badges, Allow in cloud chats, card names, and the hint on a profile set with no adaptive profile.
- [ ] **Step 4: Fresh whole-branch review**, fix findings, re-run the suites, and ask the owner before committing the docs and before any push or merge.
