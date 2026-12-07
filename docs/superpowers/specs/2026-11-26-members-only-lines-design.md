# Members-only phone lines: design

Status: draft for the owner's review, 2026-11-26. Builds on phase 1
([2026-11-20-phone-lines-design.md](2026-11-20-phone-lines-design.md)), which is
deployed: a line is tied to one project at creation and anyone who dials it reaches
that project's documents.

## 1. What this is and why

Phase 1 lines are public doors: whoever dials gets the project. That fits a hotel's
opening hours, not a team's internal documents. The owner wants lines that a
project's own people can call and be known on, and a split of the work that matches
who owns what:

- the **admin** owns the doors (the extension, the model, the cost) and decides who
  manages each one;
- a **line manager** looks after a door (its greeting, voice and limits);
- the **project side** decides whether its project is on a door, with which
  profile, and who may come in: **anyone**, or **verified users only**;
- a **verified caller** keys in their phone id and PIN, and the call is theirs: it
  lands in their own chat history, marked as a phone call.

## 2. Goals, non-goals, anti-goals

### Goals

1. An admin creates a line with no project, gives it an extension that is unique
   among lines (so the console's dialplan snippet is right as pasted), and assigns
   line managers.
2. A line manager edits their line's greeting, voice, longest call and calls at
   once, and reads its calls, without being an admin.
3. A line manager who is a maintainer or owner of a project puts that project on
   their line, with a profile, and chooses "anyone" or "verified users only".
   The project's maintainers and owners can change that choice, change the profile
   or take the project off, whether or not they manage the line.
4. A person sets a phone PIN in Settings and sees their phone id there.
5. On a verified-only line, a caller keys in phone id and PIN; a match starts the
   conversation as that person; the call appears in their chat history as a phone
   call, and they can continue it in the web app.
6. The deployed line keeps working unchanged through the upgrade.

### Non-goals (this step)

- A language menu, or choosing a profile or project, by keypad (phase 2 of the
  2026-11-20 spec keeps them).
- Callers without an app account (the owner's "permissions to non-users" idea).
- More than one project per line.
- Caller numbers (AudioSocket doesn't carry them; see 4.1).
- The personal assistant (planned after this).

### Anti-goals: a failure even if everything else works

- A key, a phone id or a PIN in any log, transcript, prompt, stored message or
  model request.
- A way to learn which phone ids exist, or whether an id is locked.
- A verified call reading documents its caller can't read in the web app.
- The live line going quiet or changing behaviour at the upgrade.
- Losing phase 1's cold-start fix: the line's prompt is read while the welcome
  plays (Task 19), which needs the prompt's opening part to be the same for every
  call on a line. Nothing about the caller may enter it.

## 3. Facts this rests on (from the code at `b1fbcf9`)

- `phone_lines` holds `project_id`, `profile_id`, `model_id`, `voice`, `greeting`,
  `max_call_s`, `max_calls` and a `service_user_id` (a `users` row with
  `kind='line'`). The line's daily token budget is that service user's
  `inference_daily_token_budget` (`server/phone/store.py:125-148`).
- Attaching makes the line's service user a **reader** of the project
  (`store._attach` → `put_member(..., "reader", line=True)`). Today only an admin
  who is also a maintainer or owner of the project may attach
  (`server/routers/phone_admin.py:412`, `:450`; `admin_ok=False`).
- Admission (`server/phone/service.py:_handle`, `_gate` :660-684): line on, project
  attached, the service user's project role, the line's budget, the model offered;
  then the caps; then `open_call`, which inserts the chat session (owned by the
  service user), the `phone_calls` row and the greeting message, before the
  greeting plays.
- A turn must be run by its session's owner (`server/chat/store.py:204`,
  `NotOwner`). Budget is charged to the turn's user
  (`server/services/inference_budget.py`).
- AudioSocket digits (`0x03`) are parsed (`server/phone/audiosocket.py:74`) and
  dropped in `server/phone/call.py:532` with a log line that does **not** print the
  digit. Asterisk ends a call after about 2 s with no audio from the app; the
  keep-alive covers the caller until the pacer takes over (`live.quiet()`).
- `chat_sessions` has no channel column; the sidebar lists `WHERE user_id = me`
  (`server/routers/chat_sessions.py:129-155`).
- Every phone route is admin-only (`/v1/admin/phone/*`). There is no per-user PIN or
  phone id anywhere. Per-user routes live under `/v1/auth/me…`. The highest
  migration is 033.
- **Unknown:** whether key presses reach the app as `0x03` messages. In every real
  call so far no key was pressed. An analogue handset may deliver keys only as
  tones in the audio, depending on how the PBX is set up.

## 4. Approaches considered

### 4.1 How a caller proves who they are

| Way | What it gives | Verdict |
| --- | --- | --- |
| **A. Keypad in the app** at the start of the call: phone id, then PIN | An identity, checked by the app, with the app's own limits | **Chosen** |
| B. A PIN in the dialplan (Asterisk `Authenticate()`) | One shared code per extension, kept in the PBX; no identity | Rejected |
| C. The caller's number | Not carried by AudioSocket; easy to fake | Rejected |

### 4.2 Whose call is a verified call

| Way | Verdict |
| --- | --- |
| Stored under the line, labelled with the caller, outside the caller's history and budget | My first proposal; replaced by the owner |
| **The caller's own chat**, marked as a phone call | **The owner's choice (2026-11-26)** |

The owner's choice means a verified call **runs as the caller**: the session is
theirs, so every turn runs with their user id (`begin_turn` requires it). Four
things follow; the owner confirmed the first, second and fourth (section 8):

1. **Budget:** the caller's own daily budget pays for the call.
2. **Document access:** the search uses the caller's own project role. So
   "verified" should mean a member of the attached project. Any app user with a PIN
   would mean either refused searches, or a new path around project membership.
3. **Continuing on the web:** the chat is scoped to the project. A member can open
   and continue it; a non-member would hit a wall. Membership avoids that too.
4. **Who can read it:** the words become the caller's private chat. Other people's
   chats are not readable by admins in the web app today, so Admin → Calls and line
   managers see the call's row (time, length, end reason, timings, caller's name)
   but not its words.

## 5. Design

### 5.1 Who does what, and where

The owner's rule: every step names the control that performs it.

| Who | Step | Where |
| --- | --- | --- |
| Admin | Create a line: name, **extension**, model, voice, greeting, limits, daily tokens. No project | Admin → Phone lines → New line |
| Admin | Add or remove line managers (a person picker over `/v1/users/lookup`) | the line's editor, "Managers" |
| Admin | Everything a manager can do, on every line | Admin → Phone lines |
| Line manager | Edit greeting, voice, longest call, calls at once; switch the line on or off; hear the welcome | **Phone lines** page (new; in the profile menu, shown only to someone who manages a line) |
| Line manager | Read the line's calls (words for anonymous calls; the row only for verified ones) | same page, Calls |
| Line manager who maintains or owns a project | Put the project on the line: profile (any profile that is on), access "anyone" or "verified users only", with the warning for "anyone" | the project's page, new **Phone** section ("Put this project on a line": lists the free lines they manage) |
| Project maintainer or owner | See which line the project is on; change access or profile; take it off | the project's page, Phone section |
| Person | See their phone id; set, change or remove their PIN | Settings → **Phone** (new section) |
| Caller on a verified line | Key phone id `#`, then PIN `#` | the phone |
| Caller after the call | Find the call in their history (phone icon, "Phone call · line name"), open it, continue typing | chat sidebar |

The model, extension and daily tokens stay with the admin: they are the
deployment's cost and plumbing. (My call.)

### 5.2 A verified call, step by step

1. Connect, the line checks (on, a project attached, model offered), the caps:
   as today. The line's prompt is read while the welcome plays, as today.
2. The welcome plays, then a clip: "Please key in your phone id, then hash."
3. **Keypad phase.** The pacer runs (prompts, then silence), so Asterisk never sees
   2 s without audio. The recognizer and the voice detector are off. Keys are
   collected in memory only. `#` ends an entry; `*` clears it. 10 s with no key
   repeats the prompt once, then the call ends. The whole keypad phase is capped at
   60 s and counts toward the line's longest call, so a stranger pressing a key
   every few seconds can't hold one of the line's call slots.
4. "Now your PIN, then hash." Then the check (5.4). On a mismatch: "That didn't
   match. Please try again." and back to step 2. After 3 mismatches in a call:
   the goodbye clip, hang-up, `end_reason = 'refused'`.
5. On a match, the caller checks: the person is active, has the `chat` capability,
   is a member of the attached project (reader or above), and is within their
   budget. These run on **every** attempt (against a dummy when the id or PIN is
   wrong), so a right PIN can't be told apart by timing. A caller who keyed the
   right PIN but fails a check hears the **same** mismatch line as everyone else:
   telling them the reason would tell a stranger who guessed the PIN that the guess
   was right, and that id and PIN would work on any line where the person is a
   member. The real reason goes to the person's inbox instead, once per call ("A
   call to <line> couldn't start: your daily limit is used up" / "…you aren't a
   member of its project"), which also warns them if it wasn't them. It uses up one
   of the call's 3 tries but is not a failure: no lockout count.
6. `open_call` now runs, with the session **owned by the caller**, scoped to the
   project, with the attachment's profile, `channel = 'phone'`, and the call row's
   `caller_user_id` set. Then "Thank you. What would you like to know?" and the
   conversation runs as phase 1, every turn as the caller.

On a verified call the line's own daily-token check in the gate is skipped (the
caller's budget applies, step 5). The line's service user stays a reader of the
project on every line: the gate's role check, the open-line model join and the
prompt read-ahead depend on it.

An "anyone" line skips steps 2–5 and behaves exactly as today (the session owned by
the line's service user). The deployed line becomes an "anyone" line at the upgrade.

The search before every answer (Task 18) and the tool calls run as the caller. The
prompt's opening part gets nothing about the caller, so step 1's early read still
matches.

### 5.3 Where the keys come from

Two sources, both built in this step, both producing the same `Digit` events:

- AudioSocket's `0x03` message, for a PBX that turns key presses into events;
- **a tone detector in the app** (Goertzel on the 8 kHz audio), for a PBX that
  passes the beeps through as sound. The owner expects their PBX to be one of these,
  and an open-source app shouldn't need every deployer to configure DTMF.

The detector listens **only during the keypad phase** (and, later, while a
`collect_digits` tool waits). During the conversation it is off, so voices, music
or a TV can't be mistaken for keys there. It still needs the usual guards: both
tones present, their loudness balance ("twist") within limits, other frequencies
quiet, and a minimum duration, with one digit per press.

The keypad phase doesn't care which source a digit came from. The PIN step is
**not** a tool the model calls: it runs before the model is involved, so a PIN never
reaches the model, its provider or a stored message.

### 5.4 Phone id and PIN

- **Phone id:** 6 random digits, unique, assigned when the person first opens
  Settings → Phone or sets a PIN. Never sequential. Shown in Settings.
- **PIN:** 4 to 8 digits. Refused if all one digit or a straight run (`1234`,
  `9876`). Stored as `hashlib.scrypt` (n=2^14, r=8, p=1, 16-byte random salt),
  compared with `hmac.compare_digest`. Setting it needs a signed-in session.
  Removing it means verified lines no longer let the person in.
- **Same reply for everything:** an unknown id, a wrong PIN, a locked id, a
  non-member and an over-budget caller all hear the same mismatch line, after the
  same work: the hash is checked against a dummy when the id is unknown.
- **Limits:** 3 tries per call. Per person: 5 failures within 15 minutes locks the
  id for 15 minutes (timed, so a stranger can only delay a person, never lock them
  out for good); the person gets one notice in their inbox ("Someone keyed your
  phone id with a wrong PIN; phone sign-in is paused for 15 minutes"). Per line: 20
  failures within 10 minutes pauses verification on that line for 10 minutes (the
  caller hears the mismatch line) and tells the admins once. This stops a caller
  trying one common PIN against many ids.
- **Never recorded:** keys, ids and PINs stay out of logs, transcripts, stats and
  messages. Logs say "verified as `<user uuid>`" or "verification failed".

### 5.5 Data (migration 034)

- `phone_identities`: `user_id` (PK, FK users ON DELETE CASCADE), `phone_id` TEXT
  UNIQUE (6 digits), `pin_hash` TEXT NULL, `pin_set_at`, `failures` INT,
  `failures_since`, `locked_until`.
- `phone_line_managers`: `line_id`, `user_id` (PK both; both cascade), `added_by`,
  `added_at`.
- `phone_lines`: add `extension` TEXT NULL UNIQUE (digits only; NULL until the
  admin sets one, and the snippet shows an example until then), `access` TEXT NOT
  NULL DEFAULT 'anyone' CHECK IN ('anyone','verified'), `attached_by`,
  `attached_at`, and a per-line failure counter for the 5.4 pause.
- `phone_calls`: add `caller_user_id` UUID NULL (FK users ON DELETE SET NULL) and
  `project_id` UUID NULL (FK projects ON DELETE SET NULL; the project attached when
  the call came in; filled from the line for phase 1 rows); widen the `end_reason`
  CHECK with `'refused'`.
- `phone_line_clips`: widen the `kind` CHECK with `ask_id`, `ask_pin`,
  `not_matched`, `verified`.
- `chat_sessions`: add `channel` TEXT NULL CHECK IN ('phone'). Phase 1 call
  sessions are set to `'phone'` too (they belong to line users and never show in a
  person's list).

### 5.6 API

- **Admin** (`/v1/admin/phone`): create and edit lose the project and profile;
  gain `extension` and `managers`. Attaching moves to the routes below, where an
  admin follows the same rule as anyone (maintainer or owner of the project).
- **People** (new, `/v1/phone`, signed in):
  - `GET /lines`: the lines I manage, and the lines my maintained or owned
    projects are on;
  - `PATCH /lines/{id}`: greeting, voice, longest call, calls at once, on or off
    (managers);
  - `PUT /lines/{id}/attachment` `{project_id, profile_id, access}`: a manager who
    is a maintainer or owner of that project, on a free line; or a maintainer or
    owner of the already-attached project, to change profile or access;
  - `DELETE /lines/{id}/attachment`: a manager, or a maintainer or owner of the
    attached project;
  - `GET /lines/{id}/calls`, `GET /calls/{id}`: a call's row is visible to the
    line's managers and to the maintainers and owners of **the call's** project
    (`phone_calls.project_id`, not whatever is attached now). The words of an
    anonymous call are visible to the call's project's maintainers and owners, and
    to a manager who is a member of that project. A verified call's words: only
    its caller, in their chat. Admins see every row, and every anonymous call's
    words, as today.
- **Me** (`/v1/auth/me/phone`): `GET` (phone id, PIN set or not), `PUT /pin`,
  `DELETE /pin`. Never says whether the id is locked (the inbox notice does).

### 5.7 The deployed line at the upgrade

Migration 034 keeps every existing line's project and profile, sets `access =
'anyone'`, leaves `extension` NULL and adds no managers. Calls to it behave
exactly as before. The admin then fills in the extension and adds managers.

### 5.8 Deleting

- Deleting a call (Admin → Calls, or a manager) removes the call row. For an
  anonymous call it also removes the line user's chat, as today. For a verified
  call it never touches the caller's chat; only the caller deletes that, from
  their history.
- Deleting a line removes its call rows. A verified call's chat survives, still
  marked as a phone call; its title was set at the start (`Phone call · <line name>`), so the line's name stays readable.
- Deleting a caller's chat leaves the call row (its `session_id` goes NULL).

### 5.9 Who manages what, in detail

- An admin counts as a manager of every line. On a project's page, an admin who is
  a maintainer or owner of that project sees every free line.
- A manager changes the voice and accent **within the engine the admin set** for
  the line. The engine decides the cost (Kokoro is local; Google's voices are
  billed per reply), and the engine stays the admin's.

### 5.10 The PBX's own logs

Asterisk can log key presses at its higher verbosity levels. The app can't control
that, so `docs/PHONE_LINES.md` gets a note: keep the PBX's DTMF logging off, or
treat its logs as holding PINs.

## 6. Testing

- Unit and integration tests on the scratch database, red first, as in phase 1.
- The fake PBX (`scripts/phone_fake_pbx.py`) gains a `--keys "123456#1357#"` option
  that sends `0x03` messages at a set time, so the keypad phase is tested end to
  end without a phone.
- Proofs to include: no digit in any log line, transcript or stored row (a canary
  PIN searched for in the captured logs and the database after a call); the same
  reply and similar timing for an unknown id and a wrong PIN; the lockout and its
  timed expiry; the line pause; Asterisk's 2 s rule never tripped during the keypad
  phase (no gap over 40 ms in the outgoing audio); the deployed-line upgrade
  (migrate a phase 1 database, place an anonymous call, same result); a verified
  call's turns charged to the caller and listed in their sidebar.
- A walk in the running app for each row of 5.1's table, then a real call with keys
  on the owner's line.

## 7. Left to the builder

The prompt wording, the clip texts beyond those quoted, the Phone page's layout,
where exactly the Phone section sits on the project's page, the test file split,
and the task order (a natural split: lines as doors with managers and attachment;
then phone id and PIN; then the keypad phase, the tone detector and verified calls).

## 8. Decided by the owner (2026-11-26, "go ahead with your recommendations")

1. **Who counts as verified:** a member of the attached project (reader or above)
   with a phone PIN.
2. **Whose budget:** the caller's own; the line's daily tokens cap only anonymous
   calls.
3. **Who reads a verified call's words:** only the caller. Admins, managers and
   maintainers see the row (time, length, end reason, timings, caller's name), not
   the words.

4. **The tone detector is built in this step** (2026-11-26: the owner expects
   their PBX not to turn key presses into events). A key test on a real call, from
   a handset and a softphone, still checks both sources before release.
