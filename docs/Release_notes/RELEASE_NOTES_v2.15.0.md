# v2.15.0 — Phone lines, rich Markdown, and a reader that no longer stalls

**You can now ring a number and talk to an assistant that knows a project,
and chat replies finally look like documentation.** A phone line is the same
conversation as Talk, run on the server over Asterisk. It can be open to anyone
or limited to members, who key a phone id and PIN first. Replies, the Markdown
reader and a PDF's Markdown view colour code, draw diffs and callouts, and draw
` ```mermaid ` fences as diagrams.

**Reading no longer stalls.** A giant Markdown table used to beat the reader's
15 s timeout and push it onto the browser's voice. A batch of sentences no longer
holds Kokoro for a minute while a phone caller hears silence. The browser
extension starts speaking within seconds. `TTS_LANES` lets a machine with cores
to spare render several things at once.

**Smaller things that were wrong:** page turns kept the old sentence position,
opening a document over plain HTTP threw an error, and a model's bare control
token could be shown as the whole reply.

## Added

### 📞 Phone lines

- **A call is the same conversation as Talk:** listen, think, speak, and a caller
  who talks over the answer cuts it in. It runs on the server over Asterisk's
  AudioSocket. English only. The listener is off until `PHONE_AUDIOSOCKET_LISTEN`
  is set, and only the peers in `PHONE_AUDIOSOCKET_ALLOW` may connect.
- **Admin → Phone lines → New line:** name, **Extension**, **Managers**, model,
  voice, welcome message, limits and daily tokens. The console shows the three
  dialplan lines to paste into Asterisk. A new line has no project and can't be
  switched on yet.
- **Profile menu → Phone lines:** a line's managers edit its welcome, voice,
  longest call and calls at once, hear the welcome, switch the line on or off and
  read its calls.
- **A project's Phone tab:** a maintainer or owner changes the assistant profile
  and **Who may call**, or takes the project off its line. Putting a project on
  a line also needs the person to manage that line. **Verified users only** is
  preselected; **Anyone** shows a warning.
- **Members-only lines.** Each person sees a six-digit **phone id** and sets a 4
  to 8 digit **PIN** in **Settings → Phone**. A caller keys the id and `#`, then
  the PIN and `#`, and the assistant answers as that person: only what they may
  read in the project, counted against their own token budget. The call is saved
  in their chat list as "Phone call · <line name>", where they can keep typing.
  A wrong id, wrong PIN, locked id, non-member or spent budget all hear the same
  "That didn't match". Three tries a call; five wrong PINs lock an id for 15
  minutes; twenty on one line pause its keypad for 10 minutes. Keys, ids and
  PINs are never kept in a log, transcript or notification.
- **The bell** rings in three cases only: the person when their id locks, the
  admins when a line's keypad pauses, and the person when their PIN was right but
  the call couldn't start (once per call, naming the reason).
- **A phone line looks up its documents for every question,** and a call's first
  answer comes sooner (9 to 11 s instead of 25 to 32 s on a CPU-only machine).
  The line's model is loaded when the listener starts and kept loaded while the
  line is on (`PHONE_MODEL_KEEP_ALIVE`, default 15 minutes; 0 turns it off).
- **Try a setup with no phone system:** `scripts/phone_fake_pbx.py` calls a line
  the way Asterisk does, and `--keys` presses keys as events or as tones.
- See [`docs/PHONE_LINES.md`](../PHONE_LINES.md).

### 📊 Admin → Calls

- A new **Calls** section lists the calls of every line, newest first, 25 at a
  time (**More** loads 25 more, up to the newest 200). **Transcript** opens one.
  A call in progress reads again about every 2 s (about every 10 s otherwise,
  only while the tab is visible). A transcript shows each turn's timing beside
  its own messages. A call in progress shows no turn count or timings until it
  ends.
- An anyone call's transcript shows to an admin, a maintainer or owner of its
  project, or a line manager who is a member of that project. A members-only
  call shows its row only, because its words are the caller's own chat.

