# Members-only phone lines: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn phone lines into doors that an admin owns and line managers look after. A project's maintainers put
their project on a door, open to anyone or to verified members only. A verified caller keys in a phone id and a PIN,
and the call lands in their own chat history.

**Architecture:**
- A line no longer carries a project when it is created. An **attachment** (project, profile, access) is put on the
  line through a new people API, `/v1/phone`.
- On a verified line, a **keypad phase** runs between the gate and `open_call`. It has its own pacer, takes keys from
  AudioSocket `0x03` events and from an in-app tone detector, and calls `check_caller`. On a match, the chat is opened
  as the caller and `CallSession` runs every turn as them.
  - Real calls (2026-11-26) showed softphone key presses arriving as `0x03` events, through both Asterisk's
    `AudioSocket()` application and `Dial(AudioSocket/...)`.
  - The tone detector is for handsets whose keys arrive as beeps in the audio.
- Nothing about the caller enters the line's prompt, so phase 1's read-ahead still matches.

**Tech Stack:** Python 3.13, FastAPI, psycopg 3, asyncio, numpy (Goertzel), `hashlib.scrypt`; React and Vitest;
PostgreSQL migration 034.

**Spec:** [`docs/superpowers/specs/2026-11-26-members-only-lines-design.md`](../specs/2026-11-26-members-only-lines-design.md).
Read it first: §5.1's table is the definition of done (Task 12), and §5.2 and §5.4 hold the security rules.
Phase 1's spec and plan ([spec](../specs/2026-11-20-phone-lines-design.md), [plan](2026-11-20-phone-lines-phase1.md))
explain the call session, the pacer, the gate and the read-ahead this plan changes.

## Global Constraints

- **Workspace.** Work only in the git worktree `.claude/worktrees/members-only` (branch `feat/members-only-lines`,
  based on `development`).
  - Never switch branches and never `git stash`: the stash is shared with other sessions.
- **Commits.** Each task ends with a commit step. The executor asks the owner before **every** commit; approval for
  one commit doesn't carry to the next.
- **Backend tests** run only on the scratch Postgres on :5435, from the worktree:
  ```bash
  MAIN="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"   # the main checkout
  . "$MAIN/.superpowers/sdd/2026-11-20-phone-lines-phase1/test-env.sh" && "$NR_PY" -m pytest <files> -q
  ```
  - Never run a bare `pytest`: it hits the live database.
  - Never print `test-env.sh`.
- **Frontend checks:** `npx vitest run <files>` and `npx eslint <files>`. Task 12 runs the full gates.
- **Never touch the owner's live stack.**
  - Off limits: the backend on :8000, the database on :5433, Keycloak on :18080 and :18043, and the AudioSocket port 9092.
  - Never `pkill -f run.py`.
  - The shared Ollama on 127.0.0.1:11434 serves the live line. Tests use fakes. A real-model check uses a private
    `ollama serve` on another port.
- **Open source.** No deployment specifics in code, docs or commits: no real IPs, host names, extension numbers or org
  names.
  - Every deployment value is an env var with a safe default.
  - Docs use `example.com` and RFC 5737 addresses (`192.0.2.10`).
  - `810` is already the snippet's example extension; keep it as the only example extension.
- **Migration number:** 034 (033 is the highest).
- **Never recorded** (spec §2 anti-goals, §5.4):
  - No key, phone id or PIN in any log line, transcript, stored message, stats entry, notice, or model request.
  - Logs say `verified as <user uuid>` or `verification failed`.
- **The prompt read-ahead stays valid:** nothing about the caller may enter a turn's system message or tools
  (spec §2, §5.2).
- **Values fixed by the spec:**
  - phone id: 6 random digits, unique;
  - PIN: 4–8 digits, not all one digit, not a straight run;
  - hash: `hashlib.scrypt` with n=2**14, r=8, p=1 and a 16-byte random salt, compared with `hmac.compare_digest`;
  - tries: 3 per call;
  - per person: 5 failures within 15 min lock the id for 15 min;
  - per line: 20 failures within 10 min pause verification for 10 min;
  - keypad timing: 10 s with no key repeats the prompt once, then the call ends; the whole phase is at most 60 s and
    counts toward `max_call_s`;
  - outgoing audio never has a gap over 40 ms.
- **Copy fixed by the spec, verbatim:**
  - the clips: `ask_id` "Please key in your phone id, then hash."; `ask_pin` "Now your PIN, then hash.";
    `not_matched` "That didn't match. Please try again."; `verified` "Thank you. What would you like to know?";
  - the lock notice: "Someone keyed your phone id with a wrong PIN; phone sign-in is paused for 15 minutes";
  - the refusal notice (spec §5.2 step 5): `A call to <line name> couldn't start: <why>`. The `<why>` is "your daily
    limit is used up" or "you aren't a member of its project" (spec), or "your account can't use chat" or "your
    account isn't active" (this plan's wording);
  - the verified chat's title: `Phone call · <line name>`, with U+00B7 as the separator;
  - the warning for "anyone", reused from phase 1: "Anyone who calls this line hears answers drawn from this project."
- **The owner's journey rule.** Task 12 walks every row of spec §5.1 in the running app and names the control for
  each step.
  - Sign-ins use a throwaway Keycloak on :18081 and a scratch database, never the compose Keycloak (it is the real
    identity provider).
  - Keys are walked with `scripts/phone_fake_pbx.py --keys` against a backend listening on 127.0.0.1 (not on 9092).
    The keys go in both as `0x03` events and as generated tones in the audio.
- **The deployed line keeps working through 034** (spec §5.7). Task 1 migrates a phase-1-shaped database and places
  an anonymous call on it.
- **Prerequisite for Tasks 9 to 12: branch `fix/phone-keys`.** It fixes a phase-1 bug where a call stops hearing the
  caller once a key is pressed.
  - This plan does not fix that bug, and no task here may work around it.
  - Before Task 9 starts, the owner confirms the fix is on `development` and says how it comes into this branch
    (merge or rebase). The executor asks first, as for a commit.
  - Tasks 1 to 8 don't depend on it.

## Choices this plan makes where the spec is silent or split

| Where | Choice |
| --- | --- |
| A right PIN that fails a check (spec §5.2 step 5) | The caller hears `not_matched` and uses one of the 3 tries. It counts toward neither lockout, and it resets the person's count. The checks run in this order, and the notice names the first that fails: inactive, no `chat` capability, not a member (reader or above), over budget. "Once per call" is held in a per-call set of user ids that the service hands to `check_caller`. |
| When a verified call's row is written | At keypad start (`start_call`), with no chat. `open_call` attaches the chat and `caller_user_id` after the match. This keeps the in-progress view and the delete-line guard right during the keypad phase, and gives refused rows a real length. |
| End reasons of the keypad phase | 3 mismatches of any kind, right-PIN refusals included: `refused`. A refused row never names a caller. No key twice: `idle`. 60 s cap: `limit`. Hang-up: `caller`. A check that raises: `error`. |
| Counting | A try while the id is locked counts for the line, not for the person, and doesn't extend the lock. During a line pause, nothing counts. A success resets the person's count, never the line's. Each window is fixed and starts at its first failure. |
| Keys | A straight run is ±1 with no wrap (`8901` is allowed). `#` on an empty entry is ignored. An entry stops taking digits after 12 keys, until `#` or `*`. A key cuts the prompt that is playing (type-ahead). The first source to deliver a digit wins for the rest of the call. |
| Chat of a verified call | Its first message is the line's greeting, as in phase 1. The keypad prompts and the `verified` clip are not stored. |
| Line JSON naming | `access` becomes `'anyone' \| 'verified'`, matching the column and the PUT body. Phase 1's boolean `access` (the line user is still a member) is renamed `projectAccess`. Bodies stay camelCase: `{projectId, profileId, access}`. |
| PIN routes | "Needs a signed-in session" becomes a new `require_session`, which refuses every bearer token, full-access ones included. |
| Detaching while a call is live | Refused with 409 `call_in_progress`, as deleting a line is. |
| Attach form default | "Verified users only" is preselected; "Anyone" shows the warning. |

## Review Focus

1. **One key press arrives twice**: as a `0x03` event, and as tones in the audio. It must count as one digit. Task 9,
   `test_one_press_from_both_sources_is_one_digit`.
2. **A phone id with a leading zero** (`042137`). It must be generated, shown and matched as text, never as a number.
   Tasks 6 and 7.
