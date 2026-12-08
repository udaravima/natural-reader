# v2.16.0 — Adaptive profiles, cloud privacy guards, and step timings

**Assistant profiles can now teach, explain, analyse, and adapt to each user —
not just act as a strict librarian.** Profiles gain four task modes
(`librarian`, `guide`, `analyst`, `open`), per-profile web search policies,
recommended models, deeper page reading, and opt-in per-user learning memory.

**Sensitive documents stay off cloud models by construction.** A sticky
`PrivacyEnvelope` in the chat orchestrator clamps cloud models, cloud web
search, and cloud reader models whenever a turn touches sensitive content, and
a two-tier hot/cold tool history keeps multi-step sessions accurate and
token-efficient without breaking KV prefix caching.

**Debugging slow turns is now one switch away.** **Admin → Deployment → Log
step timings** writes whole-millisecond `timing` lines for chat turns and phone
calls with no restart and never logs message text.

## Added

### 🧠 Adaptive assistant profiles & 4 task modes

- **Four task modes** in **Admin → Assistant profiles** and the AI character
  drafter:
  - **Librarian** — strict document-grounded lookup and citation (default for
    existing profiles; the built-in **The Librarian** stays locked plain).
  - **Guide** — teacher/tutor mode that explains concepts from the documents,
    walks through examples, and adapts to the learner.
  - **Analyst** — cross-document comparison, synthesis, and verification.
  - **Open** — general-purpose assistant with optional document grounding.
- **Per-profile capability controls:** web search policy (`ask`, `auto`,
  `off`), recommended default model, tool-round budget, and adaptive
  personalization toggle.
- **Richer document reading:** non-librarian modes can read up to 6 pages per
  `read_document_pages` call (char-budgeted) and receive compact
  `<doc_outline>` maps alongside the new `document_outline` tool.
- **Built for future parallel multi-agent orchestration:** `ModeSpec` defines
  worker briefs and `EvidencePool` deduplicates retrieved pages and search hits
  across rounds.

### 🔒 Cloud Privacy Envelope & token efficiency

- **Sticky local-only privacy guards (`server/chat/privacy.py`):** when a
  session handles sensitive document content (`real_values`), cloud LLMs, cloud
  web search, and cloud `READER_MODEL` calls are blocked or clamped to local
  execution in code, not just via prompt wording.
- **Two-tier hot/cold tool history (migration 036):** recent tool exchanges
  stay in full detail while older turns compact cleanly into `tool_exchanges`
  JSONB, preserving KV prefix cache hits and cutting token waste on long
  sessions.

### 👤 Adaptive user memory

- **Opt-in personalization (migration 037):** profiles with personalization
  enabled can remember a user's goals, pace, and preferences across
  conversations via `remember_about_user` and end-of-session consolidation.
- **KV-cache friendly:** each chat session pins a `<user_context>` snapshot so
  the system prompt prefix remains stable within a conversation.
- **Full user control:** users can enable or disable personalization and
  inspect, edit, or delete saved memories under **Settings → Chat →
  Personalization & learning memory**.

### ⏱️ Admin → Deployment: Log step timings

- A live debug switch (off by default, no restart required) that logs INFO
  `timing` lines showing where each chat turn or phone call spent its time:
  context build, search, model first-token and step durations, each tool, and
  total turn time.
- Failed searches and tools are marked failed so a fast failure never reads as
  a fast answer. Logs contain whole milliseconds, IDs, and model names only —
  never message text, queries, or phone PINs.

## Fixed

- **Admin console false unsaved-changes prompt:** leaving a section while a
  save was still in flight (such as creating a new phone line) no longer leaves
  the "You have unsaved changes" dialog stuck open after the save completes.
- **New phone line voice initialization:** opening a new phone line before the
  voice list finished loading now picks the engine's first voice once the list
  arrives instead of failing validation on save.
- **Dependency update:** updated `minimatch` to `11.0.10`.

## Upgrading

- **Deploy in this order:** back up first (`docs/MAINTENANCE.md`, "Backup and
  restore"), rebuild the backend (`./startup.sh rebuild`), then publish the
  frontend build (`npm run build`).
- **Migrations 035, 036, and 037 run automatically when the backend starts:**
  - `035_profile_capabilities.sql` adds `mode`, `web_mode`, `default_model`,
    `max_tool_rounds`, `personalize`, and `tool_policy` to
    `assistant_profiles`. Existing profiles default safely to `librarian` mode
    with `personalize = false`.
  - `036_tool_exchanges.sql` adds `tool_exchanges JSONB` to `chat_messages`.
  - `037_user_memories.sql` adds `users.memory_enabled`,
    `chat_sessions.user_context_snapshot`/`user_context_at`, and the
    `user_memories` table.
- **No `.env` changes are required.** All new profile capabilities and user
  personalization settings are configured in the UI.
- **Coming from v2.14.0 or earlier?** Read v2.15.0's notes too (migrations 033
  and 034 will also run automatically).

## Tests

Frontend: 214 files, 2,732 tests pass (vitest), 0 ESLint errors, `vite build`
passes. Backend: 4,609 passed, 19 skipped (2 deselected), run against isolated
scratch Postgres with migrations 001–037 applied.

## Full changelog

[CHANGELOG.md](../../CHANGELOG.md#2160---2026-12-08) · diff:
[v2.15.0…v2.16.0](https://github.com/udaravima/natural-reader/compare/v2.15.0...v2.16.0)