### 🎨 Rich Markdown

- In chat replies, the Markdown reader and a PDF's Markdown view, code fences are
  coloured by language in light and dark, with a language label and **Copy**.
  `diff` and `patch` fences are coloured per line. `> [!NOTE]`, `TIP`,
  `IMPORTANT`, `WARNING` and `CAUTION` draw as boxed callouts, read aloud as
  "Warning: ..." rather than "[!WARNING]".
- **Mermaid fences draw as diagrams,** with **Show source** and **Open full
  size**. Mermaid runs in a sandboxed frame (`/mermaid/frame-<hash>.html`, no
  network, no access to the app), and its drawing reaches the page only as a
  picture. A diagram that fails shows its source and the error; in chat a **Fix
  diagram** button asks the model to correct it. The chat agent is told how to
  write diagrams that draw (not in Talk or phone calls).
- **Plain or HTML labels:** Admin → Deployment, or `DIAGRAM_HTML_LABELS`
  (default `false`, plain). HTML labels may not show on iPhone or in Safari.
- `docs/samples/rich-markdown-sample.md`, the attack set
  `docs/samples/hostile-mermaid.md`, and `scripts/diagram-check/`, which
  measures how often a model's diagrams parse.

### 🔊 Voices and read-aloud

- **Google's Chirp 3 HD voices can read the chat and Talk** (Admin → Chat options
  → Voice, or `CHAT_VOICE=chirp`). A sentence takes 0.6 to 0.8 s, against 2.3 s
  or more for Gemini-TTS. Same 30 voice names. No Sinhala voice: Gemini-TTS reads
  a Sinhala sentence when a Gemini model is set.
- **The English accent can be chosen:** American, British, Indian or Australian,
  by the admin (until then `GOOGLE_TTS_LANGUAGE`) and under **Settings → Chat →
  Reply accent**.
- **`TTS_LANES`** (default 1, unchanged) runs several Kokoro renders at once, each
  lane about 370 MB of RAM. On 24 cores / 32 threads: 2 lanes 1.37x the
  throughput, 4 lanes 1.73x. A single render is no faster. On 8 cores or fewer,
  keep 1.
- **File names, web addresses and underscores are read the way they're
  written** in chat read-aloud, Talk and calls: "Architecture dot md", "room
  underscore number". Decimals, versions and abbreviations keep their dots.

## Changed

- **A phone call no longer says "Still checking. Thanks for waiting."** The "Let
  me check." / "One moment." filler stays. `PHONE_CHECKING_S` is gone; a value
  left in `.env` is ignored.
- **Cloud requests reuse their connections** (Google speech and voice, and chat
  models), saving about 0.65 s of an all-Google Talk round.

## Fixed

- **A reply that is only a model control token is dropped** (`<|tool_response>`
  and the like), and the step is asked again once per turn. Before, it could be
  shown, saved or spoken as the whole reply. If it happens twice, the web chat
  says "The model sent no answer".
- **Next page, Previous page and typing a page number start the new page from its
  beginning.** Before, the new page could open at "49 / 56" and Play could
  silently skip the page you chose.
- **Opening a document over plain HTTP no longer throws an error in the
  background.** Indexing from the reader there says it needs https and points to
  a project's Documents tab (Upload files).
- **Attaching a text file in chat over plain HTTP no longer fails.**
- **A diagram whose renderer doesn't start says "If the app was just updated,
  reload the page."**
- **Read-aloud no longer stalls on a Markdown table.** A table is read as its
  column names, then one row at a time. Code blocks and diagrams are announced,
  not read, and list items are spoken apart.
- **A batch of sentences no longer keeps everyone waiting for Kokoro** (the
  extension and the audiobook export).
- **The browser extension starts speaking within seconds** (about 100 characters
  first, then growing chunks), and reads tables, lists and headings properly.
  MDN took about 37 s to start, now about 3 s (modelled, not timed with audio).

## Upgrading