3. **A phase-1 line switched to "verified users only"** has no keypad clips. The switch must render them first; a line
   still missing them is closed at the gate, never a silent keypad phase. Tasks 3 and 10.
4. **The caller types into the same chat in the web app while the call runs.** The phone's `begin` fails, the caller
   hears `sorry`, and the call goes on. Task 10, `test_a_web_turn_during_the_call_is_sorry_not_a_crash`.
5. **Two wrong PINs on one id at the same moment, from two lines.** Both count, through one atomic
   `UPDATE … RETURNING`; the lock starts once, with one notice. Task 7, `test_racing_failures_lock_once`.

---

### Task 1: Migration 034, and the deployed line through it

**Files:**
- Create: `server/sql/034_members_only_lines.sql`
- Test:
  - `server/tests/test_migration_034.py`
  - `server/tests/test_phone_upgrade_034.py`

**Interfaces:**
- **Produces** (spec §5.5). Each column is listed with its exact constraint; the header comment carries a manual Down,
  as in 033.
  - `phone_identities`:
    - `user_id UUID PRIMARY KEY REFERENCES users ON DELETE CASCADE`;
    - `phone_id TEXT NOT NULL UNIQUE CHECK (phone_id ~ '^[0-9]{6}$')`;
    - `pin_hash TEXT` and `pin_set_at TIMESTAMPTZ`;
    - `failures INT NOT NULL DEFAULT 0`, `failures_since TIMESTAMPTZ` and `locked_until TIMESTAMPTZ`.
  - `phone_line_managers`:
    - `line_id UUID NOT NULL REFERENCES phone_lines ON DELETE CASCADE`;
    - `user_id UUID NOT NULL REFERENCES users ON DELETE CASCADE`;
    - `added_by UUID REFERENCES users ON DELETE SET NULL`;
    - `added_at TIMESTAMPTZ NOT NULL DEFAULT now()`;
    - `PRIMARY KEY (line_id, user_id)`.
  - `phone_lines` gains:
    - `extension TEXT UNIQUE CHECK (extension ~ '^[0-9]{1,15}$')`;
    - `access TEXT NOT NULL DEFAULT 'anyone' CHECK (access IN ('anyone','verified'))`;
    - `attached_by UUID REFERENCES users ON DELETE SET NULL` and `attached_at TIMESTAMPTZ`;
    - `verify_failures INT NOT NULL DEFAULT 0`, `verify_failures_since TIMESTAMPTZ` and `verify_paused_until TIMESTAMPTZ`.

    Existing lines with a project get `attached_by = created_by` and `attached_at = created_at`.
  - `phone_calls` gains:
    - `caller_user_id UUID REFERENCES users ON DELETE SET NULL`;
    - `project_id UUID REFERENCES projects ON DELETE SET NULL`, filled from each row's line.

    Its CHECK is dropped as `phone_calls_end_reason_check` and re-added with `'refused'`. An index goes on
    `(caller_user_id) WHERE caller_user_id IS NOT NULL`.
  - `phone_line_clips`: its CHECK is dropped as `phone_line_clips_kind_check` and re-added with the four new kinds
    `ask_id`, `ask_pin`, `not_matched` and `verified`.
  - `chat_sessions` gains `channel TEXT CHECK (channel IN ('phone'))`. Every session a `phone_calls` row points at is
    set to `'phone'`.
  - The file ends with `INSERT INTO schema_migrations(version) VALUES (34) ON CONFLICT DO NOTHING;`.

- [ ] **Step 1: Write the failing tests**

```python
# test_migration_034.py (db_conn: every migration applied)
async def test_phone_id_is_six_digits_and_unique(db_conn): ...    # '12345', '1234567', 'abcdef' -> CheckViolation; a second '042137' -> UniqueViolation
async def test_an_identity_goes_with_its_person(db_conn): ...     # DELETE the user -> no identity row
async def test_managers_go_with_the_line_or_the_person(db_conn): ...
async def test_extension_is_digits_and_unique(db_conn): ...       # '81a' -> CheckViolation; two '810' -> UniqueViolation; two NULLs fine
async def test_access_defaults_to_anyone(db_conn): ...            # 'members' -> CheckViolation
async def test_end_reason_takes_refused(db_conn): ...             # 'refused' inserts; 'nope' -> CheckViolation
async def test_clip_kinds_take_the_four_new_ones(db_conn): ...    # all four insert; 'music' and 'not_member' -> CheckViolation
async def test_channel_is_phone_or_null(db_conn): ...             # 'sms' -> CheckViolation

# test_phone_upgrade_034.py: a module-scoped scratch database built with apply_migrations(url, max_version=33),
# seeded with RAW SQL as phase 1 left it (store code changes in later tasks, so it can't seed a 033 schema): a
# person, a project, a line (enabled, project, profile, reader membership for its kind='line' user, all eight clips),
# one finished call with its chat, and a person's own chat. Then apply_migrations(url) again.
async def test_034_keeps_the_line_and_its_calls():
    # the line: project_id and profile_id unchanged; access == 'anyone'; extension IS NULL; no manager rows;
    # attached_by == created_by. The old call: project_id == the line's project. Its chat: channel == 'phone'.
    # The person's own chat: channel IS NULL.
async def test_a_call_after_034_is_answered_as_before(upgraded_pool, real_call):
    # FakeMedia and real_call imported from server.tests.test_phone_service (fixtures re-exported, noqa F401).
    # service.handle(FakeMedia(line_id, say=[<start>, <end>, then hang up])): the first audio is the greeting; answer
    # audio follows; the new row has end_reason 'caller', turns 1; its chat is owned by the line's service user
```

- [ ] **Step 2: Run them to make sure they fail.** Run `test_migration_034.py` and `test_phone_upgrade_034.py`.
  Expect failures: no table `phone_identities`.
- [ ] **Step 3: Write `034_members_only_lines.sql`.**
- [ ] **Step 4: Run both files, then every `test_phone_*.py` and `test_migration_033.py`.** Expect all to pass: phase
  1 code is unchanged on the new schema.
- [ ] **Step 5: Ask the owner before committing.** On their OK: `git add server/sql/034_members_only_lines.sql
  server/tests/test_migration_034.py server/tests/test_phone_upgrade_034.py && git commit -m "feat(phone): migration
  034: managers, extensions, access, phone identities"`

### Task 2: Lines as doors: the store and the admin API

**Files:**
- Modify:
  - `server/phone/store.py`
  - `server/routers/phone_admin.py`
  - `server/phone/service.py`: only the call sites of `record_refused_call`
  - the existing phone tests that pass `project_id` to `update_line`
- Test:
  - `server/tests/test_phone_store.py`
  - `server/tests/test_phone_admin_api.py`
  - `server/tests/test_phone_upgrade_034.py`: add the `channel` assertion

**Interfaces:**
- **Consumes:** Task 1's schema.
- **Produces (store):**
  - **`Line` gains four fields**, appended with defaults so existing constructors still work: `extension: str | None
    = None`, `access: str = "anyone"`, `attached_by: str | None = None`, `attached_at: datetime | None = None`.
  - **`create_line`** becomes `create_line(conn, principal, *, name, model_id, voice, greeting, extension=None,
    max_call_s=600, max_calls=2, daily_tokens=None, project_id=None, profile_id=None, access="anyone") -> Line`.
    - `project_id` is a convenience for tests and fixtures: it calls `attach`.
    - The admin API never passes it.
  - **`update_line`**: `_CHANGEABLE` is `{name, enabled, model_id, voice, greeting, max_call_s, max_calls,
    daily_tokens, extension}`. Passing `project_id` or `profile_id` raises `TypeError`.
  - **`attach(conn, principal, line_id, *, project_id, profile_id, access) -> Line`**:
    - checks `require_project_role(..., "maintainer", admin_ok=False)` on `project_id`;
    - raises `LineTaken` (a `ValueError` subclass) when the line is on another project;
    - sets `project_id`, `profile_id` and `access`, and sets `attached_by`/`attached_at` only when newly attached;
    - puts the reader membership, which also restores one a maintainer removed.

    The manager rule is the router's job.
  - **`detach(conn, principal, line_id) -> Line`**:
    - drops the memberships, as `_drop_memberships` does;
    - nulls `project_id`, `profile_id`, `attached_by` and `attached_at`;
    - sets `access='anyone'` and `enabled=false`.
  - **Managers:**
    - `set_managers(conn, principal, line_id, user_ids: list[str]) -> None` replaces the set. It raises
      `ValueError("not a person")` unless every id is `kind='person'` and `status='active'`.
    - `list_managers(conn, line_ids) -> dict[str, list[dict]]` returns `{id, name}` per line, with names from
      `people.person_label` and `show_email=False`.
    - `managed_line_ids(conn, user_id) -> set[str]`.
  - **`open_call`** also sets `chat_sessions.channel = 'phone'` and `phone_calls.project_id = line.project_id`.
  - **`record_refused_call(conn, line: Line, end_reason)`** now takes the `Line`, to set `project_id`.
  - **Call rows:**
    - `_call()` adds `project_id` and `caller_user_id`;
    - `get_call` returns `messages: []` when `caller_user_id` is set;
    - `delete_call` deletes the chat only when `caller_user_id IS NULL`.