- **Deploy in this order:** back up first (`docs/MAINTENANCE.md`, "Backup and
  restore"), rebuild the backend (`./startup.sh rebuild`), then publish the
  frontend build (`npm run build`).
- **Migrations 033 and 034 run by themselves when the backend starts.** 033 adds
  the phone tables; 034 adds members-only lines.
- **Phone lines from the first version** (deployed before this release): migration
  034 turns each existing line into **Anyone**, keeping its project and profile,
  with no extension and no managers. Optionally set **Extension** and
  **Managers** in **Admin → Phone lines → Edit**. **Verified users only** is
  opt-in per line (Who may call on the project's Phone tab). Callers set their
  PIN in **Settings → Phone**. Keep the PBX's DTMF logging off: its logs can hold
  PINs. No Asterisk or `.env` changes are needed for those lines.
- **Coming from v2.14.0 with no phone lines:** phone lines stay off until you
  set `PHONE_AUDIOSOCKET_LISTEN` and `PHONE_AUDIOSOCKET_ALLOW`. Everything else
  about them is in `docs/PHONE_LINES.md`.
- **New settings, all optional:** `DIAGRAM_HTML_LABELS` (default `false`, plain
  labels; the admin console's Deployment setting overrides it), `TTS_LANES`
  (default 1), and the `PHONE_*` group (`PHONE_AUDIOSOCKET_LISTEN`,
  `PHONE_AUDIOSOCKET_ALLOW`, `PHONE_PBX_ADDRESS`, `PHONE_MAX_CALLS`,
  `PHONE_IDLE_S`, `PHONE_MAX_UTTERANCE_S`, `PHONE_MODEL_KEEP_ALIVE`).
  `CHAT_VOICE` accepts `chirp`, and `GOOGLE_TTS_LANGUAGE` is now the English
  accent. `PHONE_CHECKING_S` is gone.
- **Diagrams are served from `/mermaid/` by the frontend build.** See
  `docs/DEPLOYMENT.md`, "Serving the diagram renderer (`/mermaid/`)". A reverse
  proxy must not forbid framing `/mermaid/` from the app's own origin: no
  `X-Frame-Options: DENY`, no `frame-ancestors 'none'`, and `blob:` in
  `img-src` if you set one. No cache rule is needed, since every file there is
  named for its content or version.
- **Downgrading:** run the Down blocks in the headers of 034, then 033. Every
  line, call row, phone id, PIN and manager is lost, and line users are deleted.
  Or restore the backup.
- **Coming from v2.13.0 or earlier?** Read v2.14.0's notes too.

## Known limits

- **Members-only phone flows have not been tried on a real handset.** Key presses
  on a real call are untested.
- **A verified call's web chat has no model picked.**
- **"Trimmed 1 older message" can show.**
- **Admin → Calls shows times in UTC.**
- **Diagrams were walked in desktop Chromium only.** A real iPhone check is still
  to do, and each diagram frame costs about 130 MB on WebKit. HTML labels may
  not show on iPhone or in Safari.
- **The PDF Markdown view with diagrams is unproven** (it needs Docling).
- **A tab left open across a future upgrade that changes the diagram frame must
  be reloaded before its first diagram.**
- **Phone lines are English only.**
- **Chirp has no Sinhala voice.**
- **Read-aloud rules for file names and underscores don't reach the reader or
  the extension yet.**
- **A reading position saved before the table fix** may resume a few sentences
  off on a page with a table, list or code block.
- **The extension's start times are modelled** from measured render speed, not
  timed with audio.

## Tests

Frontend: 212 files, 2,719 tests pass (vitest). Backend: 4,571 passed, 17
skipped, run on the lone-token branch, which includes everything in
`development`.

## Full changelog

[CHANGELOG.md](../../CHANGELOG.md#2150---2026-12-07) · diff:
[v2.14.0…v2.15.0](https://github.com/udaravima/natural-reader/compare/v2.14.0...v2.15.0)