- **Produces (admin API):**
  - **Bodies:**
    - `LineIn` and `LinePatch` lose `profileId` and `projectId`, so `extra="forbid"` refuses them with a 422.
    - They gain `extension: ^[0-9]{1,15}$ | None` and `managers: list[UUID]` (at most 50; on PATCH it replaces the
      set).
    - A create with `enabled: true` is a 422 `no_project`.
  - **Refusals:**
    - 409 `extension_taken`: "Extension {x} is already another line's."
    - 422 `unknown_person` for a manager who isn't an active person.
  - **Line JSON** gains:
    - `extension`;
    - `access` (`'anyone'|'verified'`);
    - `projectAccess` (phase 1's boolean, renamed);
    - `attachedBy {id, name} | null` and `attachedAt`;
    - `managers [{id, name}]`.

    `transcripts` counts `count(session_id) FILTER (WHERE caller_user_id IS NULL)`.
  - **`_snippet`** writes `exten => {extension or SNIPPET_EXTEN}`.
  - **`_call_view`** gains `caller: {id, name} | null`. `transcript` is `session_id is not None and caller is None`.
  - **Shared helpers.** These become public names in `phone_admin.py`, so Task 3's router calls them through the
    module (`phone_admin.line_views(...)`) and existing monkeypatches on `phone_admin.get_router` and
    `_kokoro_voices` still apply: `line_views`, `line_view`, `line_or_404`, `call_view`, `check_voice`, `voices_of`,
    `render_or_502` and `wav_of`.
  - **Until Task 4**, the console's "Knows" picker sends `projectId` and gets a 422. Nothing ships between tasks.

- [ ] **Step 1: Write the failing tests**

```python
# store
async def test_attach_needs_a_maintainer_even_for_an_admin(db_conn, admin_not_member, project): ...  # the 404 _attach raised
async def test_attach_refuses_a_line_on_another_project(db_conn, ...): ...       # LineTaken
async def test_attach_again_restores_a_removed_membership(db_conn, ...): ...     # project_role(service user) == 'reader'
async def test_detach_switches_off_and_drops_the_membership(db_conn, ...): ...   # enabled False, access 'anyone', role None
async def test_update_line_refuses_project_changes(db_conn, line): ...           # TypeError
async def test_managers_must_be_active_people(db_conn, line, line_user, pending_person): ...
async def test_open_call_marks_the_chat_phone(db_conn, line): ...  # channel 'phone'; the call's project_id == line.project_id
async def test_a_verified_rows_words_stay_with_the_caller(db_conn, verified_row): ...
    # get_call(...)["messages"] == []; delete_call keeps the caller's chat_sessions row
async def test_deleting_the_callers_chat_keeps_the_row(db_conn, verified_row): ...  # spec §5.8: session_id goes NULL
# admin API
async def test_create_takes_no_project(admin_client): ...                  # {"projectId": ...} -> 422
async def test_create_with_extension_and_managers(admin_client, person): ...  # 201; extension '810'; managers == [{"id": person, "name": "Jane Doe"}]
async def test_extension_taken_is_409(admin_client): ...                   # reason 'extension_taken'
async def test_extension_must_be_digits(admin_client): ...                 # '81a' -> 422
async def test_patch_managers_replaces_the_set(admin_client): ...
async def test_snippet_uses_the_extension(admin_client, listening): ...    # 'exten => 4321,1,Answer()'; null -> 'exten => 810,1,Answer()'
async def test_a_verified_call_shows_its_caller_not_its_words(admin_client, verified_row): ...
    # list: caller.name == 'Jane Doe', transcript False; GET /calls/{id}: messages == []
async def test_deleting_a_verified_call_keeps_the_callers_chat(admin_client, verified_row): ...  # {"transcripts": 0}
async def test_transcripts_count_skips_verified_calls(admin_client, ...): ...
```

- [ ] **Step 2: Run them to make sure they fail.** Run `test_phone_store.py` and `test_phone_admin_api.py`.
- [ ] **Step 3: Implement.**
  - Update existing tests that attached through `update_line(project_id=...)` or through the admin body, so they use
    `store.attach`.
  - In `test_a_call_after_034_is_answered_as_before`, add: the call's chat has `channel == 'phone'`, and its row has
    `project_id` set.
- [ ] **Step 4: Run every `test_phone_*.py` and `test_migration_03*.py`.** Expect all to pass.
- [ ] **Step 5: Ask the owner before committing.** Message: `feat(phone): lines without a project, extensions and
  managers; verified call rows keep their words private`.

### Task 3: The people API (`/v1/phone`) and the keypad clips

**Files:**
- Create: `server/routers/phone.py` (`APIRouter(prefix="/v1/phone")`; every route signed in)
- Modify:
  - `server/app.py`: include the router
  - `server/routers/auth.py`: `/v1/auth/me` gains `manages_lines`
  - `server/auth/authz.py`: `can_for` gains `"phone": at("maintainer")`, with no admin bypass (spec §5.6)
  - `server/phone/clips.py`: the four clip texts from Global Constraints go into `DEFAULT_CLIP_TEXTS`, plus
    `VERIFIED_KINDS = ("ask_id", "ask_pin", "not_matched", "verified")`
  - `server/phone/store.py`: `visible_lines(conn, user_id, is_admin) -> list[Line]`
- Test: `server/tests/test_phone_people_api.py`, and additions to the auth `/me` tests

**Interfaces:**
- **Consumes:** Task 2's store and the public helpers in `phone_admin`.
- **Produces:**
  - **`GET /lines`**: the lines I manage (an admin manages every line, spec §5.9), plus the lines attached to a
    project where I am maintainer or owner. Each is the line JSON with no `snippet`, plus
    `can: {manage, attach, changeAttachment, detach}`:
    - `attach`: the line is free and I manage it;
    - `changeAttachment`: my role in the attached project is maintainer or above;
    - `detach`: the line is attached, and I manage it or I may change its attachment.
  - **`PATCH /lines/{id}`**: managers only; 404 if the line isn't visible, 403 `not_manager` if it is.
    - The body allows only `greeting`, `voice: {voice, accent}`, `maxCallS`, `maxCalls` and `enabled`;
      `extra="forbid"`.
    - The engine is the line's: the voice must be in `voices_of(line.voice.engine)`, else a 422 `unknown_voice`.
    - Clips re-render on a greeting or voice change: no connection is held, a failure is a 502, and nothing is saved.
    - `enabled` needs a project and a greeting clip, as on the admin API.
  - **`GET /lines/{id}/voices`** (managers): `{engine, label, voices, accents?}` for the line's engine.
  - **`GET /lines/{id}/clips/greeting`** (managers): the welcome as a WAV, via `wav_of`.
  - **`PUT /lines/{id}/attachment`** with body `{projectId, profileId: UUID | null, access: 'anyone'|'verified'}`:
    - **Who may:**
      - a free line: I manage it **and** I am maintainer or owner of `projectId`;
      - a line already on `projectId`: I am maintainer or owner of it;
      - a line on another project: 409 `line_taken`.
    - `profileId` must be an existing, enabled profile, or null; else 422 `unknown_profile`.
    - `access == 'verified'` on a line missing any of `VERIFIED_KINDS` renders every clip first, with no connection
      held; a failure is a 502 and nothing is saved.
    - Returns the line JSON.
  - **`DELETE /lines/{id}/attachment`**: a manager, or a maintainer or owner of the attached project. 409
    `call_in_progress` while a call is live. Returns the line JSON.
  - **`GET /lines/{id}/calls`**: managers see every row. Maintainers and owners who don't manage the line see only the
    rows whose `project_id` is a project they maintain or own.
  - **`GET /calls/{id}`**: a row is visible to the line's managers and to maintainers and owners of the call's
    project.
    - The words of an anonymous call (`caller_user_id IS NULL`) are visible to: admins; maintainers and owners of the
      call's project; a manager who is a member of that project.
    - A verified call is always `messages: []`.
  - **`DELETE /calls/{id}`** (managers; spec §5.8): `delete_call`, so a verified caller's chat survives.
  - **`/v1/auth/me` `manages_lines`**: true when I have a `phone_line_managers` row, or when I'm an admin and any line
    exists.

- [ ] **Step 1: Write the failing tests** (principals signed in as: admin, manager M, maintainer P of project A,
  reader R of A)

```python
async def test_lines_lists_what_i_manage_and_what_my_projects_are_on(as_user): ...
async def test_a_manager_edits_the_welcome_and_limits_not_the_model(as_user, fake_render): ...  # {"model": ...} -> 422; {"greeting": "Hi"} -> 200, clips re-rendered
async def test_a_manager_stays_within_the_admins_engine(as_user): ...   # kokoro line; a Google voice name -> 422 unknown_voice
async def test_a_non_manager_cannot_patch(as_user): ...                 # P on A's line -> 403 not_manager
async def test_attach_needs_manager_and_maintainer(as_user): ...        # M as reader of A -> 403; P on a free line -> 403; M+maintainer -> 200, attachedBy M
async def test_an_admin_follows_the_same_rule(as_user): ...             # admin not a member of A -> 404
async def test_a_maintainer_changes_access_without_managing(as_user): ...
async def test_another_projects_line_is_taken(as_user): ...             # 409 line_taken
async def test_verified_renders_the_keypad_clips_first(as_user, fake_render, phase1_line): ...  # every VERIFIED_KINDS clip saved
async def test_verified_render_failure_saves_nothing(as_user, failing_render, phase1_line): ...  # 502; access still 'anyone'
async def test_detach_while_a_call_is_live_is_409(as_user, live_call): ...
async def test_call_rows_follow_the_calls_project(as_user): ...         # a call on A, line now on B: P(A) sees it, B's maintainer doesn't
async def test_anonymous_words_for_maintainers_and_member_managers(as_user): ...  # manager not in A -> messages []
async def test_verified_words_for_nobody_here(as_user, verified_row): ...  # admin too: messages []
async def test_me_says_manages_lines(as_user): ...
```

- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `test_phone_people_api.py`, `test_phone_admin_api.py`, `test_phone_voice.py` and the auth
  `/me` and project tests. Expect a pass.
- [ ] **Step 5: Ask the owner before committing.** Message: `feat(phone): /v1/phone for line managers and project
  maintainers; the keypad clips`.

### Task 4: The admin console and the Phone lines page

**Files:**
- Create:
  - `src/lib/phoneLinesApi.js`: one `apiFetch` wrapper per `/v1/phone` route, with phoneApi.js's refusal handling
  - `src/components/phone/PhoneLinesPage.jsx`, with a test
- Modify:
  - `src/components/admin/PhoneLinesSection.jsx` and its test
  - `src/components/admin/PhoneCallParts.jsx` and its test
  - `src/lib/phoneApi.js`: `FIELD_NAMES` adds `extension: 'Extension'` and `managers: 'Managers'`
  - `src/components/ProfileMenu.jsx` and its test
  - `src/components/Header.jsx`: passes `onOpenPhoneLines`
  - `src/App.jsx`: `viewMode === 'phone'` renders `PhoneLinesPage`
  - `src/hooks/useViewModeGuard.js` and its test: `'phone'` joins `CAP_FREE_VIEWS`

**Interfaces:**
- **Consumes:** the line JSON of Tasks 2 and 3, `can`, and `manages_lines`.
- **Produces:**
  - **The admin editor**:
    - **Removed:** "Knows" and "Answers as".
    - **New fields:** "Extension" (digits) and "Managers" (`PeoplePicker` over `/v1/users/lookup`, with
      `searchEveryone`).
    - **A read-only attachment line:** `{project} · {Anyone may call | Verified users only} · answers as {profile}`.
      With no project: "No project yet. A manager who maintains a project puts it on this line from the project's
      page."
    - **The rename:** phase 1's `access` boolean reads `projectAccess`.
    - **A new closed label:** `clips: 'Closed: sign-in prompts not recorded'`, for Task 10.
  - **`PhoneCallParts`**: a verified row reads "{caller name} · verified". It has no transcript button; its detail
    says "Only {caller name} can read this call, in their own chat history."
  - **`PhoneLinesPage({ theme, apiHost, apiPort, showToast, onBack })`** lists the lines where `can.manage`. Each line
    has:
    - "Welcome message";
    - "Voice": the engine named, not pickable, plus a voice select from `GET …/voices` and the accent for Google;
    - "Longest call" in minutes and "Calls at once";
    - "Line is on" and "Hear the welcome";
    - a "Calls" list built from `PhoneCallParts`.
  - **`ProfileMenu`**: a "Phone lines" item (lucide `Phone`) when `user.manages_lines`, calling `onOpenPhoneLines`.

- [ ] **Step 1: Write the failing tests**

```jsx
// PhoneLinesSection.test.jsx (existing tests move from projectId to the read-only attachment line)
it('creates a line with an extension and managers, and no project picker', ...)  // no 'Knows' combobox; POST has extension '810', managers ['u-2'], no projectId
it('says how a project gets on a line', ...)
it('shows an attached line\'s access and profile read-only', ...)
it('names the extension clash', ...)                  // 409 extension_taken -> its message
it('shows a verified call by its caller, with no transcript', ...)
// PhoneLinesPage.test.jsx
it('lists only the lines I manage', ...)
it('edits the welcome and limits; the engine stays the admin\'s', ...)  // PATCH body has no engine, model or name
it('switches the line on and plays the welcome', ...)                  // Audio src = object URL of …/clips/greeting
it('opens an anonymous call\'s transcript; a verified one has none', ...)
// ProfileMenu.test.jsx
it('offers Phone lines only to someone who manages a line', ...)
// useViewModeGuard.test.js
it('keeps the phone view for an active user', ...)
```

- [ ] **Step 2: Run them to make sure they fail.** `npx vitest run <the five test files>`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the five test files, then `npx eslint` on every file touched. Expect both green.
- [ ] **Step 5: Ask the owner before committing.** Message: `feat(phone): extensions and managers in the console; a
  Phone lines page for managers`.

### Task 5: The project's Phone tab

**Files:**
- Create: `src/components/projects/PhoneTab.jsx`, with a test
- Modify: `src/components/projects/ProjectPage.jsx` and its test: `['phone', 'Phone']` is shown when
  `project.can.phone`

**Interfaces:**
- **Consumes:**
  - `phoneLinesApi` (Task 4);
  - the enabled profiles from `GET /v1/chat/profiles`;
  - `can.phone` (Task 3).
- **Produces:** `PhoneTab({ theme, apiHost, apiPort, project, showToast })`.
  - **Not on a line:** "Put this project on a line".
    - A select of the lines where `can.attach`, labelled "{name} · ext {extension}".
    - "Who may call": "Anyone" or "Verified users only", with "Verified users only" preselected. Under "Anyone", the
      warning from Global Constraints.
    - "Answers as": "Default profile" or an enabled profile.
    - A "Put on the line" button.
    - With no free line: "You don't manage a free line. An admin can make you a line's manager."
  - **On a line:** "On {line} (ext {x})", the same radios and profile select, and "Save".
    - "Take off the line" asks first: "Take {project} off {line}? The line switches off until a project is put on it
      again."
    - With `projectAccess === false`: "{line} can't read this project any more." and "Give access again", which sends
      a PUT with the same values.

- [ ] **Step 1: Write the failing tests**

```jsx
it('shows the Phone tab only when can.phone', ...)
it('puts the project on a free line I manage', ...)      // PUT {projectId, profileId: null, access: 'verified'}
it('warns when Anyone is chosen', ...)                    // the warning shows only with Anyone
it('offers only enabled profiles', ...)
it('changes access on the attached line without managing it', ...)
it('takes the project off after asking', ...)
it('gives the line its access back', ...)
it('says how to get a line when none is free', ...)
```

- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/components/projects/` and `npx eslint` on the touched files. Expect green.
- [ ] **Step 5: Ask the owner before committing.** Message: `feat(phone): a project's Phone tab: put it on a line,
  anyone or verified`.

### Task 6: Phone id and PIN

**Files:**
- Create:
  - `server/phone/identity.py`
  - `server/routers/phone_me.py` (`prefix="/v1/auth/me/phone"`)
  - `src/components/settings/PhonePanel.jsx`, with a test
- Modify:
  - `server/auth/deps.py`: `Principal.via` and `require_session`
  - `server/app.py`
  - `src/components/settings/SettingsDialog.jsx` and its test: `{ id: 'phone', label: 'Phone' }` after `talk`
- Test: `server/tests/test_phone_identity.py`, `server/tests/test_phone_me_api.py`

**Interfaces:**
- **Produces (identity.py):**
  - **Constants:** `SCRYPT = {"n": 2**14, "r": 8, "p": 1, "dklen": 32}` and `SALT_BYTES = 16`.
  - **`pin_problem(pin: str) -> Literal["length", "weak"] | None`.**
  - **`hash_pin(pin) -> str`**, stored as `"scrypt$16384$8$1$<salt hex>$<key hex>"`.
  - **`pin_matches(pin, stored) -> bool`**, using `hmac.compare_digest`.
  - **`dummy_hash() -> str`**, made once and cached, for the check's same-work rule.
  - **`Identity(user_id, phone_id, pin_set_at)`.**
  - **`ensure_identity(conn, user_id) -> Identity`**: draws `f"{secrets.randbelow(10**6):06d}"` and retries up to 20
    times on a `phone_id` clash, in a savepoint.
  - **`set_pin(conn, user_id, pin) -> Identity`**: runs `ensure_identity` first (spec §5.4: the id is assigned on
    first open or first PIN), hashes in `asyncio.to_thread`, and clears `failures`, `failures_since` and
    `locked_until`.
  - **`remove_pin(conn, user_id) -> Identity`.**
- **Produces (auth):**
  - `Principal.via: Literal["session", "token"] = "session"`, set by `resolve_principal`: a bearer token is
    `"token"`, and the dev bypass is `"session"`.
  - `require_session` returns 403 `{error: "session_required", message: "Sign in to the app to change your phone
    PIN."}` for a token.
- **Produces (routes):** all three use `require_session`, and none ever says whether the id is locked.
  - `GET ""` returns `{phoneId, pinSet, pinSetAt}`, assigning the id if needed.
  - `PUT "/pin"` with `{pin}` returns the same shape, or a 422 with `pin_length` ("A PIN is 4 to 8 digits.") or
    `pin_weak` ("Pick a PIN that isn't one digit repeated or a straight run like 1234.").
  - `DELETE "/pin"` returns the same shape.
  - The body is read as a plain `{pin: str}` with no Pydantic constraints: FastAPI's 422 would quote the input back.
- **Produces (UI): `PhonePanel({ theme, apiHost, apiPort })`.**
  - "Your phone id" with the six digits.
  - "On a members-only phone line, key in your phone id, then #, then your PIN, then #."
  - "New PIN" and "Same PIN again". A mismatch shows "The two PINs differ." and sends nothing.
  - With a PIN set: "PIN set on {date}", "Change PIN", and "Remove PIN", which asks first: "Remove your PIN?
    Members-only lines won't let you in until you set a new one."

- [ ] **Step 1: Write the failing tests**

```python
def test_pin_rules():
    assert {pin_problem(p) for p in ("123", "123456789", "12a4", "")} == {"length"}
    assert {pin_problem(p) for p in ("0000", "1234", "9876", "456789", "3210")} == {"weak"}
    assert all(pin_problem(p) is None for p in ("1357", "8901", "2468", "0907"))
def test_hash_is_scrypt_with_a_fresh_salt():   # two hashes of '1357' differ; both match '1357'; neither matches '1358'; '$16384$8$1$' in each; salt is 32 hex chars
async def test_phone_id_is_six_digits_and_kept(db_conn): ...      # ensure twice -> same id, matching ^\d{6}$
async def test_phone_id_keeps_a_leading_zero(db_conn, monkeypatch): ...  # randbelow -> 42137 -> '042137'
async def test_phone_id_retries_a_clash(db_conn, monkeypatch): ...
async def test_set_pin_clears_failures_and_the_lock(db_conn): ...
async def test_get_assigns_an_id_and_never_says_locked(session_client): ...  # keys == {'phoneId', 'pinSet', 'pinSetAt'}
async def test_a_weak_pin_is_refused_and_never_echoed(session_client): ...   # '1234' -> 422 pin_weak; '1234' not in the response body
async def test_a_token_cannot_set_a_pin(token_client): ...        # full-access token -> 403 session_required
async def test_remove_pin(session_client): ...
async def test_a_pin_is_never_logged(session_client, caplog): ... # PIN '86420975': absent from caplog.text
```
```jsx
it('shows my phone id and whether a PIN is set', ...)
it('sets a PIN once both entries match', ...)
it('shows the server\'s reason for a weak PIN', ...)
it('removes the PIN after asking', ...)
```

- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the two Python files, the auth tests, `PhonePanel.test.jsx` and `SettingsDialog.test.jsx`, and
  `npx eslint` on the touched files. Expect a pass.
- [ ] **Step 5: Ask the owner before committing.** Message: `feat(phone): a phone id and PIN for every person, in
  Settings → Phone`.

### Task 7: Checking a caller

**Files:**
- Create: `server/phone/verify.py`
- Modify: `server/services/notifications.py`: `KINDS` gains three kinds:
  - `"phone.locked": Kind("info", "Phone sign-in was paused {n} times")`;
  - `"phone.line_paused": Kind("info", "Phone sign-in was paused on lines {n} times")`;
  - `"phone.refused": Kind("info", "{n} phone calls couldn't start")`.
- Test: `server/tests/test_phone_verify.py`

**Interfaces:**
- **Consumes:** `identity.pin_matches` and `dummy_hash` (Task 6); `inference_budget.over_budget`; `authz.project_role`.
- **Produces:**

```python
@dataclass(frozen=True)
class Check:
    outcome: Literal["verified", "mismatch"]   # a right PIN that fails a check is a "mismatch" too
    user_id: str | None = None          # set only for "verified"
PERSON_FAILURES, PERSON_WINDOW_S, PERSON_LOCK_S = 5, 900, 900
LINE_FAILURES, LINE_WINDOW_S, LINE_PAUSE_S = 20, 600, 600
VERIFY_MIN_S = 0.5                      # every check takes at least this long, whatever its outcome
DUMMY_USER_ID = "00000000-0000-0000-0000-000000000000"
async def check_caller(open_conn, line: Line, phone_id: str, pin: str, *, deployment_budget: int | None,
                       told: set[str], now: Callable[[], datetime] = utcnow, clock=time.monotonic,
                       sleep=asyncio.sleep) -> Check
    # told: the user ids this call has already sent a refusal notice to; the service makes one set per call
```

- **The same work on every attempt** (spec §5.2 step 5, §5.4):
  1. One read on a short connection: the identity row by `phone_id`, joined to `users` (`status`, `kind`,
     `capabilities`), and the line's pause state.
  2. One scrypt in `asyncio.to_thread`, against the row's `pin_hash` or `dummy_hash()`.
  3. One read: the `chat` capability, the project role and `over_budget`, for the person or for `DUMMY_USER_ID`.
  4. One write transaction: the counters, as one `UPDATE … RETURNING` each with a CASE that resets an expired window.
     A lock or pause that begins sends its notice:
     - `notifications.send(conn, [user], "phone.locked", title=<spec text>, key=f"phone.locked:{user}")`;
     - `send_admins(conn, "phone.line_paused", title=f"Phone line {line.name}: sign-in paused for 10 minutes after
       20 wrong PINs", key=f"phone.line_paused:{line.id}")`.

     A right PIN that fails a check, from a user id not yet in `told`, sends
     `notifications.send(conn, [user], "phone.refused", title=f"A call to {line.name} couldn't start: {why}")`, with
     the first failing reason's text from Global Constraints, then adds the id to `told`. The `VERIFY_MIN_S` floor
     covers this one extra write.
  5. Pad to `VERIFY_MIN_S`.

  `now()` is passed into the SQL, so the tests move the clock.
- **Outcomes:**

| Situation | Outcome | Person's count | Line's count |
| --- | --- | --- | --- |
| unknown id, no PIN set, or not a person | mismatch | — | +1 |
| wrong PIN, id not locked | mismatch | +1 | +1 |
| any PIN, id locked | mismatch | — | +1 |
| line paused | mismatch | — | — |
| right PIN; inactive, no `chat`, not a member (reader or above), or over budget | mismatch, plus one `phone.refused` notice per call | reset | — |
| right PIN, active, `chat`, member, budget left | verified | reset | — |

The caller can't tell a refusal from a wrong PIN (spec §5.4): both say `not_matched`, and both use one of the call's
tries.

- **Logs:** `phone line %s: verified as %s` (the user's uuid), or `phone line %s: verification failed`. Never a key,
  phone id or PIN.

- [ ] **Step 1: Write the failing tests** (a scratch pool, as in `test_phone_service.py`)

```python
async def test_right_pin_member_is_verified(pool, line, member): ...      # Check('verified', member)
async def test_unknown_id_and_wrong_pin_look_the_same(pool, line, member, spy): ...
    # both Check('mismatch', None); each took >= VERIFY_MIN_S, within 0.1 s of each other (real clock);
    # each ran pin_matches once and the membership read once
async def test_a_leading_zero_id_matches_as_text(pool, line, member_042137): ...   # Review Focus 2
async def test_five_failures_lock_for_15_minutes_and_notify_once(pool, line, member, clock): ...
    # 4 wrong -> not locked; the 5th -> locked_until == now + 15 min and one 'phone.locked' notice;
    # right PIN while locked -> mismatch; 2 more wrong -> no second notice, lock not extended;
    # at +15 min the right PIN -> verified
async def test_failures_past_15_minutes_start_a_new_count(pool, ...): ...
async def test_twenty_failures_pause_the_line_and_tell_admins_once(pool, line, admin, clock): ...
    # 20 unknown ids -> verify_paused_until == now + 10 min, one notice per admin;
    # right PIN while paused -> mismatch, the person's count unchanged; at +10 min -> verified
async def test_a_success_never_resets_the_lines_count(pool, ...): ...
async def test_right_pin_non_member_is_a_mismatch_with_one_notice_per_call(pool, line, outsider): ...
    # 3 checks with one `told` set: each Check('mismatch', None); exactly one 'phone.refused' notice, titled
    # "A call to Front desk couldn't start: you aren't a member of its project"; failures 0; line verify_failures 0.
    # A fresh `told` set (the next call) sends a second notice.
async def test_right_pin_over_budget_is_a_mismatch_with_the_reason_in_the_inbox(pool, ...): ...
    # Check('mismatch', None); notice "…couldn't start: your daily limit is used up"; failures 0
async def test_right_pin_without_chat_or_inactive_names_that_reason(pool, ...): ...
    # "your account can't use chat"; "your account isn't active"
async def test_a_refusal_takes_as_long_as_a_wrong_pin(pool, ...): ...   # both >= VERIFY_MIN_S, within 0.1 s
async def test_racing_failures_lock_once(pool, ...): ...   # Review Focus 5: 3 failures, then 2 concurrent wrong
                                                           # attempts on two connections -> locked, one notice
async def test_no_key_in_logs_or_notices(pool, caplog, ...): ...  # canary id '731864' and PIN '86420975' match no
                                                           # \b…\b in caplog.text or any notifications row
async def test_scrypt_runs_off_the_event_loop(pool, ...): ...   # a 20 ms ticker never sees a gap > 40 ms during a check
```

- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `test_phone_verify.py` and the notifications tests. Expect a pass.
- [ ] **Step 5: Ask the owner before committing.** Message: `feat(phone): checking a caller: same work every time,
  timed locks, line pause, inbox notices`.

### Task 8: The tone detector

**Files:**
- Create:
  - `server/phone/dtmf.py`
  - `server/tests/phone_tones.py`: a test helper, `dtmf_pcm(key, ms=80, dbfs=-10.0, *, twist_db=0.0, noise_dbfs=None)
    -> bytes`, giving s16le at 8 kHz
- Test: `server/tests/test_phone_dtmf.py`

**Interfaces:**
- **Produces:** `class DtmfDetector(rate: int = 8000)`, with `push(pcm: bytes) -> list[str]` (keys `0`–`9`, `*`, `#`;
  A–D are never emitted) and `reset()`.
- **Algorithm:** Goertzel over blocks of `BLOCK = 205` samples, carried across 320-byte frames.
  - Frequencies: `ROWS = (697, 770, 852, 941)` and `COLS = (1209, 1336, 1477, 1633)`.
  - **Guards** (starting values; the tests decide):
    - each tone at least `MIN_TONE_DBFS = -32`;
    - twist: the column no more than `FORWARD_TWIST_DB = 4` louder than the row, and the row no more than
      `REVERSE_TWIST_DB = 8` louder than the column;
    - the strongest row and column each `PEER_MARGIN_DB = 8` over the next in their group;
    - the two tones at least `TONE_SHARE = 0.6` of the block's power;
    - duration: the same key in `ON_BLOCKS = 2` blocks in a row (at least 51 ms);
    - one digit per press: `OFF_BLOCKS = 1` with no key before that key counts again.

- [ ] **Step 1: Write the failing tests**

```python
def test_every_key_once(): assert all(DtmfDetector().push(dtmf_pcm(k)) == [k] for k in "0123456789*#")
def test_a_press_split_across_frames_is_one_key(): ...   # fed 320 bytes at a time
def test_too_short_is_nothing(): ...                     # 30 ms -> []
def test_one_tone_alone_is_nothing(): ...                # 697 Hz only
def test_twist_limits(): ...                             # row +12 dB -> []; row +6 dB -> key; column +6 dB -> []
def test_quiet_tones_are_nothing(): ...                  # -45 dBFS -> []
def test_a_held_key_is_one_digit_a_second_press_two(): ...  # 400 ms -> ['5']; 80 on, 60 off, 80 on -> ['5', '5']
def test_heard_through_noise(): ...                      # noise 15 dB under the tones -> the key
def test_speech_is_never_a_key(): ...                    # fixtures question1-3.wav at 8 kHz -> []
def test_a_three_note_chord_is_not_a_key(): ...
```

- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `test_phone_dtmf.py`. Expect a pass.
- [ ] **Step 5: Ask the owner before committing.** Message: `feat(phone): a DTMF tone detector for PBXs that pass keys
  as sound`.

### Task 9: The keypad phase

**Starts only once `fix/phone-keys` is in this branch** (see Global Constraints).
- The phase assumes that after a key, the media still delivers the caller's audio.
- If a test here fails because the audio stops after a `Digit`, that is the `fix/phone-keys` bug. Stop and report it;
  don't fix it in this task.

**Files:**
- Create: `server/phone/keypad.py`
- Modify: `server/phone/media.py`: `SharedMedia`
- Test: `server/tests/test_phone_keypad.py`

**Interfaces:**
- **Consumes:** `Check` (Task 7), `DtmfDetector` (Task 8), `Pacer`, and the clips of `VERIFIED_KINDS`.
- **Produces:**

```python
class SharedMedia(CallMedia):      # wraps a CallMedia; every events() reader continues one underlying iterator,
                                   # and a reader that stops never closes it; send and hang_up pass through
@dataclass(frozen=True)
class KeypadResult:
    outcome: Literal["verified", "refused", "idle", "limit", "caller", "error"]
    user_id: str | None = None     # set only for "verified"
KEY_WAIT_S, KEYPAD_MAX_S, MAX_ENTRY, TRIES = 10.0, 60.0, 12, 3
class KeypadPhase:
    def __init__(self, media: CallMedia, clips: dict[str, list[bytes]], check: Callable[[str, str], Awaitable[Check]],
                 *, clock, sleep, started_at: float, max_call_s: int): ...
    async def run(self) -> KeypadResult: ...
    async def quiet(self) -> None: ...   # stops its pacer; the service calls it after open_call, just before CallSession
```

- **The rules, in order:**
  1. **Prompts.** Its pacer starts at once and plays `greeting`, then `ask_id`.
  2. **Where keys come from.** `Digit` events and `DtmfDetector` over `Audio`. Whichever source gives the first digit
     is the only source for the rest of the call.
  3. **Editing an entry.** A key cuts the prompt that is playing. `*` clears the entry. `#` ends it, and `#` on an
     empty entry is ignored. After `MAX_ENTRY` keys, digits are dropped until `#` or `*`.
  4. **Asking and checking.** After the id comes `ask_pin`. After the PIN comes `check(id, pin)`; keys are ignored
     while it runs, and the pacer keeps sending.
  5. **What the check says:**
     - `verified`: return, with the pacer still running.
     - `mismatch` (which includes a right PIN that failed a check): `not_matched`, then `ask_id`. The `TRIES`th
       mismatch plays `goodbye` and ends `refused`.
  6. **No key.** `KEY_WAIT_S` with no key, counted from the end of the prompt or the last key, replays the current
     prompt. A second wait in a row plays `goodbye` and ends `idle`.
  7. **Time limit.** At `KEYPAD_MAX_S` from the phase's start, or at `max_call_s` from `started_at`, whichever comes
     first, `goodbye` plays and the phase ends `limit`.
  8. **Hang-up and failure.** `HungUp` ends it `caller` at once. A `check` that raises plays `busy` and ends `error`.
  9. **Endings.** Every ending except `verified` plays its clip out, stops the pacer, and returns. Nothing logs a key.

- [ ] **Step 1: Write the failing tests** (fake clock; a fake media with scripted `Digit` and `Audio` events; a fake `check`)

```python
async def test_id_then_pin_is_checked_once(): ...        # keys "123456#1357#" -> check("123456", "1357"); verified
async def test_star_clears_and_empty_hash_is_ignored(): ...  # "12*#123456#1357#" -> check("123456", "1357")
async def test_an_entry_stops_at_12_keys(): ...
async def test_three_mismatches_refuse(): ...             # clips in order greeting, ask_id, ask_pin, not_matched, …, goodbye; 3 checks
async def test_a_right_pin_refusal_is_a_try_like_any_mismatch(): ...  # fake check: Check('mismatch') for the right
    # id and PIN, 3 times -> not_matched after each, then goodbye; 'refused'; only greeting, ask_id, ask_pin,
    # not_matched and goodbye clips played (the notice and the counts are Task 7's and Task 10's tests)
async def test_silence_repeats_the_prompt_once_then_ends(): ...  # ask_id again after 10 s, goodbye after 10 more; 'idle'
async def test_the_phase_ends_at_60_s(): ...              # a key every 5 s, never '#' -> goodbye at 60 s; 'limit'
async def test_the_phase_counts_toward_the_longest_call(): ...   # started_at 30 s earlier, max_call_s 60 -> 'limit' at 30 s
async def test_a_key_cuts_the_prompt(): ...
async def test_tones_in_the_audio_are_keys(): ...         # dtmf_pcm frames -> the same check arguments
async def test_one_press_from_both_sources_is_one_digit(): ...   # Review Focus 1: Digit('5') and its tones 20 ms apart
async def test_never_a_gap_over_40_ms(): ...              # real clock, a 0.5 s check: max gap between sends <= 0.040
async def test_caller_hangs_up_mid_entry(): ...           # 'caller'; check never called
async def test_a_failing_check_says_busy(): ...           # 'error'
async def test_shared_media_reads_on_where_the_last_reader_stopped(): ...
async def test_keys_are_never_logged(caplog): ...         # canary digits absent from caplog.text
```

- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `test_phone_keypad.py`, `test_phone_pacer.py` and `test_phone_audiosocket.py`. Expect a pass.
- [ ] **Step 5: Ask the owner before committing.** Message: `feat(phone): the keypad phase: phone id, PIN, three tries,
  timers, both key sources`.

### Task 10: Verified calls, end to end

**Files:**
- Modify:
  - `server/phone/service.py`, `server/phone/call.py` and `server/phone/store.py`
  - `server/routers/phone_admin.py`: `_closed_reason`
  - `server/routers/chat_sessions.py`: session meta gains `"channel"`
  - `src/components/ChatSidebar.jsx`: a lucide `Phone` icon with `aria-label="Phone call"` before the title when
    `s.channel === 'phone'`
- Test:
  - `server/tests/test_phone_call.py`, `server/tests/test_phone_store.py` and `server/tests/test_phone_service.py`
    (additions)
  - `server/tests/test_phone_verified_calls.py`
  - `src/components/ChatSidebar.phone.test.jsx`

**Interfaces:**
- **Consumes:** Tasks 2, 3, 7 and 9.
- **Produces (call.py):**
  - `turn_request(line, session_id, cfg, text, *, user_id: str | None = None)`. With None it is the line's service
    user.
  - `CallSession(media, line, clips, session_id, deps, *, user_id=None, opening=None, started_at=None)`:
    - `user_id`: whom `begin` and every `TurnRequest` run as;
    - `opening`: a `(clip kind, its text)` pair, played first and seeded as `_said`; the default is `("greeting",
      line.greeting)`;
    - `started_at`: the `deps.clock()` value at connect, which the call limit and the stats count from.

    A verified caller whose budget runs out mid-call hears `closed` and the call ends `budget`, as in phase 1. The
    caller's own budget is the one charged.
- **Produces (store):**
  - `start_call(conn, line) -> str`: the row only, with `project_id`, for a verified line at keypad start.
  - `open_call(conn, line, *, session_id, now_ms, call_id=None, caller_user_id=None) -> str`. With a caller:
    - the chat is owned by them, with title `f"Phone call · {line.name}"`, `title_source='person'`,
      `channel='phone'` and the line's `scope_project_id`;
    - the greeting is its first message;
    - the row `call_id` gets `session_id` and `caller_user_id`.
- **Produces (service):**
  - **`_gate`:**
    - on a `verified` line it skips the line's budget check;
    - it closes a verified line that lacks any of `VERIFIED_KINDS` (log reason `clips`);
    - `_closed_reason` mirrors both rules (`'budget'` only for `anyone` lines; `'clips'`).
  - **`_handle` on a verified line** branches inside the existing `try`/`finally` that follows `_take_slot`:
    - `_read_ahead` still starts at the slot for both access modes, so the line's prompt is read while the welcome and
      the keypad prompts play (spec §5.2 step 1);
    - the `finally` still runs `_give_up` and `_free_slot` on every ending, the keypad's refusals included.

    The steps:
    1. `start_call`, bounded by `GATE_S`; a failure plays `busy`.
    2. `live.quiet()`, then `KeypadPhase(SharedMedia(media), clips, check, started_at=<connect time>,
       max_call_s=line.max_call_s).run()`. `check` wraps `verify.check_caller(..., deployment_budget=gate.budget,
       told=<one set for this call>)`.
    3. On any outcome but `verified`: hang up, then `close_call(end_reason=outcome, turns=0, stats=[])`. A refused
       row names no caller.
    4. On `verified`:
       - `open_call(call_id=..., caller_user_id=user)`, with the keypad pacer still sending;
       - then `keypad.quiet()`;
       - then `CallSession(shared, ..., user_id=user, opening=("verified", DEFAULT_CLIP_TEXTS["verified"][0]),
         started_at=<connect time>)`;
       - then `close_call`.

       If `open_call` fails or passes `GATE_S`: the `busy` clip, the hang-up, and the row closed as `error`.
    5. **Phase 1's two rules hold in the keypad phase too:**
       - a `stop()` during it records `shutdown`, not the keypad's own outcome;
       - nothing is sent after the `0x00`. `stop()`'s hang-up must also stop the keypad's pacer, not only the
         keep-alive.
  - An `anyone` line runs exactly as in phase 1.

- [ ] **Step 1: Write the failing tests**

```python
# test_phone_call.py
async def test_turns_run_as_the_given_user(): ...         # begin(user_id=caller); every req.user_id == caller
async def test_an_opening_clip_replaces_the_greeting(): ...  # first audio is 'verified'; greeting never sent
async def test_the_limit_counts_from_the_calls_start(): ...  # started_at 50 s before run, max_call_s 60 -> goodbye at 10 s
async def test_a_verified_callers_budget_ends_the_call_as_in_phase_1(): ...  # end 'budget', `closed` clip played
# test_phone_verified_calls.py (scratch pool, the real CallSession with fakes, media scripted Digit/markers)
async def test_a_verified_call_is_the_callers_chat(pool, real_call, member_with_pin): ...
    # keys arrive as Digit (0x03) events, then the question's audio, which must still be heard (fix/phone-keys);
    # row: caller_user_id == member, project_id == the line's, end 'caller', turns 1
    # chat: owner member, channel 'phone', title 'Phone call · Front desk', scope the project, first message the greeting
    # spent_today(member) > (0, 0); spent_today(line user) == (0, 0)
    # GET /v1/chat/sessions as the member lists it with "channel": "phone"
async def test_the_read_ahead_matches_the_callers_turn(pool, ...): ...
    # first_request(turn_request(line, sid, cfg, "", user_id=service)) and (…, user_id=member): messages and tools equal
async def test_a_verified_line_ignores_the_lines_budget(pool, ...): ...
async def test_an_anyone_line_is_unchanged(pool, real_call): ...     # no ask_id clip; chat owned by the line user
async def test_three_mismatches_record_refused(pool, ...): ...       # row 'refused', no session, length > 0, project_id set
async def test_a_right_pin_non_member_hears_not_matched_and_the_inbox_says_why(pool, real_call, outsider_with_pin): ...
    # the right id and PIN keyed 3 times: not_matched after each try, then goodbye; row 'refused', caller_user_id NULL;
    # one 'phone.refused' notice: "A call to Front desk couldn't start: you aren't a member of its project";
    # the outsider's failures == 0 and locked_until NULL; the line's verify_failures == 0
async def test_a_right_pin_over_budget_hears_not_matched_and_the_inbox_says_why(pool, real_call, ...): ...
    # the same, with "…couldn't start: your daily limit is used up"
async def test_a_line_missing_its_keypad_clips_is_closed(pool, sessions): ...   # Review Focus 3
async def test_the_canary_is_nowhere(pool, real_call, caplog, ...): ...
    # id '731864', PIN '86420975': no \b…\b match in caplog.text or any text/jsonb column of chat_sessions,
    # chat_messages, phone_calls (stats included) or notifications (phone_identities left out)
async def test_no_gap_over_40_ms_from_connect_to_the_answer(pool, ...): ...  # real clock and scrypt; FakeMedia.sent_at
async def test_another_call_keeps_its_pace_while_one_verifies(pool, ...): ...
async def test_a_web_turn_during_the_call_is_sorry_not_a_crash(pool, ...): ...  # Review Focus 4: a streaming web turn
                                                                   # holds the chat -> the phone turn plays sorry, call goes on
async def test_deleting_the_line_keeps_the_callers_chat(pool, ...): ...  # spec §5.8: still channel 'phone', its title kept
async def test_a_verified_call_reads_the_prompt_ahead(pool, ...): ...  # router.read_prompt called once, before the keypad ends
async def test_a_stop_during_the_keypad_records_shutdown(pool, ...): ...
async def test_no_audio_after_the_hang_up_on_keypad_endings(pool, ...): ...  # refused, idle, limit, error and stop, each
                                                                   # checked with no_audio_after_the_hang_up(media)
async def test_open_call_failing_after_a_match_says_busy(pool, ...): ...  # row closed 'error'; no chat left behind
```
```jsx
// ChatSidebar.phone.test.jsx
it('marks a phone call with a phone icon', ...)
```

- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** every `test_phone_*.py`, `test_chat_sessions*.py`, `test_chat_turns.py` and the ChatSidebar
  tests. Expect all to pass, with the anonymous path unchanged.
- [ ] **Step 5: Ask the owner before committing.** Message: `feat(phone): verified calls: the keypad, then a chat that
  is the caller's own`.

### Task 11: The fake PBX's keys, and the docs

**Files:**
- Modify:
  - `scripts/phone_fake_pbx.py`
  - `docs/PHONE_LINES.md`, `docs/USER_GUIDE.md`, `docs/TESTING.md` and `CHANGELOG.md` (Unreleased)
- Test: `server/tests/test_phone_fake_pbx_keys.py`, which loads the script by path; the script still imports nothing
  from the app

**Interfaces:**
- **Produces:** `--keys "123456#1357#"`, `--keys-as {event,tone}` (default `event`) and `--keys-at SECONDS`, built on
  two module functions the test calls: `keys_frames(keys: str) -> list[bytes]` and `tone_pcm(keys: str) -> bytes`.
  - The default is the first time the received audio goes quiet for 1 s, after the greeting and `ask_id`.
  - Keys go one every 0.3 s: as `0x03` frames, or as 80 ms of the key's two tones at -10 dBFS each in the audio.
  - The questions play after the received audio next goes quiet.
- **Docs:**
  - **`PHONE_LINES.md`:**
    - doors, managers and attachments (spec §5.1 as prose);
    - the keypad (phone id, `#`, PIN, `#`) and the limits;
    - the two key sources: `0x03` events, which real calls showed for softphones through both `AudioSocket()` and
      `Dial(AudioSocket/...)`, and tones in the audio, for handsets whose keys arrive as beeps;
    - spec §5.10's note: keep the PBX's DTMF logging off, or treat its logs as holding PINs;
    - the upgrade: existing lines become "anyone"; set an extension and managers.
  - **`USER_GUIDE.md`:** Settings → Phone, the Phone lines page, a project's Phone tab, and the console's extension
    and managers.
  - **`TESTING.md`:** the new fake-PBX rows.
  - **`CHANGELOG.md`:** an Unreleased entry that says what a person can do in the app, not what the API supports.

- [ ] **Step 1: Write the failing tests**

```python
def test_event_keys_are_digit_frames(): ...   # keys_frames("12#") == [frame(0x03, b"1"), frame(0x03, b"2"), frame(0x03, b"#")]
def test_tone_keys_are_heard_by_the_app(): ...  # DtmfDetector().push(script.tone_pcm("12#")) == ["1", "2", "#"]
```

- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement, and write the docs.** Use only example addresses (`192.0.2.10`) and the example extension
  `810`.
- [ ] **Step 4: Run** the test, then `python scripts/phone_fake_pbx.py --help`. Expect a pass, and the new options
  listed.
- [ ] **Step 5: Ask the owner before committing.** Message: `feat(phone): fake PBX keys (events and tones); docs for
  members-only lines`.

### Task 12: The walk (done = every row of spec §5.1 passes in the running app)

No new code. Keep the evidence (screenshots and notes) in `.superpowers/sdd/2026-11-26-members-only-lines/walk/` in
the main checkout: the scratchpad is wiped on reboot.

- [ ] **Step 1: Start a stack that can't touch the owner's.**
  - A throwaway Keycloak on :18081 with four users: Admin, Manager M, Maintainer P and Reader R.
  - A scratch database.
  - The backend from this worktree on a free port, with `PHONE_AUDIOSOCKET_LISTEN=127.0.0.1:<free port>` (not 9092).
  - The Vite dev server.
  - Fakes or a private `ollama serve` for the model, never 127.0.0.1:11434.
- [ ] **Step 2: Walk each row of §5.1, naming the control.**
  1. **Admin:**
     - Admin → Phone lines → **New line**: name, **Extension** `810`, model, voice, welcome, limits, tokens a day. There
       is no project picker. Save.
     - In the line's editor, **Managers**: pick M, then Save.
     - Edit any line's welcome from the console.
  2. **M:** profile menu → **Phone lines**. Change the welcome, the voice (the engine is fixed), the longest call and
     the calls at once. Use **Line is on** and **Hear the welcome**.
  3. **M, also a maintainer of A:** A's page → **Phone** tab → **Put this project on a line**. Pick the line, "Answers
     as", and **Verified users only**. Check that "Anyone" shows the warning.
  4. **P:**
     - A's page → **Phone**: change access and profile, then **Save**.
     - **Take off the line**, and confirm.
     - M puts it back.
  5. **R:** Settings → **Phone**. See the phone id; set, change and remove the PIN; set it again.
  6. **Caller:** `scripts/phone_fake_pbx.py <line id> question1.wav --address 127.0.0.1:<port> --keys "<R's
     id>#<PIN>#"`.
     - Run it once with `--keys-as event` and once with `--keys-as tone`. Each hears the greeting, the prompts,
       "Thank you…" and an answer.
     - With a wrong PIN three times: a `refused` row.
  7. **R after the call:** the chat sidebar shows the phone icon and `Phone call · <line name>`. Open it, type a follow-up,
     and get an answer.
  8. **Calls views:**
     - M → Phone lines → **Calls**: the verified row shows R's name and no words.
     - Switch the line to "Anyone", call again: that row's words open.
     - Admin → **Calls** shows the same.
- [ ] **Step 3: Run the full gates.** Full pytest on the scratch database, `npx vitest run`, `npx eslint .` and
  `npm run build`. Expect all green.
- [ ] **Step 4: Report** per row: the control used, what happened, and the evidence file.
  - Answer: "Can the user do what they asked for, start to finish, without curl?"
  - Name what is left for the owner before release (spec §8.4): a real call with keys on their own line. A softphone
    is already known to send `0x03`, so this checks the whole sign-in from a softphone, and checks that a handset's
    beeps reach the tone detector. We never touch the PBX.
- [ ] **Step 5: Add the walk's facts to `docs/TESTING.md`, and ask the owner before committing.**
