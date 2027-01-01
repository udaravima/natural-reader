# Session handover

[Roadmap and restart instructions](docs/ROADMAP.md) · [Progress tracker #13](https://github.com/udaravima/natural-reader/issues/13)

> This file is public. Hostnames, addresses, account names, passwords and security problems that aren't fixed yet
> don't belong in it. They go in the owner's private notes, `data/private/operator-notes.md`, which git ignores.

## Current operating rules

**These are the only instructions in this file.** Everything under [Dated entries](#dated-entries) records what was true
on its day. Where an entry gives an order that differs from this section, this section wins. When a rule changes, change
it here; don't write a new version into an entry. They are for anyone, person or agent, working in the owner's checkout.
Contributors with their own fork follow [CONTRIBUTING.md](CONTRIBUTING.md).

**Permission**

- Every commit, push, merge, tag, release, deploy and post on GitHub needs the owner's word, each time. A yes covers the
  one action it answered. Approving a plan approves the work in it, not its commits.
- Do the work, show the result, then ask. Stage files by name.
- Commit and tag with the git identity already configured here. Don't pass another name or address with `-c user.name`,
  `-c user.email` or `GIT_AUTHOR_*`: GitHub credits commits from a made-up address to nobody.

**Where to work**

- One worktree and branch per session, cut from `development`. Another session may be using the main checkout, its
  branch or its test database: look at `git worktree list` and the listening ports first.
- Never `git stash`: all worktrees share one stash list.

**How a piece of work goes**

1. Agree what the owner wants. If they say to use your recommendations, list your choices as decisions in the spec.
2. For a large change, write a spec (`docs/superpowers/specs/`) and a plan (`docs/superpowers/plans/`), and wait for "go
   ahead". A small fix needs neither.
3. Build it with tests. Use an agent where it saves context: mapping code, a fresh review, a large build. Make small
   edits yourself.
4. Walk the user's journey in the running app and name the control for each step. A step with no control is a gap: build
   it or say so.
5. Update the docs from what the walk showed. Get a final review of the whole branch.
6. Add a dated entry here, then ask the owner about committing, pushing and merging.

**Databases, services and processes**

- The app's own Postgres is on `127.0.0.1:5433`. Never write to it or test against it. Bare `pytest` refuses to run there.
- Tests need a scratch Postgres: [TESTING.md](docs/TESTING.md), "A scratch database". Check that its port is free.
  Variables don't carry over between an agent's commands, so set them in the command or in a script.
- The compose Keycloak is a real identity server. Never enroll or test against it.
- Walk the app with a scratch database, scratch `DOC_STORAGE_DIR` and `LOG_DIR`, and `AUTH_ENABLED=false`, which is
  accepted on loopback only. Start `run.py` under `env -i` with explicit values. Never use port 8000: it belongs to the
  live app.
- Browser checks: [TESTING.md](docs/TESTING.md#chromium-journeys-and-accessibility).
- Stop only what you started, by its PID or task ID. Never `pkill -f run.py`.
- In a snap terminal, run `podman` and `startup.sh` under `env -u XDG_DATA_HOME`.

**Evals**

- Always on a scratch database, never with the local `llama3.2:3b`.
- To compare two versions, run both on the same day, from two worktrees, each on its own database.
- Method and past results: [EVAL.md](docs/superpowers/handoff/2026-10-18-project-chat/EVAL.md). It uses a cloud model:
  check that the account has credit before planning a run.

**Secrets and public text**

- Never print `.env` values. Check that a key is there with `grep -c '^KEY=' .env`.
- No value from a real deployment in code, docs, commit messages or GitHub posts. Use `example.com` and `192.0.2.x`.

**Deploying** is the owner's step, after a backup. [MAINTENANCE.md](docs/MAINTENANCE.md#upgrading-to-a-new-release) is
the procedure. The commands in old entries are history.

---

# Dated entries

Newest first. Records, not instructions.

## 2027-01-01 · v2.33.0 release

The entries below on top of v2.32.0, with the private Keycloak admin address (`KC_ADMIN_BASE_URL`, optional), chat errors
that say why, and the [self-hosting checks](docs/SELF_HOSTING_CHECKS.md). **A backend rebuild, no migration.**
[Upgrade notes](docs/Release_notes/RELEASE_NOTES_v2.33.0.md). Deployment remains separate. Next: Talk on a real phone, and
the Reader's own silence on a very long sentence.

## 2027-01-01 · SVG drawings, and a chat that follows the voice (branch `feat/svg-and-talk-follow`)

Asked: can the chat show an SVG, can the page scroll along in Talk, and why didn't `gemma4:e4b` call the clock?

- **The clock** was our own doing. Talk asks for a first sentence of a few words, and a small model took "Let me check." for
  its whole answer. `TALK_TOOLS_FIRST` (Talk only) says to call the tool before any words: 3 in 10 became 10 in 10. Phone
  calls keep their rules: a caller hears the words before a tool call, and they fill the wait.
- **Drawings** go through the sandboxed diagram frame (`kind: 'svg'`): cleaned, checked again, shown as an image only.
  Shapes repeated by `<use>` are counted first, because the browser draws them on the page's own thread. `DRAWING_RULE`
  tells typed chats about it (30 tokens); without it a small model says it can only make Mermaid diagrams.
- **With picture generation on,** the drawing rule takes nothing away from it: `gemma4:e4b` offered a picture for three
  picture requests and for an icon 10 times in 10 each, with the rule and without. Asked for an SVG, it wrote one.
- **Following:** the player names each part as its sound begins (`nowSaying.js`), `saidPlace.js` finds those words on the
  screen, and `useFollowReply.js` decides whether to scroll. It never fights a person who scrolled away.
- **Code is never said.** `codeHider.js` and `CodeHider` in `server/phone/sentences.py` are twins with shared cases in
  `sentences_cases.json`: change both.
- **Not checked:** a real phone with a real microphone, Safari.

## 2027-01-01 · A reply read aloud leaves nothing out (branch `fix/playback-skips`)

Asked: why is text skipped during playback when it takes long to generate? A list without full stops was one sentence, took
longer to voice than the browser's 15 seconds, and was passed over in silence with the sentence queued behind it.

- **Pieces:** `pieces.js` cuts a reply into items, rows and parts of at most 250 characters.
- **A part without a sound** is asked for again (`steadyVoice.js`), and passed over, with a message, only when the error can
  be about its text and the voice works for another part. Otherwise the chat pauses there until **Resume**.
- **Left for later:** the Reader, audio downloads and phone calls cut text their own way and weren't changed.

## 2026-12-31 · v2.32.0 release

The two entries below on top of v2.31.2. **Migration 048, a backend rebuild, and one mapper by hand in Keycloak.** No
environment variable. [Upgrade notes](docs/Release_notes/RELEASE_NOTES_v2.32.0.md). Deployment remains separate. Next: sign
in with a real Google account, and use the message box on a real phone with its keyboard open.

- **Rolling back** works without touching the database: v2.31.2 was started on a scratch database at schema 048. It doesn't
  write `picture_source`, so a picture uploaded or removed there can change back to the account's own after the next upgrade.

## 2026-12-31 · A one-line message box, and settings that open in sight (branch `feat/chat-box-and-settings`)

Asked: make the message box one line with its configuration behind a toggle, and check every settings screen for what
happened with **Add profile**: it opened below the edge, so it was pressed again and again. No server code.

- **The message box** went from 209 to 82 px on a desktop, 174 to 66 on a phone and 179 to 82 on one held sideways. What
  goes with a message sits in a row behind the sliders button. Closed, `goesWith` still says it in the button's name, and
  what needs the person (files, pins, a context over three quarters full) stays in sight.
- **A button that opens something out of sight looks dead.** Every button in Settings and Admin was pressed and measured:
  11 openings out of sight on a desktop, 16 on a phone, none now. `lib/reveal.js`, `hooks/useReveal.js` and `Refusal.jsx`
  do it; use them for a new editor or a new refusal.
- **An editor opens where it was asked for:** under **Add profile**, or in the card's place for **Edit**. The focus goes to
  the name field with a mouse, and to the heading on touch, so the keyboard doesn't cover the form.
- **A link from the Overview waits for what loads above its target** (`revealWhileLoading`); without that, the list of
  profiles pushed the setting away again.
- **Found on the way:** refused memory notes lost their text, a phone line's refusal was above the screen, and a refused
  default showed `[object Object]`. All fixed.
- **Known limit:** a **Save** button that is disabled while it saves gives up the keyboard focus. Not new, not changed.
- **Left for later:** the README's line on the context meter and DEPLOYMENT's on the **Speaking** chip still describe the
  old box. Someone else had unfinished edits in both files.
- **Not checked:** a real phone, Safari.

## 2026-12-31 · The picture of the sign-in account (branch `feat/provider-picture`)

Asked: does the identity provider's picture reach the app? It didn't, in two places: Keycloak doesn't pass it on by
default, and the sign-in callback never read the `picture` claim. Built here: the server copies it after each sign-in.
[Operator's guide](docs/PROFILE_PICTURES.md). **Migration 048, and a backend rebuild.** No environment variable.

- **After the response, never before it.** The callback stores the address and answers. A background task fetches the
  picture with no database connection held. `users.provider_picture_due` marks it as on its way for 30 s, `/v1/auth/me`
  says `avatar_pending`, and the page asks again until it is there. A server that stops in between leaves nothing stuck.
- **The person's choice wins,** also when it is made during the fetch: `picture_source` is read again under a row lock when
  the copy is saved. Uploads from before the migration become `own`. Someone who had *removed* a picture before it can't
  be told from someone who never had one, so the account's picture shows for them until they remove it once more.
- **One guard for everything fetched from outside.** `web_search.fetch_file` goes through the same address checks as web
  pages, over https only. Too big is refused, not cut: half a JPEG still looks like a JPEG to `sniff`.
- **Keycloak trap:** a mapper left on **Inherit**, with the provider on **Import**, runs only at a person's first sign-in,
  so nobody who already has an account gets a picture. It must be **Force** (measured on 26.8.4).
- **A long address locked people out.** The ID token carries it, the callback kept the token in the session cookie, and
  above 4 KB of headers nginx answers 502 ("upstream sent too big header"). A token over `ID_TOKEN_KEPT_MAX` characters is
  left out now; the logout names the client instead, and Keycloak asks for a confirmation.
- **Checked:** a real sign-in in Chromium through a throwaway Keycloak (the shipped realm file, a second realm as the outside
  provider), nginx, the real server with its own pool, and two public pictures fetched from the internet: about 1 s after
  the sign-in, no reload. Upload, removal, the way back, a changed picture, a dead address, an address inside the machine,
  a plain `http` one and addresses up to 2,000 characters were walked too.
- **Left for later:** the list of `/v1/auth/me` fields in `docs/IDENTITY_AND_ROLES.md` lacks `avatar_source`,
  `provider_picture` and `avatar_pending`. Someone else had unfinished edits in that file.
- **Not checked:** a real Google or Microsoft account.

## 2026-12-31 · v2.31.2 release

The entry below on top of v2.31.1. Only the web app and two sample nginx sites change: no server code, migration or
environment variable, and the backend needs no restart. [Upgrade notes](docs/Release_notes/RELEASE_NOTES_v2.31.2.md).
Deployment remains separate. Next: press **Mute** and **Unmute** quickly with a real microphone, on a computer and a phone.

## 2026-12-31 · Fixes from an independent review (branch `fix/talk-mute-and-review`)

A reviewer who had not seen the work read everything of 30 and 31 December (v2.30.0 to v2.31.1) and found 12 faults. All
were reproduced first, and all are fixed here with tests that failed before. No server code, migration or environment
variable; two sample nginx sites changed.

- **Talk's microphone had two owners.** The hook asked, the VAD library opened, and what happened in between was lost: a
  second press, a press while starting, a start that failed after the permission. Now `muted` in `useSpeechWindow` is the
  person's last wish from the moment Talk is pressed, and one loop in `listen.js` (`steps`) makes the microphone follow it.
  The library is loaded with `startOnLoad: false` and only handed the stream. It can't be destroyed before its first
  start, which `destroy` allows for. `listen.contract.test.js` checks what this relies on inside the library.
- **A new chat has no id until its first message,** so "the id changed" can't tell that message from another chat being
  opened. `useTalk` marks the time its own message is on its way (`naming`).
- **`abort()` in the conversation silences the whole chat,** and the browser's own voice with it. `end()` calls it only for
  a reply of Talk's own.
- **A choice of several projects** is saved with the server's project it replaced (`over`), and wins while the server still
  has that one or none.
- **The Keycloak check gave false comfort:** Cloudflare answers 403 to any request that carries `CF-Connecting-IP`.
- **Why the tests had missed these:** the stand-in for the VAD library could not fail, and the one for `<dialog>` never
  moved the focus. Both behave like the real thing now (`listen.test.js`, `src/test/setup.js`).
- **Checked:** 3,054 app tests, the build and 76 browser journeys against a mocked server. Of the first 13 journeys written
  or extended for this, 12 fail on v2.31.1; the refused **Unmute** already worked. The download rule ran in a real nginx.
- **Known limit:** `over` stays saved after the choice is sent. If another device then sets that chat to the same single
  project again, this browser still shows the several. The chip says so.
- **Not checked:** a real microphone, a real phone, Safari.

## 2026-12-31 · v2.31.1 release

The entry below on top of v2.31.0. Only the web app changes: no server code, migration or environment variable, and the
backend needs no restart. [Upgrade notes](docs/Release_notes/RELEASE_NOTES_v2.31.1.md). Deployment remains separate. Next:
try Talk on a real phone with its own microphone, and watch the battery; then the pale small print in Classic by day.

## 2026-12-31 · Talk on a phone, with room to read (branch `feat/talk-phone`)

Asked for: on a phone, Talk's buttons out of the way of the text once the conversation has started. Two layouts chosen
from a design page: the voices faint behind the text (the default) or in a slim row. The Reader's play button on a phone
becomes the live drawing too. Web app only.

- **`TalkPhone`** replaces `TalkPanel` when the app is in its phone layout, or on a screen 500 px high or less.
  `ChatView` gives both the same props. What the two and `FloatingTalk` share is in `TalkParts.jsx`. The place of the
  voices is `talkPlace` in this browser's storage; the choice is in the controls, not in Settings.
- **When the controls fold:** on the first words, a tap elsewhere, or after 8 seconds untouched. An open menu, the window
  for choosing projects or **What it heard** holds them open; keyboard focus holds them against the clock but not against
  talking. Whatever opens from the controls must count in `hasOpened` (`talkControls.js`): the project window is a child of
  the controls, and before it counted, a cough closed it with its ticks and Escape in it ended the conversation.
- **Text over the drawing.** It is drawn at 30%. `[data-over-voices]` gives links, quotes and coloured print the text's own
  colour and makes your own message solid. Measured in the web app against a mocked server: 6.1:1 at worst, in all six
  themes by day and night, over the brightest dot. Before that rule links fell to 2.9:1. axe can't judge text over a canvas, so measure again when changing either.
- **`VoiceCanvas` has three new modes:** `alone` (no stop button follows, the Reader's bar), `loose` (the voice only, one
  colour, behind the text), `hidden` (nobody sees it, so it stops drawing).
- What a tap on the animation does is called **Interrupt** everywhere now, as the hint beside it says. It was "Cut in".
- **Checked:** 3,021 app tests, the build and 64 browser journeys, which run the web app against a mocked server. Eight are
  new, with a recorded question as the voice: behind the text at 360×640 and 844×390, the slim row at 360×640 and 390×844,
  choosing projects while talking, and the Reader's bar at 320 px (two looks) and 390 px. All eight looks were looked at in the bar
  and behind the text.
- **Not checked:** a real microphone, a real phone and its battery, Safari.
- **Left as it was:** the play button in distraction-free reading and the **Read** button on a computer.
- **Seen on the way, older:** two labels are a little too pale in Classic by day, the view name in the header between
  768 px and the desktop layout (4.24:1) and the details line under a reply.

## 2026-12-31 · v2.31.0 release

The entry below on top of v2.30.0. Only the web app changes: no server code, migration or environment variable, and the
backend needs no restart. [Upgrade notes](docs/Release_notes/RELEASE_NOTES_v2.31.0.md). Deployment remains separate. Next:
try Talk with a real microphone and on a phone's battery; then the small orange and green print in Classic by day.

## 2026-12-31 · Talk shows both voices, lighter nights (branch `feat/talk-stage`)

Asked for: Talk moves with the voice as the read-aloud button does, no box
round it, its buttons in one row under it, a lighter Black Forest at night, and no disc in **Fireflies**.

- **One look for both.** `VoiceCanvas` draws the read-aloud button and Talk (`talk` prop). `src/lib/talkStage.js` turns a
  phase of Talk into what the looks draw: the person's voice inward in `voice.you` (`useTheme.js`), the reply's outward,
  a passing light in between. A look that ignores `voice.sign` is the read-aloud button and must not change.
- **The microphone** comes from the frames the VAD already hands over (`createEar` in `voiceSignal.js`). It keeps
  readings, not sound, and sends nothing. Talk draws about 30 times a second, about 15 while only breathing.
- **Night colours** are in two places that must agree: the block at the end of `public/appearance/looks.css` (the app and
  the forest's own page) and the slate scale in `src/index.css`. A browser journey checks the page against the forest.
- **Checked** for this first part: 2,954 app tests, the build, 53 browser journeys (one is new, one expected the old night colour and was changed), text
  contrast on 20 screens in each of the two themes by day and night, and a spoken conversation in the real app with a
  recorded voice at four screen sizes.
- **Short screens** (500 px high or less): the animation and its buttons come first and the chips and pins follow, a
  scroll away, so **End** never leaves the screen however much is pinned.
- **Not checked:** a real microphone, battery use on a phone, Safari.

**Second part, the same day: Talk goes on when the chat is left.**

- **App holds Talk now** (`src/hooks/useTalk.js`), as it holds the chat and the read-aloud. It used to belong to the chat
  screen and died with it. No screen closes the microphone by going away any more, so `useTalk` does: when the session ends, when the
  right to talk is lost, and when another chat is opened. A browser journey checks that the microphone's track has ended behind the
  sign-in page; it fails without that rule.
- **One voice at a time.** Anything read aloud mutes Talk (`giveWay`), and unmuting stops what is read (`onListening`).
  While muted that way, a reply is written and not spoken (`rest` in `conversation.js`), a question still being worked
  out included. Nothing unmutes by itself.
- `FloatingTalk` shows wherever `TalkPanel` doesn't. Its button shows the state of the microphone, crossed out when closed,
  because there is no word beside it.
- **An older fault, fixed:** the VAD library drops a half-heard turn on mute and sends no event, so a reply paused for it
  stayed silent. `listen.js` reports that turn as failed.
- **Checked** in the real app with a recorded voice, at 1280×800 and 390×844: talk, Library, Reader, a second question,
  the page read aloud, unmute, back to the chat, End. One microphone from the start until the page was read. A document
  opened from the Library mid-conversation, against a mocked server: same chat, and the next question is about it. 2,979 app tests, the build and
  57 browser journeys (four are new).
- **The microphone is closed by `listen.js`**, not only by the VAD library, which loses one that is still opening when Talk is muted or ended:
  it arrived later and stayed on. Older than this release, found by a review of it. Two browser journeys hold the microphone back to
  check this.
- **Limits:** where web search asks first, a spoken turn has none (`clamp_web_mode`), so the floating Talk needs no way to
  answer it. The Google voice sample under **Settings → Chat** plays on its own and doesn't mute Talk.

## 2026-12-31 · v2.30.0 release

The three entries below plus the extension downloads, on top of v2.29.1. The
[upgrade notes](docs/Release_notes/RELEASE_NOTES_v2.30.0.md) have two manual
steps: the Keycloak site and the thinking limit. Schema 047 and extension 0.3.1
are unchanged. Deployment remains separate. Next: small orange and green print
in the Classic theme by day is too pale to read comfortably.

## 2026-12-30 · Read-aloud button looks and complete themes (branch `feat/voice-button-looks`)

[CHANGELOG](CHANGELOG.md) has the changes in the user's terms. Decisions behind them:

- **The voice is read, never rerouted.** `src/lib/voiceSignal.js` decodes a second copy of the clip that is playing and
  looks its loudness up by the player's clock, so a design that breaks can't silence the voice. The browser's own speech
  gives a page no sound data: there the button moves to a made-up voice. So does a clip the page may not fetch, for
  example under a Content-Security-Policy whose `connect-src` leaves out `blob:`.
- **A new look** is one entry in `src/lib/voiceButtons.js`; Settings and the button list it from there.
- **Themes:** the app's utilities call the action colour "blue". `src/index.css` gives that scale, and slate, each look's own
  values under `:root[data-palette]`. By night an action is light under dark text: a new class with a "blue" background
  must join the list there. Classic has no `data-palette` and keeps its colours.
- `dark:` in a class now follows the app's switch, not the computer's.

No migration and no server change.

## 2026-12-30 · Project picker, thinking level and floating read-aloud button (branch `feat/chat-controls`)

[CHANGELOG](CHANGELOG.md) has the three changes in the user's terms. Decisions behind them:

- **Projects:** with 24 projects the old menu had 58 rows, nine in view, and its **Use** button far below them. The picker is
  a native `<dialog>` with the buttons always in view. One whole project is still saved on the server. Several projects, or
  some of a project's files, are kept per user and chat in `localStorage` (`chatProjectsKey` in `src/db.js`).
- **Thinking:** this relaxes the earlier rule that a browser can't change inference settings. A typed turn may send `think`,
  and `user_defaults.allowed_think` lowers it to the admin's highest level (`thinkMax`). The built-in limit is the default
  level: after an upgrade people can go lower than the default, not higher, until an admin raises it. With the default at Off
  there is nothing to choose, so the switch stays hidden until then. The old `settings.think` is still ignored. Talk and
  phone calls stay off.
- **Read aloud:** `ReadAloudBubble` floats above the message box, and in the corner of the other views while a reply plays.

No migration. Walked in the app on a scratch database with a live `gemma4:e4b`: the request to Ollama carried
`"think": "low"`. Not checked: a cloud model's levels in the running app.

## 2026-12-30 · Keycloak admin paths in the sample nginx site (branch `fix/proxy-admin-paths`)

The sample's admin block trusts `127.0.0.1`, and behind a tunnel on the same machine every visitor has that address. The
sample already said so in a sentence; now it has the two `real_ip` lines and a command that shows whether the block works.
It also refuses any path with a `;`, because `/admin;x/` isn't matched by the block's pattern. Whether Keycloak would have
served such a path wasn't tested. The sample was run on a throwaway nginx, with the `real_ip` lines on, in front of a dummy
backend.

## 2026-12-28 · v2.29.1 release

The prompt audit fixes below, on top of v2.29.0. The
[upgrade notes](docs/Release_notes/RELEASE_NOTES_v2.29.1.md) have no manual steps
beyond rebuilding both halves. Schema 047 and extension 0.3.1 are unchanged.
Deployment remains separate.

## 2026-12-28 · Prompt audit fixes (branch `fix/prompt-audit`)

Fixes for contradictions between what the model is told and what the app does. [CHANGELOG](CHANGELOG.md) has them in the
user's terms. The main decision: in a tool's result, only the top-level `message` is the app speaking. Every other field
is information, so text in a document or a web page can't give orders. New tools should put anything the model must act on
in `message` (`with_message` in `server/chat/tools/__init__.py`).

Checked with a live `gemma4:e4b`. "Show me Figure 3" first failed: the model guessed the number instead of reading the page,
so `show_figure` now finds a figure by its caption. Walked in the app on a scratch database: a converted PDF, "Show me
Figure 2", and **Read aloud** on a reply with a page number. Not run: Docling's "describe" pictures and a phone call. A
picture without a caption can still be picked wrongly.

Also here: the operating rules above, which replace three older lists that disagreed.

## 2026-12-28 · v2.29.0 release

Security fixes from a review of v2.28.0: limits on requests, documents,
recordings and replies, safer email changes, stricter new Keycloak realms and
a question before a chat link that carries text. The
[upgrade notes](docs/Release_notes/RELEASE_NOTES_v2.29.0.md) list the manual
steps. Schema 047 and extension 0.3.1 are unchanged. Checked in a browser with
sign-in on, against a throwaway Keycloak 26.8.4. `./startup.sh upgrade-keycloak`
was rehearsed on a renamed copy of the stack with podman-compose 1.5.0. Not
checked: Docker Compose, a real Docling conversion. Open: whether using documents
should need the `reader` role, right-click on chat links, and Docling's own
memory. `fix/prompt-audit` isn't in this release. Deployment remains separate.

## 2026-12-26 · v2.28.0 release

[Upgrade and rollback](docs/Release_notes/RELEASE_NOTES_v2.28.0.md) cover
the P6 workspace and CSV attachments. Rebuild both components. Schema 047
and extension 0.3.1 remain unchanged. Editor and formatter notices are
generated from installed packages. See the [phone and desktop checks](docs/TESTING.md#physical-phone-checks).
A forced low-memory eviction was not tested. Deployment remains separate.

## 2026-12-26 · P6.8 visual debugging

Run with trace records a bounded replay inside the existing worker.
Variable previews, line visits and input bytes stay in memory. See the
[playground guide](docs/USER_GUIDE.md#python-playground). In packaged
Chromium with simulated project endpoints, three course labs passed ten
checkpoints with recording enabled. The binary inspector matched the last
byte of a 1,280-byte RAW10 fixture. P6 implementation is complete.
Physical phone and distribution checks remain open before release.

## 2026-12-26 · P6.7 learner progress and draft recovery

Project Playground and Learn and Code share opt-in browser drafts. Saving
is scoped by learner, project and document. Changed versions require
manual review via text download. Completion is self-reported. See the
[Playground guide](docs/USER_GUIDE.md#python-playground). No server schema
changes. P6.8 covers visual debugging. Physical phone and distribution
checks are still open.

## 2026-12-26 · P6.5–P6.6 Learn and Code and lab feedback

Open a project lesson from Documents, then choose Learn and Code.
Markdown, text and PDF lessons offer project scripts. Local lessons use a
temporary example. Selected test scripts use the current module edits and
the selected project versions of other files. Hints are local. Solution
comparison is opt-in. See the [workflow](docs/USER_GUIDE.md#python-playground).
A packaged Chromium check with simulated project endpoints passed ten
checkpoints in three lab solutions using the test runner. Physical phone
testing remains open. P6.7 is opt-in progress and recovery.

## 2026-12-26 · P6.4 project data files

Python runs accept selected project data and adjacent lab fixtures. CSV
requires the updated server and uploader. Previously skipped CSV files need
a new upload. No schema change. A packaged Chromium check with simulated
project endpoints passed ten checkpoints across three local lab solutions.
The next step is P6.5 Learn and Code. Release and deployment remain separate.

## 2026-12-26 · P6.1–P6.3 coding workspace

The [roadmap](docs/ROADMAP.md) targets v2.28.0. The Library and project
Playground tabs load CodeMirror on demand. The separate browser tab starts
a fresh example. Project working copies live in memory. Helper imports still
read the selected project versions. Ruff runs in a worker only on request.
Check the editor and formatter distribution notices and physical phone
memory use before release. P6.4 covers explicitly selected supporting data.

## 2026-12-26 · v2.27.1 release preparation

The [playground shortcuts](docs/Release_notes/RELEASE_NOTES_v2.27.1.md)
cover the welcome screen, Library, project documents and Reader.
Schema 047 is unchanged. The physical phone check remains open.
Deployment stays with the operator.

## 2026-12-26 · v2.27.0 release preparation

The experimental [Python playground](docs/Release_notes/RELEASE_NOTES_v2.27.0.md)
uses browser resources. See the [device check](docs/TESTING.md#python-playground-release-checks)
before recommending it for phone use. P5.8 defers server execution.
Deployment stays with the operator. P3.2 still needs a participant and written terms.

## 2026-12-25 · v2.26.0 release preparation

Development through #49 completes P4. Read the [local bookmark transition
and rollback notes](docs/Release_notes/RELEASE_NOTES_v2.26.0.md) before
upgrading. Schema 047 is unchanged. Deployment stays with the operator.
P3.2 still needs a participant and written terms.

## 2026-12-25 · v2.25.0 release preparation

Development through #41 includes Library sync, offline page audio and
source navigation. See the [upgrade notes](docs/Release_notes/RELEASE_NOTES_v2.25.0.md).
A disposable PostgreSQL 16 drill upgraded a sample Library from schema 046
to 047, reapplied migrations and restored the 046 backup separately.
See [mobile checks](docs/TESTING.md#mobile-narration-checks) for remaining
physical tests. Check the published tag before upgrading. Deployment stays
with the operator.

## 2026-12-24 · P2.1 resource review

PR #35 reached development. The [resource review](docs/TESTING.md#chat-resource-review)
covers local context assembly and database search. Counting tool definitions
during history trimming protects more of the reply reserve. Large single
projects can still leave little room for prior turns. After integration,
update issue #13 and proceed to P2.2 mobile playback checks. Release and
deployment remain separate decisions.

## 2026-12-24 · P2.1 source transparency

Development includes the retrieval and evaluation work through #34.
The [roadmap](docs/ROADMAP.md) lists evidence and remaining checks.
The [source labels](docs/USER_GUIDE.md) use saved page evidence and
tool results. The Chromium suite checks navigation from both inline
citations and source chips. Keep the page fallback for ambiguous quotes.
A project chat can draft an editable request for a spoken briefing.
The browser test covers linked evidence and pause/resume with synthetic
audio. Retained-version tests cover missing files and text. Review resource
use on representative workloads before release preparation. The latest published release is v2.24.0.

## 2026-12-22: unreleased work after v2.23.0

**On `development`:** upload a whole folder with its paths (044), scope a chat to
chosen files, the admin activity log (043), memory notes you can pin (045), and
compacting. See [CHANGELOG](CHANGELOG.md), Unreleased.

**On `fix/memory-local-notes`, not merged:** notes learned from a local model get
a **Local** mark (046) and stay away from cloud models. Two follow-ups are there
too: an old note's text no longer reaches another model through a replayed tool
call, and **Compact** no longer holds a database connection while the model writes.

**Traps.** Once 046 has run, don't start an older build on that database: it
ignores the marks and would send Local notes to cloud models. Downgrading past 044
needs the pre-upgrade backup.

**Also on that branch:** a switch per file type before an upload's list
([design](docs/superpowers/specs/2026-12-22-upload-file-type-switches-design.md)),
one type for identical bytes with the document's winning
([LIBRARY.md](docs/LIBRARY.md#folder-paths-migration-044)), and media settings
changes in the Activity log. No migration.

## 2026-12-19 — v2.23.0

See the [release notes](docs/Release_notes/RELEASE_NOTES_v2.23.0.md) for multi-project chat, migration 042 and rollback. Personal groups select explicit projects. Continue P2.1 with repeated cross-model comparisons on fixed inputs. Physical Android checks remain open.

## 2026-12-18 — v2.22.0

See the [release notes](docs/Release_notes/RELEASE_NOTES_v2.22.0.md) for migration 041 and rollback. Groups are personal. Chat searches one project at a time. Continue P2.1 in [issue #13](https://github.com/udaravima/natural-reader/issues/13). Physical Android checks remain open.

## 2026-12-13 — v2.21.0

See the [release notes](docs/Release_notes/RELEASE_NOTES_v2.21.0.md) and [browser checks](docs/TESTING.md#chromium-journeys-and-accessibility). Two-tab extension playback passed with local Kokoro. Physical microphone and screen-reader checks remain open. Operators handle deployment separately.

## 2026-12-13 — v2.20.0

See the [upgrade notes](docs/Release_notes/RELEASE_NOTES_v2.20.0.md) and [verification checklist](docs/TESTING.md#chat-release-checks). Back up before migration 040. Media generation remains opt-in. The local CPU render used the bundled image engine directly. Verify a live Unsloth Studio connection before relying on that integration.

## 2026-12-13 — v2.19.0

The release adds optional retention and snapshot recovery with migration 039. Keep recovery tests on disposable data. The authenticated test used a temporary server with three accounts, a read-aloud token, local Whisper, Gemma and Kokoro. The physical microphone test used a separate A12 session.

## v2.18.0 project workflows

The project controls require migration 038. Existing data is retained. Snapshots record a manifest and never pin files. Review the [project controls](docs/LIBRARY.md#current-capabilities-and-limits) before deployment.

## 2026-12-12 — v2.17.1

[Stable release](https://github.com/udaravima/natural-reader/releases/tag/v2.17.1) at `10f6602` includes project-first file selection. The Samsung A12 first ran Talk with prerecorded input. A second Chrome test used the physical microphone and verified speech detection, a simulated reply, mute, microphone release and return to typing. Transcription and model inference used test responses. Live inference remains unverified.

Commit `582c297` adds the Reader home Library picker, long-list search,
stable header positions and updated icons. This release also moves model settings to the server. See the [upgrade notes](docs/Release_notes/RELEASE_NOTES_v2.17.1.md).
See the [changelog](CHANGELOG.md#2171---2026-12-12) and [feature status guide](docs/README.md#checking-feature-status).

Older handoffs predate project chat, bulk uploads, the indexing queue and
**Retry index**. Check [current Library behavior](docs/LIBRARY.md#frontend)
before treating a dated follow-up as unfinished work.

## 2026-12-12 — v2.17.0 redesign

See [release notes](docs/Release_notes/RELEASE_NOTES_v2.17.0.md) for the
reader, Chat Read Aloud, library, onboarding and Keycloak changes.
Existing realms need explicit login and account theme selection after
the theme directory is installed. No server runtime changes.

Local checks passed with 2,744 frontend tests and 4,612 backend tests
(17 skipped and 2 deselected). Chromium verified in-place chat pause and
resume at 360 and 1280 CSS pixels with a Kokoro audio clip.

## 2026-12-08 — v2.16.0: adaptive profiles, cloud privacy guards, and step timings

**State.** v2.16.0 is released: release commit on `development`, merged into `master`, annotated tag `v2.16.0`, GitHub release "v2.16.0 — Adaptive profiles, cloud privacy guards, and step timings". Notes: `docs/Release_notes/RELEASE_NOTES_v2.16.0.md`. New since v2.15.0:

- 4-mode adaptive assistant profiles (`librarian`, `guide`, `analyst`, `open`), per-profile web/model/tool-round controls, `<doc_outline>` maps, `document_outline` tool, and 6-page char-budgeted reads (migration 035);
- sticky Cloud Privacy Envelope (`server/chat/privacy.py`), `EvidencePool` (`server/chat/evidence.py`), and two-tier hot/cold `tool_exchanges` compaction (migration 036);
- opt-in adaptive user memory (`remember_about_user`, session consolidation, session-pinned `<user_context>`, and **Settings → Chat → Personalization & learning memory**, migration 037);
- Admin → Deployment → Log step timings debug switch;
- admin unsaved-changes dialog fix, phone-line empty-voice fix, and `minimatch` 11.0.10 update.

Gates on the release tree:

- frontend: 214 files / 2,732 tests pass (`vitest`), 0 ESLint errors, `vite build` passes;
- backend: 4,609 passed, 19 skipped (2 deselected) on `00bc1a2` (`server/` is byte-identical in the release commit).

**Deploy reminder** (in the owner's window): follow the backup → `./startup.sh rebuild` → `npm run build` → `sudo rsync` procedure below, and verify migrations 035, 036, and 037 apply cleanly in the backend log (plus 034 if still pending from v2.15.0).

---

## 2026-12-07 — v2.15.0: phone lines, rich Markdown, a reader that no longer stalls

**State.** v2.15.0 is released: the release commit on `development`, merged into `master`, annotated tag `v2.15.0`, GitHub release "v2.15.0 — Phone lines, rich Markdown, and a reader that no longer stalls". Notes: `docs/Release_notes/RELEASE_NOTES_v2.15.0.md`. New since v2.14.0:

- members-only phone lines (migration 034), on top of phase 1 (033);
- Rich Markdown, plus its follow-ups (`2bb45ad`): a content-hashed diagram frame, Try again retries once, page turns and the page-number box start the new page from its beginning, and hashing on plain HTTP returns null instead of throwing;
- the lone control-token fix (`a044acb`);
- Kokoro lanes (`TTS_LANES`), the extension read-aloud work, the reader-stall fix, Chirp 3 HD and the English accent.

Gates on the release tree:

- frontend: vitest (see the release notes' Tests line) and `vite build`;
- backend: 4571 passed / 17 skipped on `a044acb`. The release's `server/` is byte-identical to it, so the suite was not re-run.

Evidence: `.superpowers/sdd/2026-11-28-rich-markdown/`, which holds `progress.md` and `followups-*.md` and is git-ignored, on the owner's machine only.

**Not deployed yet.** The live backend runs the image built 2026-12-01 17:04 UTC: Rich Markdown is live, but members-only lines and migration 034 are not. The live frontend is from 1 December. Deploy in the owner's window.

**The deploy** (in the owner's window, from the main checkout on the release commit):

1. Check there's no call in progress: Admin → Calls.
2. Back up, following `docs/MAINTENANCE.md`:

   ```bash
   B=~/nr-backup/$(date +%F); mkdir -p "$B"
   podman stop natural-reader-backend
   podman exec natural-reader-postgres pg_dump -U natural_reader -Fc natural_reader > "$B/natural_reader.dump"
   rsync -a data/pdfs/ "$B/pdfs/"
   install -m 600 .env "$B/env"
   podman start natural-reader-backend
   ```

3. `env -u XDG_DATA_HOME ./startup.sh rebuild`. Use this, not `podman-compose up -d`, which keeps the old image.
4. Check:
   - the backend log shows migration 034 applied;
   - the backend container's image is new;
   - the app loads and a chat works.
5. `npm run build`, then the owner's `sudo rsync` (above).
6. Open a document with a diagram on the live site and check the frame loads as `/mermaid/frame-<hash>.html`.

**Owner decisions still open.**

1. **Optional, live nginx:** add `location = /index.html { add_header Cache-Control "no-cache"; }`, so browsers don't keep an old `index.html` that points at deleted assets after a deploy. The live server block sets no server-level `add_header`, so nothing is lost. (In the sample config, the block repeats the CSP, because a location's `add_header` cancels the server's.) Then `sudo nginx -t && sudo systemctl reload nginx`.

After the deploy, ask the owner for:

- the real-iPhone check: a long document with many diagrams;
- a key press on a real phone call, which decides whether a tone detector is needed;
- real calls from Linphone and the analog handset to a members-only line and a "Verified users only" line, PIN typed on the keypad. No real handset has tried either yet (the walk used the fake PBX).

**Owed.**

- docs/TESTING.md has no test-ownership rows for Rich Markdown, Kokoro lanes or the read-aloud work. The release added none rather than ship placeholders.
- The deferred minors from the follow-ups review are in the ledger's last lines.
- Clean-up:
  - the `rich-markdown-followups` and `lone-token` worktrees and their branches;
  - `feat/members-only-lines`, once the phone session agrees.
- The phone session (`natural-reader-ac`) is holding `feat/debug-timings` and `fix/phone-call-issues`. It has been told the release is cut.

**Traps on this machine:**

- In the snap terminal, run every `podman` command under `env -u XDG_DATA_HOME`.
- Never `pkill -f` anything, `run.py` least of all: the live backend runs here.
- Never `git stash`: an old `stash@{0}` must stay.
- The compose Keycloak is the real identity provider. Never test or enroll against it.
- Never read or commit the owner's `tmp/`.
- This is an open-source repo: no real hostnames in code or docs (use example.com).

---

## 2026-11-25 — Phone lines: built, deployed, fixed after the first real calls

**State.** A caller can now ring a profile: the PBX hands the call to the app over AudioSocket, and the app listens, searches the line's project and answers in the line's voice. The backend running on the owner's server is `20e8ff7` (its image was built at 19:36 on 25 November, three minutes after the fast-forward). None of it is in `development` yet. It sits on three stacked branches:

| Branch | Tip | What it adds |
| --- | --- | --- |
| `feat/phone-lines` | `4a5ea30` (origin still at `57b2dd2`) | Phase 1, the plan's 14 tasks: migration 033 (lines, clips, calls), the call loop on the server, the AudioSocket listener, Admin → Phone lines, a fake PBX with an end-to-end test, babble mode for a TV beside the phone |
| `fix/speech-file-names` | `30223f5` | Speech says "dot" in file names and "underscore" inside words |
| `fix/phone-warm-model` | `20e8ff7` (pushed) | The fixes after the first real call (below) |

`fix/phone-warm-model` contains the other two, so merging it brings in all of phone lines. `fix/phone-calls-console` points at the same commit and can be deleted.

**What the first real calls broke, and the fixes.** The owner's first call waited 29.5 s for its first answer and never used the documents in 10 turns.

- **The 29.5 s was mostly reading, not loading.** About 6 s went on loading the model and about 22 s on the model's first read of a ~2,000-token prompt, half of it tool definitions. The next turn, with the prompt in Ollama's cache, took 1.9 s. So `b317b2b` keeps a line's model loaded, and `741748d` offers only `search_documents` and `current_time` on a call and reads the line's prompt while the welcome plays. A cold first answer went from 25–32 s to 9–11 s (measured on a CPU-only machine with `gemma4:e4b`).
- **No document facts:** `gemma4:e4b` with thinking off stops calling search after small talk, because a turn's history keeps the reply text but not the tool calls. `3967589` searches the documents before every answer on a call. This works around the cause; it doesn't fix it (Task 20 below).
- **The console** (`20e8ff7`): "Still checking. Thanks for waiting." is gone, and a `PHONE_CHECKING_S` left in `.env` is ignored. The transcript shows each turn's timings beside its words. Refresh shows "Refreshing…", then "Updated hh:mm:ss". **Admin → Calls** lists every line's calls and updates by itself: every 10 s, every 2 s while a call is in progress, paused while the tab is hidden. New admin-only endpoint: `GET /v1/admin/phone/calls`.

Gates on `20e8ff7`: backend 4139 passed / 17 skipped (scratch DB), the touched UI tests, eslint clean. The Calls section was walked in a browser with the fake PBX. It hasn't been watched during a real call yet.

**Decided.**

- **Task 20, the root cause:** keep a short record of a turn's tool calls in the history, so a small model keeps searching after small talk. First check whether web chat fails the same way. Then measure whether calls still need the search before every answer (about 3 s per found answer), and drop or narrow it if they don't.
- **Next feature:** members-only lines, then a plan for a personal assistant.
- **The members-only design so far.** These are the owner's ideas; nothing is written up yet.
  - An admin creates a line without a project (extension, voice, limits) and assigns line managers.
  - A project's owner or maintainer puts their project on a line, with a profile they may use.
  - **The project side** chooses "anyone" or "verified users only" when it does that.
  - A verified caller keys in a user id and a PIN.
- **Proposed by me, awaiting the owner's yes:**
  - an app-assigned short phone id, and a PIN set in Settings (hashed; three wrong tries end the call; then a lockout);
  - one project per line;
  - a verified call stored under the line and labelled with the caller (not in the caller's history or budget);
  - the keypad steps run in the app at the start of the call. A PIN in the dialplan was rejected because it says nothing about who is calling, and caller numbers because AudioSocket doesn't carry them.
- **The console's dialplan snippet shows the same example extension for every line.** That is expected: the snippet is a hint, and the PBX decides which extension reaches which line. Members-only lines will give each line its own extension, so the snippet is right as pasted.

**Unknown: do key presses reach the app?** The live log shows no key events in any real call, but no key has been pressed yet. Press one on the next call. If nothing arrives as an AudioSocket digit message, members-only lines need a tone detector on the audio, since a handset's keys may reach the PBX only as tones.

**Still owed.**

- Merge `fix/phone-warm-model` into `development`. `.gitignore` will conflict with `13647bd`: keep both sides. This needs the owner's word.
- docs/TESTING.md Step 7 and the CHANGELOG's "Not yet tried on a real phone line": the owner's real calls now count as that check.
- Two deferred races from Task 17. They need two lines on models that don't fit in memory together, or `OLLAMA_NUM_PARALLEL` above 1. The details are in the ledger, 24 November 02:43.
- Not covered by the speech-text fix: a document read aloud in the reader, and the Chrome extension.
- Cleanup when the phone work ends:
  - the test container `nr-phone-testpg` (scratch DB on :5435);
  - the podman volumes `phone-lines_pgdata` and `phone-lines_cache`;
  - the owner's `tmp/pbx.txt`, which holds a PBX credential the walk used.
- Known limits: Admin → Calls shows the newest 200 calls, and a line's editor the newest 50. Timings appear when a call ends.

**Where the detail is.**

- Spec: `docs/superpowers/specs/2026-11-20-phone-lines-design.md`.
- Plan: `docs/superpowers/plans/2026-11-20-phone-lines-phase1.md`.
- Deployer guide: `docs/PHONE_LINES.md`.
- Every task's report and ruling: `.superpowers/sdd/2026-11-20-phone-lines-phase1/` (`progress.md` and `constraints.md`; git-ignored, on the owner's machine only).

**Other branches since 17 November.**

- In `development`: Google's Chirp 3 HD voice with an accent setting (`b8ecd70`), and the podman test fix (`7a93a67`, pushed).
- Pushed but not merged: the call benchmark (`feat/call-simulation` → `fix/keep-connections` → `feat/voice-matrix` at `db64041`; see `docs/CALL_BENCH.md` on that branch).

---

## 2026-11-17 — v2.14.0: The Librarian, characters with a backstory, choosing who answers

**State.** Release v2.14.0 prepared on `development` (CHANGELOG `[2.14.0]`, `package.json`, `docs/Release_notes/RELEASE_NOTES_v2.14.0.md`). In it since v2.13.0: the fixes after 2.13.0 (the `AQ.` key, a project's page on a phone, `./startup.sh rebuild` after `.env`), `docs/MAINTENANCE.md`, The Librarian (031) and the **Talking to** chip with cards in a new chat, characters with a backstory (032) and Generate for a whole character, the document-steps line after a profile's own text, the evaluation as a character (`--character`, first-word timing), and Talk's per-stage timings. The live server ran an untagged build of `feat/voice-timings` before this. Walked on the merged tree (scratch backend, `gemma4:e4b`): fresh install, Generate, cards and chip, the side panel as a character with the prompt order checked on the wire, 360 px, and Talk.

**Decided.** No reminder near the end of the prompt for small models (built, measured, dropped: a bigger model or a GPU fixes late-chat drift, and the reminder once leaked into a rewrite); the patch is in the scratchpad only.

**Still owed.** Ollama cloud is out of credit (HTTP 402), so profiles on a cloud model are unwalked again; the helper's one-line description can come out in the character's own voice; GPU work parked. The final reviews of steps 1 to 3 and voice timings were self-reviews.

---

## 2026-11-16 — v2.13.0: profile library, helper model, bulk upload

**State.** Release v2.13.0 prepared on `development` (CHANGELOG `[2.13.0]`, `package.json`, `docs/Release_notes/RELEASE_NOTES_v2.13.0.md`). In it since v2.12.0: the indexing queue (027), bulk upload, the helper model (028: tags and descriptions; 029: chat titles; the profile generator), PDF | Both | MD, the app name from `.env`, the model-switch warning, and the profile library (030: house rules, named profiles, a picker per chat, `{{date}}` `{{app}}` `{{profile}}`). Gates: pytest 3559 passed / 16 skipped (scratch :5434), vitest 2081 in 174 files, eslint 0 errors, build OK, CI green on `development`. **Not deployed:** the live server still runs older code; deploying needs a backup, migrations 027–030, both halves rebuilt.

**Owner's direction.** Profiles later get a backstory and become the base for agents, perhaps over A2A; a profile per project after that.

**Still owed.** Profiles with a cloud model and in Talk (Ollama cloud answered 402); the 360 px "Delete project" clipping; GPU work parked. The final reviews of helper, titles, generator and library were self-reviews.

---

## 2026-11-14, afternoon — after the release: GPU design, a model-switch warning, owed checks

**State.** On `development`, pushed, CI green on `2f18572` (the first run on the bumped actions: checkout, setup-node and setup-python v7, cache v6). Not released, not deployed. `master` CI stays red until the next release merge.

- **GPU design, revision 3** (`docs/superpowers/specs/2026-11-14-gpu-acceleration-design.md`, `08ed3d3`). Read-aloud and PDF import on an NVIDIA RTX card behind `ACCELERATOR=nvidia`; **speech-to-text stays on the CPU** (the owner's choice: CTranslate2 4.8.4 and 4.9.0 are CUDA 12, `onnxruntime-gpu` 1.30 and `torch` 2.15 are CUDA 13). `PDF_IMPORT_DEVICE`, not `DOCLING_DEVICE`: Docling reads that name itself, and a bad value crashes its import. Nothing is built. The owner hasn't placed it against figures yet (recommended: after, since its proof needs the RTX machine).
- **A warning before a model switch hides replies** (`2f18572`): a line above the message box, from `src/utils/heldBySwitch.js`, which applies the server's rule (`server/chat/context.py`). Walked in Chromium, live and after a reload, at 1366 and 360 px.
- **The CPU anti-goal is reworded** in the message-box design (§2), with the measurements and the owner's acceptance.
- **The 32 merged local branches are deleted** (the copies on GitHub are kept).

**Owed checks run today** (scratch database and backend, headless Chromium):

- **A blocked microphone:** the message "Microphone blocked: allow it in the browser's site settings" shows, the button stays pressable with that reason as its title, and pressing again says it again.
- **The 2-minute stop** (a fake microphone, `base.en`): the timer reaches 2:00, the recording stops by itself, the microphone track ends, 120.0 s is transcribed and the text lands in the message box. Not captured: whether a notice says the limit was reached.
- **Documents indexed with no `embedding_model`** on the live database: none (49 indexed, all `nomic-embed-text`, 5,792 passages).

**Found.**

- **Ollama cloud answered HTTP 402** (out of credits) for `gemma4:31b-cloud`: the cloud evals can't run until that is topped up.
- The live cache volume still holds **3.7 GB** under `huggingface/hub` beside 725 MB of converted speech models: the old checkpoints the owner agreed to clear are still there.
- The disk is at 94%: about 27 GB in 10 untagged podman images, 40 GB of Ollama models, 10 GB of pip and uv caches. The owner is handling it.

**Still owed (never run).** A person without chat access; the speech choices as a non-admin; a real OpenAI-compatible speech server; several workers swapping speech models; `compose.speech.yml` on a running stack; Docling's Describe and Accurate presets; the "yes" path when Auto becomes Ask; the document-versions checks; two users on one browser; a share recipient; `startup.cmd` on Windows; embeddings on vLLM, OpenAI and OpenRouter; a backup restore on a real deployment.

---

## 2026-11-14 — v2.12.0: the review's fixes, notifications, a Gemini adapter

**State.** Released as **v2.12.0** on the owner's "merge branch and do the release": `feat/gemini-adapter` (`ccb22fc`) fast-forwarded into `development`, the release commit on top, `development` merged into `master`, annotated tag `v2.12.0`, GitHub release. **Not deployed.** Gates on the release tree: pytest 3275 passed / 16 skipped, vitest 1906 in 157 files, eslint 0 errors, build OK. The push is CI's first run.

- **Google Gemini as a provider** (`INFERENCE_<NAME>_KIND=gemini`, `server/llm/providers/gemini.py`). Google's Interactions API, stateless, `store: false` on every request (Google's default keeps each conversation 1 to 55 days). Thinking "off" asks for `minimal`; a refused level is retried at the model's default and remembered per level. The thought steps Gemini wants back with its own tool call ride on `ToolCall.extra` (never compared, printed or stored); a call the app made itself carries Google's documented skip signature. A wrong key (Google answers 400) reads as a key problem and isn't retried. Chat only: kept out of the embedding providers. `AIza…` keys are redacted from error text. **Never run against Google** (no key here): walked end to end through a throwaway backend against a stand-in server that refuses a tool call returned without its thought, as Google does.
- **Review leftovers** (each code change with a test that failed first; the docs and the wait limits have none): a stale-capability 403 re-reads `/me` quietly, once per burst (no loading screen, no lost recording); a PDF is destroyed when replaced; signing in gives its connection back before the route runs (`auth_conn`), so no request holds two; the web fetch connects to the address it checked (Host and TLS name kept, `Connection: close` so a pooled connection never crosses sites), tries each checked address in turn, refuses 100.64.0.0/10 and IPv4-mapped IPv6, and runs the lookup and trafilatura in threads; the test harness moved to `requirements-dev.txt` (not in the image, not installed by `./startup.sh init`); DEPLOYMENT.md "Backup and restore"; Testing Library waits 5 s, tests 15 s, the masking speed guards judge the fastest of three.

**Checked live.** Real pages through the pinned fetch (example.com, an http→https redirect on github.com, an 80 KB Wikipedia page); a name the checked address has no certificate for is refused. Backup and restore on a scratch pgvector:pg16 copy of the migrated database plus a `keycloak` schema: identical tables, 26 migrations, extension, 56 indexes; the backend's database layer started on it without migrating.

**Not done or not proven.** Gemini against Google itself (the skip signature and a safety block are the two things to watch). The vitest flakes never reproduced, even with every core busy or on 4 loaded cores; the wait limits answer the likely cause, not a seen one. A restore on a real deployment. The `./startup.sh init` venv no longer gets pytest: `pip install -r requirements-dev.txt -c constraints.txt` once.

**For the owner.** Deploy (backup first: DEPLOYMENT.md "Backup and restore"; migration 026; both halves rebuild; Keycloak's container is recreated). Open: refuse to start on a published secret, or only log? A Gemini key, to run the adapter against Google once.

---

## 2026-11-11 — The 8 November review's fixes, and notifications merged into `development`

**State.** `development` at `459e651` holds everything below. Nothing is pushed, released or deployed. Gates on the merged tree: pytest 3229 passed / 16 skipped (3232 with the CI commit's tests), vitest 1904 in 157 files, eslint 0 errors, build OK.

- `fix/deps-boot` (`feb8d13`): the realm file's secrets became `${PLACEHOLDERS}` filled from `.env` (`deploy/keycloak-entrypoint.sh` randomises anything unset; the startup scripts generate all four); a published client secret is an error at start and a line in Admin → Deployment; every requirement has a ceiling and the image installs through `constraints.txt`; one database attempt at start, then background retries (`init_db_until_ready`), `/v1/health` has `database`, no pool is a 503; migrations under an advisory lock, one transaction each, pool published after them; compose waits for a healthy Postgres; the tests refuse the app's own Postgres server.
- `fix/reader-and-guards` (`b005468`): the narration loop (Skip, a page turned by hand, an empty page, the browser-voice fallback, a retry that repeats its sentence); the sign-in-off request guard and `startup.sh up` refusing a live `.env`; chat pictures as links and the nginx `img-src` policy; `AND state = 'indexing'`; "prompt too long" not remembered as "rejects tools", with an hour's expiry; the PDFium lock; the 200,000-character batch cap.
- `feat/notifications` (`fd626e8`): no false "converted" notice, the refused-target path resolves "paused", Show more re-reads from the top, errors cut to 500 characters.

**Corrections to the entry below.** Its "For the owner" paragraph is wrong: the 3 failures came from **Starlette 1.0.0**, not python-multipart, and a fresh image got newer untested versions, not the venv's. Both are fixed by the pins. Its "not pushed" is also stale: `feat/notifications` was pushed on 6 November.

**Walked.** A backend on :8011 with its database stopped, then started (served in 11 s, picked the database up 2 s after it appeared). A throwaway Keycloak on :18081 importing the realm file (the env secret works; the old published one and the literal placeholder are refused). The narration cases in headless Chromium, before and after: the old code went silent on Skip. The Playwright MCP's Chrome aborts here on a GLib schema error; the walk used `node` with the npx-cached `playwright` and `executablePath` set to `~/.cache/ms-playwright/chromium-1217/chrome-linux64/chrome`.

**Not run.** An image rebuild with the constraints; the compose changes on a real engine; `startup.ps1` on Windows. The blank-page and hand-turned-page cases were seen failing only in the hook tests (in the browser the old code stalled at Skip first).

**For the owner.**
- Open question: should the backend refuse to start on a published Keycloak client secret? It logs an error now (docs/MAINTENANCE.md, "Rotating the Keycloak secrets").
- With sign-in off, the app no longer answers another device on the network.
- The compose change recreates the Keycloak container on the next `start` (its data is in Postgres).

**CI.** `.github/workflows/ci.yml` is written (backend on the pinned versions with a pgvector service; lint, vitest, build). It has never run on GitHub: the first push is its first run. Checked here instead: a clean venv built from `requirements.txt -c constraints.txt` passes the suite (3217 passed, 19 skipped), after three tests stopped depending on torch and `python-dotenv` was listed. Watch the vitest timing flakes on a slow runner. Trap met on the way: a venv in a very long path ends the process at the first read-aloud (espeak-ng's 160-character path buffer; docs/TESTING.md).

**Next.** A release (migration 026 and the security note make it at least 2.12.0) and a deploy. Left from the review, not done: the pool hold-and-wait under load, the web fetch blocking the event loop, the SSRF re-resolve, `missing_capability` 403s sending the app to the loading screen, PDFs never destroyed, test packages in the image, backup and restore docs.

---

## 2026-11-06 — Notifications for each person: built and walked on `feat/notifications`

**State.** Branch `feat/notifications` from `development` (`999df85`, v2.11.0), on the owner's answers in the decision sheet (the Notifications table, all seven answered) and "Go ahead, as you prefer" (native execution, commit as I go). Spec `docs/superpowers/specs/2026-11-06-notifications-design.md` (approved, with grouping added at the owner's ask), plan `docs/superpowers/plans/2026-11-06-notifications.md`. 14 commits, **not merged, not pushed** (the owner syncs to GitHub themselves; there is no auto-pusher). Migration **026**. Gates: pytest 3159 passed / 16 skipped / **3 failed** (below), vitest 1886 in 155 files, eslint 0 errors (the same 24 warnings), build OK. Review: a self-review (no agents, the owner's rule) found one Important issue, fixed (a group over 1000 ids couldn't be marked read). **The owner said not to merge** (2026-11-06, "Don't merge just update the handover"): the branch stays as it is, unmerged and unpushed, until they say otherwise.

**What a person can do now.** A **bell** in the header, every view: indexing finished or failed and conversion ready or failed reach the person who asked; re-embed paused or done, a rebuild failing 3 times in a row, and passages the model shortened reach every admin. Needs-action first, amber badge; same-kind notices within 30 minutes of each other are one row ("5 documents finished indexing"), clicked = all read and expanded; a problem that goes away is **Resolved**; Mark all as read; a click opens the document or Admin → Models / Overview. Read ones kept 30 days, unread 90 (`NOTIFICATIONS_READ_DAYS`, `NOTIFICATIONS_UNREAD_DAYS`).

**Walked** (headless Chrome, scratch backend :8100 on `nr_notif_walk`, app :5174, a second Ollama provider through a TCP pass-through killed and restarted): every step above, numbers in TESTING (ledger item 4). The walk found the reader header 16 px too wide at 320 px with the bell: under 360 px the reader now drops the gear (Settings stays in the profile menu); 0 px over at 320–1366 in every view after. **Not walked:** a non-admin account, a Docling conversion, two workers.

**Environment, found and fixed this session (no repo change).** `node_modules` was the October toolchain (vite 7, vitest 4, ESLint 9, PDF.js 5, no `@ricky0123/vad-web`) against the 2026-11-05 lockfile: `npm ci` fixed it (15 test files had failed to import). The venv lacked four declared packages (google-auth, faster-whisper, av, tzdata): `pip install -r requirements.txt`. The scratch DB container `nr-c21-testpg` was gone: recreated as before (pgvector:pg16, tmpfs, 127.0.0.1:5434). The Playwright browser cache is gone; `/usr/bin/google-chrome` works as `executablePath`.

**For the owner — found, not caused here.** The 3 pytest failures are the same on `development` with today's venv: **python-multipart 0.0.29** makes a non-multipart body to `/v1/speech/transcriptions` raise `MultipartParseError` instead of the 400 the tests expect, and **pgvector 0.4.2** imports numpy at import. `requirements.txt` doesn't pin either, so **a fresh container build gets the same versions**. Worth pinning (or adapting) before the next deploy.

**Rulings made on the owner's behalf** (each with its cost if wrong; the full ledger is `.superpowers/sdd/2026-11-06-notifications/progress.md`): under 360 px the reader hides the gear, not the bell (one more tap to Settings); the bell asks again 1.5 s after the page's own Index / Convert settles (else the next 60 s poll); re-indexing after deleting a conversion notifies too (one extra notice); a read failure keeps its warning icon, a resolved one shows a green check; the list loads 30 rows with **Show more**; admins' "shortened" notices use the content's own name; a personal access token can read its owner's notices; the two-workers test is a takeover, not truly concurrent (a duplicate would merge by key anyway); a legacy re-upload is scheduled without notices and has no test of its own.

**The decision sheet, as the owner filled it in** (doc "Natural Reader — decisions and next steps", read 2026-11-06; it replaces the matching lines of the 2026-11-05 bucket list below):

- Release v2.11.0: **Done**. Deploy v2.11.0: **Done** (so live now runs 2.11; not checked from here). Live Google recognizer: **Done**. Clear the old speech checkpoints: **Yes** (not confirmed done). A fresh reviewer before tags: **Later**.
- Decisions: accept the CPU slowdown and reword the design, keep the "file too big" note, warn at a model switch that hides replies, keep only each plan's `progress.md`, delete merged local branches: all **Yes** (the CPU rewording and the warning aren't built yet; 6 merged branches are left, `feat/c2-multi-document` among them). **The auto-pusher is the owner**, syncing by hand: not a mystery any more.
- Notifications: all seven design answers given (built here). The 15 never-run checks, the on-hardware list and the backlog priorities: still blank.

**Next.**

1. **The owner decides** about the 3 failing tests: my recommendation is a small separate fix pinning (or adapting to) python-multipart and pgvector before any rebuild, since a fresh container gets those versions. Then merge / release `feat/notifications` when they say.
2. Deferred minor: a re-embed stopped by `tick`'s refused-target path doesn't resolve its "paused" notice (reading it clears it).
3. The sheet's order after notifications: figures, which will add a "pictures described" sender (one kind + one call). Decided on the sheet but not built yet: the model-switch warning and the CPU rewording.

---

## 2026-11-05 — v2.11.0 released: choose the embedding model, and change it without losing search

**State.** On the owner's "Merge" and then "please do the release": `fix/bucket-list` and `feat/embeddings-2b` fast-forwarded into `development` (`dbf346c`, 30 commits), the release commit on top (version 2.11.0, changelog dated, `docs/Release_notes/RELEASE_NOTES_v2.11.0.md`, TESTING rows), `development` merged into `master`, annotated tag `v2.11.0`, pushed, and a GitHub release from the notes. Gates on the merged tree: pytest 3099 passed / 16 skipped, vitest 1849 in 152 files, eslint 0 errors, build OK. The only review of phase 2b is my own (no fresh reviewer: agents only when the owner asks). The scratch test database container stopped by itself once this morning (clean exit around 10:02); `podman start nr-c21-testpg` brought it back, and every test erroring at once is that, not the code.

**Not deployed.** The live backend still runs v2.9.0 code, so one deploy brings 2.10 and 2.11 together. Back up first (migration 025 runs at start), then `./startup.sh rebuild`, `npm run build`, `sudo ./deploy.sh`; then Admin → Chat options → Google Cloud and tick the recognizers, since the live `.env`'s `GOOGLE_SPEECH_RECOGNIZER` names the deleted `asr-si-ta`. The 2.8 GB of original checkpoints in the live `cache` volume can go after (DEPLOYMENT, "Originals left by 2.10 and earlier").

**Next.** The owner's decision sheet (a private doc they're filling in) sets the order; the bucket list below is the inventory. My recommended start: deploy, then design notifications for each person, then figures.

## 2026-11-05 morning — the phase 2b follow-ups, on `feat/embeddings-2b` (merged, released in v2.11.0)

**State.** Same branch, nine more commits after `b00209f`, on the owner's "First fix the issues you found" and their question "why to check embedding available do load the model … loading unloading constantly will kill the ram right?". Not merged, not pushed. Gates: pytest 3099 passed / 16 skipped, vitest 1849 in 152 files, eslint 0 errors (the same 24 warnings).

**What changed.** (1) Checking never loads a model: the Overview reads Ollama's `/api/tags` and `/api/ps` (or an OpenAI-compatible `/models`), and the size, checked once (when chosen, or once by the loop after a start, `_check_current`) and kept in `embedding_state` (`checked`, `current_error`). The probe unloads what it loaded unless a re-embed follows. A fresh install with `EMBEDDING_MODEL=qwen3-embedding` now gets its `dimensions` recorded (it never did). (2) Re-embed progress counted from the table, with a running rate: "(24%), about 7 minutes left", a bar, and notices when done, paused or stopped elsewhere. (3) The five deferred minors: a refused passage is halved until it fits; a target changed mid-re-embed stops or restarts the build; claims use the database clock; a provider warning once per process; a DB hiccup keeps the model last read (and the search route reads the embedder once). (4) Embedding models left out of the chat picker (`Capabilities.embedding` from `/api/show`, known families, the env model). (5) The Overview's Embeddings line opens Models.

**Walked live (DB `nr_embed_walk2`, two backends :8100 and :8101 on it, app on :5174, providers `ollama` and `v1` = Ollama's own OpenAI-compatible `/v1`).** The Overview left nomic's Ollama expiry unchanged to the nanosecond, and with nothing loaded said "Not in memory now" and loaded nothing (both providers). The chat screen's Model picker lists no embedding model. Re-embed to embeddinggemma-2 with two workers: one filled (the claim never moved), one switch, 313 passages in 80 s; the line went 10% "about 2 minutes left", 30% "less than a minute left", then "Re-embed done: …". Over `v1`: Check, the same model switching at once, the Overview, a document question answered from the right page, and a 313-passage re-embed through `/v1/embeddings` (started on :8100, filled and switched by :8101).

**Mistake owned.** `a2f7707` was committed with one test red (the gate read only the summary line); `fc3bcaa` fixed the test's stand-in, and commits since are gated on "passed" with no "failed".

### Bucket list (as of 2026-11-05; replaces the 2026-11-03 one below)

**Done since 2026-11-03.** Released in v2.11.0, from `fix/bucket-list`: `BOOTSTRAP_ADMIN_EMAIL` reserves the seed admin, a People tick changes only that capability, the speech lists settle instead of switching at each arrow, conversions use a scratch download under a lock, `touch.stamp` skips on a full pool, the eval scorer takes "do not list". From `feat/embeddings-2b`: phase 2b embeddings and its follow-ups. Earlier: a recognizer per language and the current time (v2.10.0); speech models offered to people, a model by language, a reply voice per person (v2.9.0).

**Waiting on the owner.**
- Deploy: the live backend runs v2.9.0 code, so v2.10.0 and v2.11.0 aren't live. The live `.env`'s `GOOGLE_SPEECH_RECOGNIZER` names the deleted `asr-si-ta`. About 2.8 GB of original checkpoints sit in the live `cache` volume (DEPLOYMENT, "Originals left by 2.10 and earlier").
- Decisions: the CPU anti-goal (recommended: accept and reword); a file too large for the model (refuse or note); warn before a model switch hides replies; the auto-pusher; how SDD workspaces are kept (phase 2b's is kept until then).

**Owed on real hardware (owner).** Talk with speakers and no headphones (echo), a real room, a phone, Safari; Kokoro `fp16` by ear; real Sinhala and Tamil voices through Google, and whether they're good enough; Chinese and Japanese voices; a phone keyboard over the popup; embeddings and re-embed speed on a GPU.

**Owed checks (never run).** A person without chat access; the speech choices as a non-admin (throwaway Keycloak); a blocked microphone prompt; the 2-minute stop; a real OpenAI-compatible speech server; several workers swapping speech models; `compose.speech.yml` on a running stack; Docling Describe and Accurate; Auto turned Ask, the yes path; V1 reader error, Retry index, the freeze fix; two users on one browser; a share recipient; `startup.cmd` on Windows; indexed documents with a NULL `embedding_model`; embeddings on vLLM, OpenAI and OpenRouter themselves (Ollama's `/v1` was walked).

**Next builds, in the owner's order.** (1) Figures: keep pictures, describe them with a vision model, let the chat show them; the DeepSeek-OCR preset (embeddinggemma-2 can embed pictures too). (2) The rest of this list. (3) Agent profiles. (4) The PBX.

**Notifications for each person (new, the owner, 2026-11-05; not designed, not placed in the order).** An inbox per person, **not a popup**: a list they open, **Mark all as read**, and a **scheduled cleanup** of old ones. The owner's three points; the rest is to settle in its design. Likely first senders (my guesses): a re-embed done or paused, passages a model refused and that were shortened (today only in the server log), a conversion or indexing finished or failed, rebuilds that failed. Open questions: who gets an admin notice (every admin?), how long one is kept, where the unread count shows.

**Other builds, unplaced.** Talk smoothness: a shorter silence (700 ms now), a turn detector (Smart Turn v3), streaming voice; speaker verification (the busy-room colleague); audio straight to a model; Sri Lankan Tamil; tool calls drawn inline where they happened.

**Bugs and limits.** Two people talking at once queue. A model can pass real values to `READER_MODEL`. Vitest flakes under load. Project eval `features` fails every run; citations 87.9% against 90%. A passage shortened for an embedding model shows only in the server log. The `showHeaderControlsOnMobile` phone overflow (not rechecked since 2026-11-04).

**Robustness.** Resumable streams, a tested backup restore, a lock around migrations, a pool-slot limit, backup guidance.

**Providers.** A `/models` fallback, per-provider params, a native Anthropic adapter; vLLM, LiteLLM and Unsloth unrun; a GPU or NPU image.

**Features (the owner's wish-list).** Bulk project upload; auto tags and descriptions; Markdown and PDF side by side; MCP; agents; knowledge-base refresh; chat search, export, edit and regenerate; saved roles; prices per model; Auto model routing; V2 compare and review-before-current; C2.2 digests.

**Housekeeping.** The AppArmor pasta fix (sudo); disk 91% full (43 GB free, 2026-11-05); 26 branches merged into `development` that could go; stale memories.

---

## 2026-11-05 early morning — embeddings, admin console v2 phase 2b, on `feat/embeddings-2b`

**State.** Branch `feat/embeddings-2b` from `fix/bucket-list` (`348823e`), so it carries those fixes too; neither is merged into `development`. Plan `docs/superpowers/plans/2026-11-05-admin-console-v2-phase2b-embeddings.md`, executed natively with the owner's "commit as you go" (commits `6f153f3..`, one per task). Gates: pytest 3066 passed / 16 skipped, vitest 1844 in 152 files, eslint 0 errors (the same 24 old warnings). Migration **025** (`doc_rebuilds`). The ledger with every ruling is `.superpowers/sdd/2026-11-05-admin-console-v2-phase2b-embeddings/progress.md` (git-ignored; kept until the owner decides how SDD workspaces are kept). Final review: a self-review (no subagents, the owner's rule), which found and fixed three issues in `a4b4c87`.

**What a person can do now, and the control for each step.** Admin → **Models** → the **Embeddings** box: see the model in use; choose **Embedding provider** and **Embedding model** (the provider's own list, embedding models first; a typed name when it lists none); **Check**; **Use this model** (on only after an admitted check of what is picked); watch "Re-embedding for … : n of m passages" there and in **Overview**; **Cancel the re-embed**; **Back to the server's setting**. A changed `EMBEDDING_MODEL` re-embeds at the next start. Nothing is API-only.

**Walked (scratch backend :8100, DB `nr_embed_walk`, Chromium 1366 and 360 px, the owner's Ollama, cloud chat `gemma4:31b-cloud`).** Three docs (313 passages) indexed with nomic through the new batched client. Overview with nomic unloaded: it probed and `ollama ps` was empty again after (the owner's "nomic always loaded" report: every `/api/embeddings` call in the Ollama log during chats matched a `GET /v1/admin/overview` on the live backend; the chat embeds nothing without documents). Check embeddinggemma-2:740m (1.3 s), Use, progress; a document question during the re-embed answered with a page citation; the switch came by itself (313 passages in 109 s); the same question after; every document current, nothing queued. Cancel a second re-embed: stayed on embeddinggemma. A third one killed with `kill -9` at 64 of 313: after a restart the dead claim held for its 3 minutes, then the new worker went on from 64 and switched once. **Not walked:** the chat question through the chat *UI* (asked through `POST /v1/chat/sessions/{id}/turns`, as the UI does; the chat UI didn't change); an `openai`-kind embeddings endpoint (none called); two workers at once (`WORKERS=2`), covered by the queue's two-connection test only.

**Measured (laptop CPU, no GPU).** Re-embedding: nomic-embed-text 6.4 passages/s (about 2.5 min per 1,000), embeddinggemma-2:740m 2.7/s (about 6 min per 1,000). The document eval (`scripts/eval_doc_qa.py`, `ollama:gemma4:31b-cloud`): **9/9 with either model**, inline citations 4/4 each. The 30-passage fixture can't tell them apart; one real question in the walk went better with nomic (it found "127.0.0.1:8000" on page 1, embeddinggemma didn't). The default stays nomic-embed-text.

**For the owner.** (1) Deploying this fixes the "nomic loaded while chatting" only once the live backend runs it. (2) Out of scope, found here: the chat model picker hides only the env's `EMBEDDING_MODEL`, so another embedding model pulled on Ollama (embeddinggemma-2 today) is offered as a chat model and fails with HTTP 501 if picked; a fix reads Ollama's `/api/show` capabilities (fixed in the follow-ups above). (3) Next: the figures phase, designed now that pictures can be embedded too (see memory `reference_multimodal_embeddings`).

---

## 2026-11-04 near midnight — bucket-list fixes on `fix/bucket-list` (committed, `388bf09..348823e`, not merged)

**State.** Branch `fix/bucket-list` from `development` (`b25cf35`, v2.10.0), on the owner's "let's finish our long pending tasks". Committed 2026-11-04 on the owner's word, eight commits, not merged into `development`. Gates: pytest 3010 passed / 16 skipped, vitest 1830 in 151 files, eslint 0 errors (24 old warnings), build OK. CHANGELOG `[Unreleased]` lists each fix.

**Fixed (each with a test that failed first).** `BOOTSTRAP_ADMIN_EMAIL` now reserves the seed admin (branch 3 claims it only while its email is the sentinel `admin@localhost`), and the founder's email claim gets the bootstrap capabilities (the founder-lockout trap on the first login). A People tick sends `add_capabilities` / `remove_capabilities`, applied to the row as it is now. A short native list marked `settle` (speech engine, speech model) chooses on Enter, blur, or 1 s after the last arrow step: on a Mac the arrows open the menu and its Enter never reaches the page, hence the pause. Conversion downloads the original into its scratch folder (no more ~925 MB kept per fine-tune) under a `filelock` per model in `HF_HOME/speech-converting`. `touch.stamp` waits at most 0.5 s for a pooled connection, else skips. The Speaking chip says "Auto (Sinhala)" when Google's first recognizer hears one language. The eval scorer takes "do not list". The reader's goal text documented as a path for conversation content to a reader at another provider (USER_GUIDE).

**Walked in Chromium** (scratch backend :8100 with a dummy `SPEECH_URL`, DB `nr_bucket_walk`, dropped after): stepping the engine list down and back sent nothing, a step and a pause sent one PUT; a tick on a list loaded before Tess's roles changed kept them (`{chat,reader,talk}`).

**Live volume, owner's call:** the three originals (~2.8 GB) are still in the live `cache` volume; DEPLOYMENT "Originals left by 2.10 and earlier" has the commands.

## 2026-11-04 late night — v2.10.0 released: a recognizer for each language, and the time

**State.** On the owner's "commit and do a release": the clock tool and docs committed on `feat/google-recognizers` (`de7ac05`, `4654670`), the branch fast-forwarded into `development`, the release commit on top (version 2.10.0, changelog dated, `docs/Release_notes/RELEASE_NOTES_v2.10.0.md`, TESTING rows), `development` merged into `master`, annotated tag `v2.10.0`. **Not deployed**: the live backend image is v2.9.0 code, and the live `.env`'s `GOOGLE_SPEECH_RECOGNIZER` names the deleted `asr-si-ta` (live speech has been Whisper since 19:01). To deploy: `./startup.sh rebuild`, `npm run build`, `sudo ./deploy.sh`; then Admin → Chat options → Google Cloud and tick `asr-si-en`, `asr-ta-en`, `asr-en`.

**Next, per the owner:** the bucket list below (the 2026-11-03 one), then the PBX. Agent profiles stay parked ("for later days"), but a PBX channel will need them.

## 2026-11-04 late night — Google recognizers chosen in the console: built and walked live, committed, released in v2.10.0

**Update 21:50.** The recognizer work is committed (`cd1c3bd`, owner's "Yes commit"). The owner now has three Chirp 2 recognizers in asia-southeast1, one language each: `asr-si-en` (si-LK), `asr-ta-en` (ta-IN), `asr-en` (en-GB); Sinhala and Tamil walked through the app, Chirp 2 en-GB through Google's default recognizer. **Also built, UNCOMMITTED:** the `current_time` chat tool (owner: "for tool yes"), walked with `gemma4:31b-cloud`, plus DEPLOYMENT rows for the Chirp 2 results. Gates: pytest 2997 / 16 skipped, vitest 1817, eslint 0 errors, build OK. Profiles are parked by the owner ("for later days").

**State.** Branch `feat/google-recognizers` from `development` (bf2c012, v2.9.0), on the owner's "sure go ahead" to a recognizer list in the panel. Spec `docs/superpowers/specs/2026-11-04-google-recognizers-design.md`, plan `docs/superpowers/plans/2026-11-04-google-recognizers.md`. **Nothing committed**: commits for this work weren't delegated, so they wait for the owner's word. Gates: pytest 2988 passed / 16 skipped, vitest 1816 in 151 files, eslint 0 errors (24 old warnings), build OK.

**What an admin can do.** **Admin → Chat options → Google recognizers** (once `GOOGLE_APPLICATION_CREDENTIALS` or `GOOGLE_SPEECH_RECOGNIZER` is set): every ACTIVE recognizer in the key's project, read live from all 17 regions in about 3 s, with model, languages by name and location; tick in order, **Move up**; a clip goes to the first ticked recognizer that lists its language, Auto to the first. Only a name Google listed is saved (its location is the host the token goes to; names also pass a strict pattern, `server/speech/google_names.py`). The Speaking chip and What it heard name the recognizer.

**Live, with the owner's key (scratch backend and DB, Chromium 1366/360 px).** The console listed their two recognizers, reordered and saved through the UI. Three real Sinhala recordings → `asr-si-en` (`chirp_2`, `si-LK`, asia-southeast1) → Sinhala text in 1.0–1.5 s. Tamil and English reach `asr-ta-en` with the right codes, but **Google refuses `chirp_3` in asia-southeast1 on every clip** ("no longer generally available in region asia-southeast1") while reading the recognizer works, so status says ready. Through Google's default recognizer: `chirp_3` in `us` heard Tamil and English right and picks between them on Auto; `chirp_2` heard Sinhala in asia-southeast1 and us-central1. **The owner's fix:** a `chirp_3` recognizer in `us` (or `eu`) with `ta-IN` and `en-GB`, ticked in place of `asr-ta-en`.

**Found and fixed while walking.** Google names projects by number in recognizer names (a typed id is now saved as Google's name, and one project is listed once); six regions at once took 5.5 s, all at once 3 s; `chirp_3` with several languages no longer shows "Auto hears only …"; a refused clip now logs Google's words. Trap for walks: this shell is zsh, so `${2:+-F language=$2}` doesn't split and curl sent no language.

**Owner asks still open (not designed).** Agent profiles: several named assistant profiles (librarian-default, call-agent, librarian-telephony), add/edit/delete, one active, ready for a future PBX channel; today there is one `assistant_profile` (`server/services/assistant_profile.py`). The bucket list below is still pending. And the cache volume's 2.8 GB of original checkpoints (offered fix, no answer yet).

## 2026-11-04 night — v2.9.0 released: speech each person chooses

**State.** On the owner's "merge this to main and we can release this": `feat/speech-choices` (8c3b70a) fast-forwarded into `development`, the release commit on top (version 2.9.0, changelog dated, `docs/Release_notes/RELEASE_NOTES_v2.9.0.md`, TESTING counts), `development` merged into `master`, annotated tag `v2.9.0`. Gates on the merged tree: pytest 2946 passed / 16 skipped, vitest 1806 in 150 files, eslint 0 errors, build OK.

**Found since, not built.**
- **The owner's two new Google recognizers** (`asr-si-en`, `asr-ta-en`, `asia-southeast1`, `chirp_3`): the Sinhala one lists `sl-SI`, which is Slovenian. Google's Chirp 3 language table (read 2026-11-04) has no Sinhala at all; its supported-languages table lists `si-LK` only for `chirp` and `chirp_2`, in `asia-southeast1` among others. Today's engine takes one `GOOGLE_SPEECH_RECOGNIZER`; a recognizer per language is the owner's next ask (design not yet approved).
- **Disk:** the backend's `cache` volume holds 4.4 GB, of which about 2.8 GB are the original checkpoints of the three converted fine-tunes (925 MB each), never read once converted (`server/speech/convert.py` downloads into HF_HOME and keeps them). The owner was offered a fix: convert from a temporary download, and clear the three originals from the live volume (needs their yes).

## 2026-11-04 evening — speech each person chooses: built, walked, on `feat/speech-choices`, then released as v2.9.0

**State.** `feat/speech-choices` from `development` (cb70b8f), 12 commits, every one on the owner's delegated "you have your decision to commit": magnetic sliders (096c350), the phone header (f3a09f5), the plan (afd1216), the seven plan tasks (3e7821a..89c175f) and a Home/End fix (e790752). Not merged into `development`: that still needs the owner's word. The auto-pusher pushes the branch. Gates on e790752: pytest 2946 passed / 16 skipped, vitest 1806 in 150 files, eslint 0 errors (24 old warnings), build OK.

**What a person can do now** (spec `docs/superpowers/specs/2026-11-04-speech-choices-per-person-design.md`, plan `docs/superpowers/plans/2026-11-04-speech-choices.md`):
- **Admin → Chat options → Speech model → Offered to people**: tick the Sinhala and Tamil fine-tunes; ticking downloads them (the console says Downloading until they're here).
- **The Speaking chip** beside the microphone (above the message box on a phone) and in the Talk panel: Auto, English, Sinhala, Tamil, each with its model; one tap, the next clip goes in that language, Talk keeps going. On Auto Talk says "Auto (English)" (Talk sends SPEECH_WINDOW_LANGUAGE on Auto: the likely reason Google "only heard English"). What it heard names each clip's language and model.
- **Settings → Chat → Reply voice** when Google reads the replies: Google's voices, the admin's as default, a sample in three languages fetched once per voice per session.
- The server keeps up to `SPEECH_MODELS_LOADED` (3) models per worker, holds each request's engine, waits for a load, falls back to the default, trims memory on drop.

**Measured.** One Talk conversation Sinhala → English → Tamil (scratch, Chromium): heard by whisper-small-si / small / whisper-small-ta with correct text; first clips 1.8 / 0.8 / 1.6 s; the backend 1,238 → 2,854 MB. Talk's limits hold on the fine-tunes (3/3 synthetic clips each), but **they say no_speech 0.00 for any voice**, an English question and a colleague's English included, so on them only the VAD, empty text and echo checks filter (DEPLOYMENT.md, Offering models to people). Stock `small` dropped short Sinhala and Tamil greetings as noise. The real Sinhala/Tamil recordings of v2.5.0 aren't on disk any more: the check used Gemini-TTS voices.

**Not done.** The non-admin walk through a throwaway Keycloak (a scratch admin walked every screen). A real Google reply voice (the walk stubbed /v1/chat/voice: the owner's key wasn't used). Real Sinhala/Tamil speakers in Talk. Deferred minors in the ledger summary: a stale default id in the pool after an admin switch, conversion on offer with 1 thread, language names in English.

**Next.** The owner tries it; merge into development and release when they say. Still open: speaker verification (the busy-room colleague), the current_time tool, inline tool calls, the showHeaderControlsOnMobile phone overflow.

## 2026-11-04 afternoon — v2.8.0 merged and tagged; next, speech models and voices each person chooses

**State.** On the owner's "merge and tag currently where we are": `fix/talk-in-a-room` (3d43a4b, bf9f211, the release commit) fast-forwarded into `development`, `development` merged into `master`, annotated tag `v2.8.0` on that merge. Not pushed by this session and no GitHub release (the owner said merge and tag only); the outside auto-pusher had already pushed the branch up to bf9f211. The model-choice design (`docs/superpowers/specs/2026-11-04-speech-choices-per-person-design.md`) is NOT in the tag: it is being revised with the owner's 14:22 input.

**The owner's input, 14:22.** Today speaking Sinhala, English or Tamil means an admin switching the deployment's one model. They want to switch between (about) three models during a conversation. Google speech-to-text worked only for English for them (cause not checked; v2.7.0's live test heard all three, so likely their recognizer's language list), while Google's Sinhala voice is good: Google stays an admin choice because it costs money, but when the admin turns Google's voice on, a person should pick their own voice and hear a short sample first. Kokoro needs a finer speed control than the presets: a slider that moves linearly but hops between round values, 0.05 apart.

**Since, on `feat/speech-choices` (from `development`), uncommitted:**
- **Every slider is magnetic** (`src/components/SnapSlider.jsx`, logic `src/lib/snap.js`): a real range input with `step="any"`, pulled onto round values within 6 px (9 px for a home value like 1× speed), capped at 40% of the gap (50% for home) so values in between stay reachable; arrows jump to the next round value, Shift+arrow by the fine step, and a change with no pointer down (a screen reader) steps to the next round value. Used for Speed (0.5–2×, 0.05, home 1×; Kokoro refuses outside 0.5–2.0), Volume (5%) and the Talk settings sliders. The owner asked for no marks under it. Measured in Chromium sweeping the track 1 px at a time: 79% of positions land on a round value on a 470 px track, 84% on a 282 px one, and 58 / 46 values in between are reachable. Trap found: with `step={fine}` the browser rounds the pointer first, leaving only 60% or 100% possible. Admin → Defaults → Reading speed takes 0.05 steps.
- **Phone header fixed** (owner: "your recommendations are correct"): `ViewMenu` in `src/components/ViewSwitcher.jsx`, one button with the open view's icon and a menu (menuitemradio, `useMenuDismiss`), shown below `sm`, and in the reader below `xl` where the 271 px playback controls need the room. Measured in Chromium with phone emulation for an admin in all four views at 320–1440 px: nothing wider than the screen (before: 360 px +62, 768 px reader +164, 1024 px reader +15); the menu stays on screen at every width; Settings fits a 360 px phone. Left alone: `showHeaderControlsOnMobile` (the person's opt-in to playback controls on a phone) still overflows a phone.
- **The design is rewritten** as `docs/superpowers/specs/2026-11-04-speech-choices-per-person-design.md`: a "Speaking" language switch in Talk and beside the microphone (the server picks the model from the language, first offered model made for it, else the default), the per-worker pool (engine held per request, wait for a load, `malloc_trim`, default 3 places), and a per-person Google reply voice with a cached three-language sample. **Read from the code: Talk sends `SPEECH_WINDOW_LANGUAGE` (`en`) with every clip when Speech language is Auto**, which very likely is why Google "only heard English" for the owner (their recognizer lists si-LK, ta-IN, en-GB); setting Speech language to Sinhala is today's workaround.

## 2026-11-04 midday — Talk settings, and the busy-room gate made a setting: committed on `fix/talk-in-a-room`

**State.** Branch `fix/talk-in-a-room`: `3d43a4b` (the first gate) and the commit after it (this work), both committed on the owner's word. Nothing pushed; `development`'s `d48209f` isn't pushed either, and the branch isn't merged into `development`. At 13:30 the owner was deploying this commit to check it live; until then their stack ran the first gate (rebuilt 10:13–10:16), where `SPEECH_WINDOW_GATE_DB=0` turns it off. With this commit that value is out of range (3 to 30): one warning, and the gate is off by default anyway.

**The owner's report.** With the first gate their turns were "gone before I even finish": the live log showed sentences arriving as pairs of clips (4.7 s then 3.1 s, 8.4 s then 2.1 s). They had sat back from the microphone. They asked for runtime settings, with the known-good values referenced, and for people to choose a Whisper model from an admin's list.

**What changed.**
- **Settings → Talk** (`src/components/settings/TalkSettingsPanel.jsx`, logic in `src/lib/speech/talkSettings.js`), for someone who may talk: the three microphone switches, Ignore quieter voices and How much quieter, the pause that ends a turn, the speech that counts as a turn, how sure the VAD must be. Defaults are the server's `/v1/speech/status` window (the microphone's: on), shown beside each control; per device (`usePersistedState('talkSettings')`), only changed values stored, a value moved back to the default forgotten; Reset to defaults. The Talk panel has a sliders button to it, says "Ignoring voices N dB quieter than yours", and Copy numbers includes the settings.
- **The gate is off by default** (`SPEECH_WINDOW_GATE`, new; `SPEECH_WINDOW_GATE_DB` now 3 to 30). Automatic gain is back on by default.
- **The gate's rule** (`gate.js`): in a turn, that turn's own level; between turns, the loudest of the last three turns Whisper accepted; one margin for starting and staying. `endTurn()` returns `learn`, which the conversation calls on a speech verdict.

**What the tests found, in order** (scratch: `vadlevel/real*.py`, `drop*.py`, `office*.py`, `talk2/sitback.mjs`, results in `walk3/`):
1. On 20 real recordings, sitting back 6 dB: first gate 0–75% of speech kept, no gate 69–100%, the new rule 65–100%.
2. Walked in Chromium (Whisper `small`, a colleague reading nonstop ~13 dB below, three of four questions 6 dB further back): **every rule let her sentences through as turns once one opened**: first gate 19 of 22 clips hers, new rule at 9 dB 41 of 43, at 6 dB 52 of 56. Loudness can't say whose voice it is, and Whisper accepts her words because they are speech. The earlier clean walk of the first gate used `base.en` with every question at the usual level; which of the two kept her out isn't known. Not the model rejecting her: measured at 13:55 (scratch `pool/verdicts.py`), `base.en` calls 5 of 6 four-second pieces of her recording speech, `small` 4, `base` 3, and all 7 questions are speech on all three.
3. Tried and dropped: the last accepted turn alone (she took over at once); a strict 4 dB start with the in-turn rule (sitting back lost whole utterances again); a start needing 6 of 8 loud frames (lost real speech even at the usual level).
Every rule ends turns in that room, which gate-off never does. docs/DEPLOYMENT.md "Talk in a busy room" has the tables and says plainly what it can't do.

**Verified.** vitest 1751 in 144 files, pytest 2906 passed / 16 skipped, eslint 0 errors (24 old warnings, none in changed files). Every gate rule is checked by a wrong gate it catches. Settings → Talk and the panel walked at 1366 and 360 px (a phone's 44 px button rule had made the switch a circle; fixed). The 360 px page scrolls sideways because of the header, on every Settings tab: older than this work, not chased.

**Next, proposed and not built.**
- **Speaker verification**: recognise the person's voice, so a colleague's turn is dropped whatever its loudness. The real fix for the office.
- **Each person chooses their speech model**: design `docs/superpowers/specs/2026-11-04-speech-choices-per-person-design.md`, revised 14:00 after reading the code and measuring, not approved, uncommitted. The read found two things the first draft missed: the transcription route swaps the worker's one engine and reads it back, so two people on two models could be heard by each other's model; and a model that isn't loaded refuses the recording with 503. Measured (scratch `pool/`): a dropped model keeps ~250 MB in the process unless `malloc_trim(0)` runs; `small` + `base` held 886 MB; Talk's speech-or-noise limits hold on `small`, `base` and `base.en`.
- Still open from the night entry: the `current_time` tool and inline tool calls.

## 2026-11-04 night — Talk in a busy room: built and walked on `fix/talk-in-a-room`

**Superseded the next morning.** The owner deployed this and the gate cut their turns in half when they sat back from the microphone: its learned level only ratchets up, and a turn needs a voice within 4 dB of it to start. The entry above makes the gate a setting, off by default, and changes how it learns.

**State.** Branch `fix/talk-in-a-room` from `development` (`d48209f`, the v2.7.0 docs commit, which is committed and NOT pushed). All of the work below is uncommitted, awaiting the owner's word. The backend container on the owner's machine was rebuilt 2026-11-03 21:59 with v2.7.0 code, so the deploy has probably happened (frontend not checked).

**The owner's report.** In an office, on a phone, Talk heard a colleague two desks away and never sent the turn. On a laptop they work around it by lowering the microphone volume; a phone has no such control.

**Why.** Silero tells speech from noise, not near from far: a voice 35 dB quieter still scores 0.97. So her voice held every turn open and opened turns of its own. Threshold settings can't fix that. Walked in Chromium with her voice 14 dB quieter throughout: no turn ended without Send, no reply ever played, and the clips were 14–72 s of mostly her words.

**What changed.** `src/lib/speech/gate.js`: a frame more than `SPEECH_WINDOW_GATE_DB` (default 9) below the person's learned level is silence; a start needs 4 dB. The level is learned only during a turn under way (the walk caught her syllables between turns pulling it down 5 dB in 6 s), and a clip Whisper calls noise gives back what its turn taught (otherwise a cough could make Talk deaf for good). It hooks vad-web 0.0.31's private `frameProcessor.modelProcessFunc`; `listen.contract.test.js` fails if an upgrade moves it. The microphone opens without automatic gain. Tapping the circle while **Hearing you** sends at once (`setOptions({ redemptionMs: 32 })`, no microphone restart). **What it heard** scrolls inside 192 px, says when a phone kept its own gain, and **Copy numbers** includes what the browser applied. The walk with the gate on: turns ended 0.6–1.0 s after the last word, transcripts clean, no reply paused.

**Known limit.** If someone else is talking when Talk starts, the first turn begins with their words and ends about 3.7 s late. Real office, real voices and phones are untested: the owner's phone session is the check. The scratch DB `nr_websearch_walk` on :5434 and the walk scripts (`scratchpad/talk2/office*.mjs`, `scratchpad/vadlevel/office*.py`) are scratch.

**Found, not built: the owner's other three points of 2026-11-04.**

- **Web search** is fine underneath: an approved search answered the weather with sources in 6.2 s. In "Ask first" mode, though, a typed reply says "I don't have access…" above the card (`OFFER_NOTE_NO_DOCUMENT`), and Talk never searches (`orchestrator.py:301`: ask becomes off for spoken turns). With **Search without asking**, Talk answered weather and news in 3–4 s. The owner said to skip this part for now.
- **No clock.** Since v2.4 the rules carry only the date (`context.today_line`), to keep the prompt cache and because a minute clock was misread. Proposal: a `current_time` tool.
- **Tool calls out of order.** A reply's step texts are one string, and its tool calls are a separate list drawn under the whole reply (`ChatView.jsx` `ToolCallsDisclosure`). Nothing records where each call happened. Proposal: record the text offset on each call (live and saved) and draw a one-line chip there.

---

## 2026-11-03 evening — Google speech tested live against Google, released as v2.7.0

**State.** `feat/google-speech` merged to `development` and `master` and **released as v2.7.0** on the owner's earlier "go ahead" (which covered the live test, merge and release). **Not deployed.**

**What a person can do.** Admin → Chat options → **Speech recognition: Google Cloud** and **Voice for the chat and Talk: Google Gemini-TTS** (30 voices). People then dictate and Talk in English, Sinhala and Tamil, picking their language in **Settings → Chat → Speech language**, which lists only the recognizer's languages.

**Live findings** (owner's key, loopback, real Chromium with the simulated microphone; numbers in DEPLOYMENT "Google Cloud speech" and the spec's last section):
- The first 403 was the Speech API off in the **OAuth file's** project, which I had wrongly taken for the recognizer's. The recognizer lives in the service account's own project. A 403 with `SERVICE_DISABLED` now names the API and project instead of telling the admin to add a role.
- `long`/`global` handles Sinhala (the docs' table said it wouldn't), but with no language named it hears only its first (`si-LK`), so English and Tamil came back as Sinhala. Settings and the Overview now say "Auto hears only Sinhala"; `chirp_3` with `auto` tells all three apart (tested in `us` through the implicit recognizer, nothing created in the owner's project). Talk was never affected: it sends `SPEECH_WINDOW_LANGUAGE` (`en`) for Auto. The message-box microphone was.
- First sound in Talk, medians of 5 English questions: Whisper+Kokoro 2.07 s, Google+Kokoro 3.01 s, Google+Gemini-TTS 7.08 s (Sinhala 6.30, Tamil 5.43, one clip each). Gemini-TTS has a floor of about 2.3 s per sentence; `flash-lite-preview` saves 0.3–0.5 s. `speakingRate` works.

**Owed by the owner.** Listen to Gemini-TTS in Sinhala and Tamil before turning it on for people. Decide whether to make a `chirp_3` recognizer with `auto`, or set **Admin → Defaults → Speech language** for the `long` one. Real voices (the Sinhala and Tamil clips were Gemini's own). The older items below still stand: Talk on real hardware, the CPU ruling, the `BOOTSTRAP_ADMIN_EMAIL` finding, the stale People tick.

**Open levers, not built.** Streaming synthesis (gRPC) would cut Gemini-TTS's first sentence; a shared HTTP client would save a TLS handshake per sentence; Talk doesn't check a stored language against the recognizer's list.

### Bucket list (2026-11-03; replaced by the 2026-11-05 one at the top)

Checked 2026-11-03 after the v2.7.0 docs pass. Done since the v2.5.0 list: the 375 px header, `AdminPanel.jsx`, `git config user.name`, Sinhala and Tamil (through Google).

**Deploy (owner).** v2.5.1's last fix, v2.6.0 and v2.7.0 are not live (live is `f8af89e`). Back up the database; `npm install` and `npm run build` (v2.6.0 added npm packages); rebuild the backend (`google-auth`); Node 22.13 or 24; the `talk` realm role (the owner made it); `GOOGLE_*` only if Google is wanted.

**Owner decisions.** `BOOTSTRAP_ADMIN_EMAIL` doesn't reserve the seed admin (security-relevant; fix in branch 3 of `resolve_or_provision_user`). A People tick from a stale list overwrites roles (fix: add/remove semantics on `PATCH /v1/admin/users/{id}`). The CPU anti-goal (recommended: accept and reword). Which recognizer for Google, and whether its voice is good enough. The auto-pusher. SDD workspaces. A file too large for the model: refuse or note. Warn before a model switch hides replies.

**Owed on real hardware (owner).** Talk with speakers and no headphones (echo), a real room, a phone, Safari; Kokoro `fp16` by ear; real Sinhala and Tamil voices through Google; Chinese and Japanese voices; a phone keyboard over the popup.

**Owed checks (never run).** A person without chat access; a blocked microphone prompt; the 2-minute stop; a real OpenAI-compatible speech server; several workers swapping speech models; `compose.speech.yml` on a running stack; Docling Describe and Accurate; Auto turned Ask, the yes path; V1 reader error, Retry index, the freeze fix; two users on one browser; a share recipient; `startup.cmd` on Windows; indexed documents with a NULL `embedding_model`.

**Next builds.** Admin-curated speech models and voices people choose among (spec: the speech window's "Admin lists"). Talk smoothness: a shorter silence (700 ms now), a turn detector (Smart Turn v3), streaming voice. Phase 2b embeddings (embeddinggemma-2, nomic, Qwen). Figures with a vision model and the DeepSeek-OCR preset. Audio straight to a model; a model per language or person; Sri Lankan Tamil.

**Bugs and limits.** Two people talking at once queue. The speech picker switches on every arrow key; conversions take no lock between workers. The `touch.stamp` second connection. A model can pass real values to `READER_MODEL`. Vitest flakes under load. Project eval `features` fails every run; citations 87.9% against 90%; the eval scorer's `_REFUSAL` lacks "list".

**Robustness.** Resumable streams, a tested backup restore, a lock around migrations, a pool-slot limit, backup guidance.

**Providers.** A `/models` fallback, per-provider params, a native Anthropic adapter; vLLM, LiteLLM and Unsloth unrun; a GPU or NPU image.

**Features (the owner's wish-list).** Bulk project upload; auto tags and descriptions; Markdown and PDF side by side; MCP; agents; knowledge-base refresh; chat search, export, edit and regenerate; saved roles; prices per model; Auto model routing; V2 compare and review-before-current; C2.2 digests.

**Housekeeping.** The AppArmor pasta fix (sudo); disk 92% full (40 GB free); 23 merged branches; stale memories.

---

## 2026-11-03 afternoon — Google Cloud speech for the chat and Talk: built, waiting for a service-account key

**State.** On `feat/google-speech`, cut from `development` at `9e05158` (v2.6.0), committed as it went on the owner's "go ahead" to the design (`docs/superpowers/specs/2026-11-03-google-speech-design.md`), which also covered testing live, merging and releasing as v2.7.0. **Not merged, not released, not deployed.** Release waits for one live test against Google with a real service-account key.

**What it does.** Off by default. A deployer sets `GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_SPEECH_RECOGNIZER` and/or `GOOGLE_TTS_MODEL`; an admin then picks, under **Admin → Chat options**, **Speech recognition** (Whisper / OpenAI-compatible / Google Cloud) and **Voice for the chat and Talk** (Kokoro / Google Gemini-TTS, one of 30 voices). Documents, audiobooks, a message's Audio download and the extension keep Kokoro. Talk listens in the person's own Speech language when set. `startup.sh` mounts the key read-only (`compose.google.yml`).

**Walked in Chromium with Google configured and a key Google-auth refuses** (the owner's first file was an OAuth web client): the admin switches, the engine line, the 30-voice popup, both Overview lines naming the wrong file, Talk disabled with "Ask your admin", Read aloud's toast "Google's voice isn't working right now. Ask your admin.", and the Settings → Chat note. **Not yet against Google itself:** every request and response shape is from Google's docs and unit-tested with mocks only.

**The owner's Google side (from the conversation, not in the repo):** recognizer `asr-si-ta`, `global`, model `long`, en-GB/si-LK/ta-IN, in the project the OAuth file names; service account `speech-sa@` in a different project. Google's tables list **no Sinhala for `long`** (only `chirp`/`chirp_2` in asia-southeast1, europe-west4, us-central1), and the service account needs Cloud Speech Client on the recognizer's project. Expect the live test to show both.

**Next.** The owner saves the service-account JSON key (`"type": "service_account"`) at the path they gave. Then: live test (English, Tamil, Sinhala clips through the recognizer; Gemini-TTS in each; first sound against 2.09 s; noise against the empty-result rule), fix what it finds, update TESTING counts, release v2.7.0 as v2.6.0 was.

---

## 2026-11-03 late morning — Talk moved into the chat, behind a `talk` role: released as v2.6.0

**State.** On `feat/speech-window`, merged to `development` and `master` and **released as v2.6.0** on the owner's word ("merge and drop a release"). **Not deployed.** The owner tried the Talk view and said "not smooth as other agents, but good start", and asked for it in the chat, as ChatGPT's and Gemini's talk modes are, with a role so others can use it.

**What a person can do.** In the chat (or the chat beside a page), with a model chosen: **Talk** beside **Send** → it listens at once, the typing box becomes the panel (circle, **Mute**, **End**, **What it heard**), the words fill the chat. Cut in by speaking or by tapping the circle. **End** or **Esc** gives the typing box back. An admin gives `talk` under **Admin → People** (or the Enroll form), or as the Keycloak realm role.

**What a person can't do yet.** Admin-curated speech models and voices for people to choose among: still the second half of the 2026-11-02 request, not built. Any language but English.

**Traps found by walking it** (throwaway Keycloak on :18081, scratch DB, fake microphone; numbers in `docs/TESTING.md`):
- **A brand-new account starts with no capabilities**; Keycloak roles are copied in at each later login, not on a reload. The owner had already added `talk` in their Keycloak: those people get it at their next login once v2.6.0 runs, or at once with a tick.
- **A People tick sends the whole set as the list shows it.** A list loaded before the person's second login sent `['talk']` and removed their `reader` and `chat`, in Keycloak too. Pre-existing for every role; documented in USER_GUIDE, not fixed. The fix would be add/remove semantics on `PATCH /v1/admin/users/{id}`.
- **`talk` alone gave an endless Loading…** (so did `docling` alone): fixed, the gate now needs a capability that opens a view (`src/lib/access.js`).
- **The admin's phone header was already too wide** without the Talk view (15 px at 375, 30 at 360); the narrow padding and hidden logo stay.
- **Found here, fixed later (see CHANGELOG): `BOOTSTRAP_ADMIN_EMAIL` didn't reserve the seed admin.** On a fresh database with it set to `admin@example.com`, `tess@example.com` signed in first and became admin: branch 3 of `resolve_or_provision_user` claims the seed row `WHERE oidc_sub IS NULL` for any brand-new identity, without comparing the pinned email, and the callback gave her the `admin` realm role too. Branch 3 now skips the seed row while its email is pinned.

**Owed.** The owner, on real hardware: speakers without headphones, a real room, a phone. Whether the smoothness is better, and what still feels rough; the open levers are a shorter silence (700 ms now), a turn detector (Smart Turn v3), and streaming the voice. Then admin-curated lists, then Sinhala and Tamil. One vitest flake seen once under load: "Escape cancels while recording" (voice input), passed alone and in two more full runs.

---

## 2026-11-03 — The speech window works in English, with a baseline

**State.** On `feat/speech-window`, cut from `development` at `86161f2`, committed as it went on the owner's "commit as you go". **Not merged, and not deployed.** Spec: `docs/superpowers/specs/2026-11-02-speech-window-design.md`. Numbers and settings: `docs/DEPLOYMENT.md`, "The speech window". The owner chose English first, on `gemma4:31b-cloud`, and put local-model speed aside.

**What a person can do.** **Talk** in the view switcher, when voice input is on → choose a model → **Start** → speak. To cut in, speak: the reply pauses, real speech stops it, a cough resumes it at the same word. **Mute**, **End**. **What it heard → Copy numbers** gives every clip's scores and timings. **Admin → Chat options → Speech model** now offers **Whisper base, English only** and **Whisper small, English only**.

**What a person can't do yet.** Everything in the second half of the owner's request: an admin can't offer several speech models or narrow the voices, and a user can't choose among them. One speech model still serves everyone, and the 50 voices are open to all. Design and spec are ready; it was held back so the baseline came first.

**Baseline.** First sound after the person stops, median of 12 turns, cloud model, CPU only: 3.91 s as first built, **2.11 s** tuned with `base.en` (worst 3.12 s). Real browser path, `base.en`: 93 of 100 spoken words accepted, 2 of 28 hard noises. Idle listening takes 2.4% of one core. A real cut-in kept "It started small." of a 188-character reply, and the next request carried that.

**Traps found by running it for real, none visible to unit tests.**
- Silero's memory dulls it to short words: a live "stop" fired 6 in 25 against 92% offline, where each clip got a fresh model. `listen.js` clears it after the silence that ends a turn.
- 0.4 for `no_speech` came from `small` and let 9 of 16 noises through on `base.en`. 0.25 suits all three models.
- The first echo check threw away a repeated question. Only a clip that began during a reply can be an echo.
- Most interruptions hit a reply saved `complete`, not `aborted`, so `heard` cuts either.
- `int8` Kokoro is 4 times slower on a CPU. `fp16` is faster but not the same audio, so it's off until the owner has listened.

**Owed.** The owner, on real hardware: speakers without headphones (whether Chrome's echo cancelling covers the app's own audio is unknown), a real room, and comparing Kokoro's `fp16` by ear. Then Sinhala and Tamil, whose `no_speech` scores are untested. Admin lists next. The CPU ruling below matters more now: Whisper, Kokoro and a local model share the machine on every turn. The header still overflows by 14 px below 375 px for an admin.

---

## 2026-11-02 evening — All 50 voices, popup dropdowns, Library on Projects, favicon: released as v2.5.1

**State.** Built and walked on `feat/voices-and-dropdowns`, cut from `development` at `06b4569`, then merged and **released as v2.5.1** on the owner's word. **v2.5.1 is not deployed:** live is the branch at `f8af89e`. Nothing is migrated, but it needs Node 22.13 or 24 and both halves rebuilt. The owner deployed v2.5.0 on the evening of 2026-11-02, so the v2.5.0 entry's "Nothing is deployed" is out of date, and then deployed this branch at `f8af89e` at 22:38. The `en-us` bug and the `af_river` label are fixed here.

**Trap:** a site that serves its own copy of the build isn't changed by `vite build` here.

**How Sinhala reads.** Kokoro takes phonemes, never text. espeak switches language by itself on a script it wasn't asked for, so any voice can read Sinhala or Tamil. Each switch left `(si)` or `(enus)` in the phonemes, in characters Kokoro accepts, so it spoke them. `server/tts_language.py` removes them and picks espeak's language from the voice's first letter. English audio is identical, sample for sample, on three test texts.

**npm update.** Everything is on latest. Three traps. `npm update` alone moves `pdfjs-dist` from 5.4.530 to 5.7.284, into CVE-2026-16633 (`>=5.6.83 <6.2.108`, a malicious PDF runs script), so PDF.js 6 is a fix, not a luxury; live was built on 5.4.530 and was never in that range. Tailwind 4.3 changed its default font stack to lead with Roboto and Noto, which reflowed the reader's toolbar on Linux, and no test sees that: `src/index.css` pins the old stack. react-hooks 7.1 flags 24 working spots (load on mount, a ref holding the latest value), so those three rules are warnings in `eslint.config.js`. `npm audit` still shows 6 moderate, all `minimatch` inside ESLint, a dev tool reading our own globs; the fix needs minimatch 11 and ESLint 10 is on 10.2. Checked by comparing the live bundle with the new one in a real browser: a real PDF painted the same 26,017 dark pixels, and 18 screens differ only in Lucide's redrawn `BookOpen`.

**The list the owner meant by "squeezed"** was **Admin → Models → Chat models offered**, found only after the popup shipped: all 424 rows measured 0 px tall on desktop. `SearchableList`'s scroll box was a height-limited flex column, and those rows carry `md:min-h-0`, so they shrank instead of scrolling; 44 px at phone width hid it from the phone walk, and the desktop walk measured Save, not rows. The box is a block now: 16 px rows, scrolling. That fix came after the 22:38 deploy, so live has the popup and the favicon but not this.

**Long dropdowns** are now `PopupSelect` in `src/components/SearchableList.jsx`, replacing the search box above a `<select size>`: that design was the "squeezed" bug, with rows about 15 px tall. The popup is a portal to the nearest dialog, else `document.body`. Lists of 12 or fewer stay native selects, and lists of controls keep their search box.

**Not verified.** How the Chinese and Japanese voices sound: Kokoro's own pipeline uses a different front end (misaki) for those two, and espeak reads kanji as the English words "Chinese letter". Whether Hindi voices are the right default for Sinhala is the owner's ear. A real phone keyboard over the popup.

---

## 2026-11-02 — v2.5.0: speech models, long lists and the message box inputs

**State.** `development`, `master` and the tag `v2.5.0` are pushed, and the GitHub release is out. **Nothing is deployed.** The live backend is still the image rebuilt at `445d2ae` on 2026-11-01 (see the entry below), with no speech models and no long-list work. Deploying needs a database backup and the `docling` role in the live Keycloak. Speech-model work is on `feat/speech-models`, merged by fast-forward.

The owner's request was: make three extra models available, from the admin panel as well as config, as a stopgap until audio can go straight to a model; add a VAD; make long lists scroll and search so Save is reachable; English stays primary. The spec is `docs/superpowers/specs/2026-11-02-speech-model-choice-design.md`. It was built inline with one final reviewer rather than a plan and task reviews, because the owner wanted it in this release and each part was walked as it was built. The reviewer found six Important issues the tests hadn't.

### What a person can do now

- **Choose a model (admin):** **Admin → Chat options → Voice input → Speech model**. It saves on selection, and the next recording uses it on every worker. **Use the server setting** hands back. Choose before turning voice on, or `small` downloads first.
- **Add one (admin):** **Add a model from Hugging Face** → `owner/name` → **Add model**, then choose it. It's checked and pinned at once.
- **Remove one (admin):** **Added here** → **Remove**, in use or not.
- **Find things in a long list:** past 12 entries a list gets a search box. Admin → Models rows scroll in their own box, and Save stays on screen.
- **Deployer:** `SPEECH_MODELS_FILE` (a host path, mounted by `startup.sh` through `compose.speech.yml`), or `SPEECH_MODEL`. Converting elsewhere is in DEPLOYMENT, "Converting somewhere else".

### Facts worth keeping

- **The pasted list had a wrong commit.** The `whisper-small-si-run15` revision pasted by the owner was run12's. The real one is `ab6154e9…`. run15 has no benchmark behind it, and the `voice-agent-79` session that did the research doesn't know where that entry came from.
- **Two pieces of research advice didn't survive measuring.** `beam_size=1` changed real Sinhala words and `condition_on_previous_text=False` dropped the end of a 269-word English recording, so both stay at Whisper's defaults. VAD threshold 0.5 doubled Tamil error; 0.2 invented text on noise; 0.4 is what's set.
- **Trap:** Auto needs the one-language rule. run12 called Sinhala Kannada at 0.92, and the Tamil model's config lists no languages, so faster-whisper crashes on detection.
- **Trap:** faster-whisper's own `decode_audio` fails on PyAV 19 (`metadata_errors`). The app never calls it (`server/speech/audio.py` decodes), but a one-off script will hit it.
- **embeddinggemma-2** is on the local Ollama as `embeddinggemma-2:740m`: 768 dimensions, the same as `nomic-embed-text`, so no schema change but a full re-embed. Its capabilities list vision and audio. Not tested.

### What the final review caught

A card language outside Whisper's list made a model "Added" and then missing, with no way to remove it. Removing needed the model chosen first, which starts its download, and a model that can't run couldn't be removed at all. One malformed YAML `languages` entry took voice down. A failed options read swapped the running model. `SPEECH_MODELS_FILE` couldn't be reached in a container. The documented hand conversion failed on every built-in fine-tune. Eleven smaller ones were fixed too. Left as they are: the picker saves on selection, so each arrow key in the closed select is a live switch; conversions take no lock between workers, and a dead worker leaves a `.converting-*` folder.

### Gates at the release

Backend `2756 passed, 16 skipped, 2 deselected`, eslint clean, frontend `1523 passed` in 128 files. Cloud evals are in `docs/TESTING.md`: document QA 9/9, citations 4/4, project QA 12, 10 and 10 of 13 against 10, 9 and 9 on v2.4.0, so no regression.

**Not walked:** the real plain image; `compose.speech.yml` on a running stack; more than one worker swapping; Sri Lankan Tamil; a fine-tune for a language Whisper doesn't list, past adding it.

### Bucket list

**Owner decisions.** Spec §2 CPU anti-goal (a local reply 1.5-2× slower during a transcription; recommended: accept and reword). Confirm the live rebuild at `445d2ae` with 024 applied was intended. Find the auto-pusher (not git hooks, cron, user timers or VS Code's post-commit; next look at Claude Code hooks and system timers). Deploy. Keep or delete the SDD workspaces. Whether a file too large for the model is refused or noted. Whether to warn before a model switch hides replies.

**Next build.** Phase 2b embedding provider and trials (embeddinggemma-2, nomic, Qwen). Figures with a chosen vision model, plus the DeepSeek-OCR preset. Audio straight to a model. A model per language or person. Browser auto-stop on silence. Sri Lankan Tamil. Multi-language handling for a server with English and Sinhala speakers.

**Bugs.** The header scrolls sideways at 375 px. The `touch.stamp` second connection. A model can pass real values to `READER_MODEL`. Dead `AdminPanel.jsx`. The unidentified vitest flake. Project eval `features` fails every run. Citation quality 87.9% against the 90% target. The speech picker's keyboard switching and conversion locking, above.

**Robustness.** Resumable streams. A tested backup restore. A lock around migrations. A pool-slot limit. Backup guidance.

**Providers.** `/models` fallback, per-provider params, a native Anthropic adapter; vLLM, LiteLLM and Unsloth still unrun; a GPU or NPU image.

**Features.** Chat search, export, edit and regenerate, saved roles, prices per model, Auto model routing, bulk upload, auto tags, MD and PDF side by side, MCP, agents, cloud stats, knowledge-base refresh, V2 compare and review-before-current, C2.2 digests.

**Owed checks.** Safari and a real phone. A person without chat access. A blocked microphone prompt. The 2-minute auto-stop. A real remote speech engine. Docling Describe and Accurate. Auto turned Ask, the yes path. V1 reader error, Retry index and the freeze fix. Two users on one browser. A share recipient. Real Kokoro read-aloud. `startup.cmd` on Windows. Indexed documents with a NULL `embedding_model`.

**Housekeeping.** The AppArmor pasta fix. `git config user.name` is the email. Disk space (97% full). Old merged branches. Stale memories.

---

## 2026-11-02 — Message box inputs built, walked and reviewed; merged in v2.5.0 (see above)

**State.** The plan `docs/superpowers/plans/2026-10-27-chat-composer-inputs.md` is finished on `feat/chat-composer-inputs`. That branch is stacked on `fix/docling-keep-pictures` (`bd2eaaa`), which is stacked on `docs/accuracy-audit` (`59c2c86`), which is on `development` (`0d9305b`), so merging the top branch carries all three. **Nothing is merged into `development` by us and no version is bumped.** The auto-pusher has published these branches anyway. The ledger with every ruling is `.superpowers/sdd/2026-10-27-chat-composer-inputs/progress.md` (git-ignored, kept for the owner to decide on).

**Live is not where the docs assume.** On 2026-11-01 at 22:43 +0530, while this run's agents were stopped by a usage limit, the live backend image was rebuilt from this working tree at `445d2ae` and restarted. **Migration 024 is applied on the live database** (the container's log says so). That image has no speech code and no `faster-whisper`, and `dist/` is still from 2026-10-26, so no screen reaches text attachments there. Nobody here ran it; the owner should confirm it was intended.

### What a person can do now

- **Attach a text file:** the paperclip (**Attach an image or a text file**), drag and drop, or paste. The chip shows the name, size and "N values masked". Clicking it shows exactly what will be sent.
- **Send real values:** in that view, **Send real values** → **Yes, send real values**. The confirmation names the model and says when it's a cloud one. Changing the model turns masking back on.
- **After that:** the file and the replies that read it go only to that model. On another model they're held back, and a note saved with the reply says so. To use the file elsewhere, attach it again.
- **Turn voice on (admin):** **Admin → Chat options → Voice input → On**; **Admin → Overview → Voice input** shows it getting ready, then OK. It's off by default, and nothing downloads until then.
- **Speak a message:** the mic beside the paperclip → **Stop** (or **Cancel**, Escape). The text lands in the box at the caret, unsent. **Settings → Chat → Speech language** (Auto first); **Admin → Defaults for users → Speech language**.
- **Keep a PDF's pictures:** Convert → Images → **Keep** → the **MD** view shows them.

### Gates at `6a5ed35`

Backend `2646 passed, 16 skipped, 2 deselected`, eslint clean, frontend `1480 passed` in 126 files on 28 of 29 full runs.

**One unexplained failure.** The first frontend run on this tree read `1 failed | 1479 passed` (started 08:53:34). Only the tail of its output was kept, so the test's name is unknown. It never came back in 28 more runs: one straight after, 6 idle, 3 with all 32 cores busy, 3 straight after a full pytest, and 15 in a row. No test reads `docs/`, and nothing else on the tree changed between them. Treat it as an unidentified timing flake, not a cleared one: if vitest fails again, save the whole output.

### What was walked

- **`task-8-walk-report.md`:** 33 of 35 steps passed on the bare-metal scratch stack. One FAIL was fixed (a dropped connection logged a traceback). The other is W3 below.
- **Logging proxy in front of Ollama, in a real browser:** real values on `gemma4:e4b`, then `gemma4:31b-cloud`, then back. At `6a5ed35` the cloud request carries no real value (`real: false`), and the note shows in the chat.
- **Container image built from this branch, under its own tag:** voice on from the environment reached ready in 33 s, including the download into `/app/.cache`. 5.7 s of speech in 1.7 s; 100.8 s in 21.5 s with narration alongside. Memory with Kokoro: 1.26 GB after load, 1.95 GB after use.
- **A real voice refusal:** the toast reads `Voice input isn't working right now. Ask your admin.`

**Not walked:** real Safari or a real phone; a person without chat access (the walk has one admin); a real blocked-microphone prompt; the 2-minute auto-stop; a real remote speech engine (fake transport only); Docling Describe and Accurate; Auto-turned-Ask's yes path in a browser; Sinhala and Tamil quality.

### What the reviews caught that tests didn't (worth keeping in mind)

- **Masking was rebuilt.** Three rounds of patching a multi-pass rewrite each broke something new, because passes read each other's output. Detectors now report ranges over the original text, and one render writes the placeholders. Two tested invariants replaced case-hunting: masking a masked file changes nothing, and the count is the truth.
- **The privacy promise crossed task boundaries.** R4 guarded the staged file; history re-sent it to any model (final review). Then the logging proxy showed the local model's *reply* carrying the value to the cloud, past 2,639 green tests. Only a real run with the real prompt in view caught it.
- **FastAPI wrote recordings to disk.** Multipart parsing spools over 1 MB before the route runs. The route parses in memory now; a spy on rollover pins it.
- **A mock hid a bug for days of work.** The voice hook read `detail` as a string and the server sends an object, so all seven refusals showed the fallback. The mock used a shape the server never sends.
- **`warm()` reaches one worker.** With `WORKERS>1`, each worker warms itself, and retries from `error` every 5 minutes.

### Rulings the owner may want to reverse

Every ruling with its cost is in the ledger. The ones that shape behaviour:

- "Go ahead" (HANDOVER step 4) read as permission for per-task commits. From Task 4 on, implementers staged and the controller committed.
- A short all-digit value stays unmasked in an env file (spec §3.2's integer rule): `PASSWORD=123456` is sent.
- A blocked microphone stays pressable, with its reason, where the spec says disabled.
- Switching models after Send real values hides that model's replies from the new model.
- A file too big for the model's window is sent, with a note, not refused.
- Lower bounds `av>=19.0` and `numpy>=2.5` are what the code was tested on.

### Waiting on the owner now

- **A ruling on spec §2's CPU anti-goal.** On this CPU-only machine a local model's reply took about 1.5-2× as long during a transcription, and narration about 1.6-2.4×. A cloud model wasn't slowed. The spec says it fails if chat is "noticeably slower for everyone else on a CPU-only box". `SPEECH_CPU_THREADS` now defaults to half the cores across all workers. The owner decides whether that's acceptable, or `cores // 4` is worth trying.
- Merge the stack; deploy with a database backup; the `docling` realm role in the live Keycloak. Migration 024 is already on live, and the 22:43 log applied only 024, so 023 was there before it.
- Find what auto-pushes. W3: the header scrolls sideways at 375 px (the composer itself fits).
- `/v1/synthesize` hardcodes `lang="en-us"` (`server/endpoints.py:79`, `:139`), so non-English Kokoro voices come out wrong through the app. Outside this plan.
- `server/auth/touch.py:22` takes a second pooled connection while auth holds the first: existing, outside this branch. A reviewer reproduced a `PoolTimeout` at pool size 2; not tried at the real 10.
- A model can pass text to `READER_MODEL` in a written request, so a model holding real values could forward them. Read from code, not run.
- `src/components/admin/AdminPanel.jsx` is dead code; `af_river` is labelled Male though Kokoro's `af_` means American female (unverified).
- The cached Sinhala and Tamil Whisper models are in Transformers format and need `ct2-transformers-converter` before faster-whisper can load them (DEPLOYMENT, "Choosing a model"). `large-v3-turbo` loads as it is. Their quality here is unmeasured, and it's the natural next test.

### Next, unchanged from the order below

Phase 2b (the embedding provider), then figures with a vision model and the DeepSeek-OCR preset.

---

## 2026-10-27 — Phase 3 merged; how we work, and the recommended order of work

**State.** `feat/admin-console-v2-phase3` was fast-forwarded into `development` (`85b85d6`) on the owner's "merge"; the gates on the merged tree were backend `2447 passed, 16 skipped, 2 deselected` (scratch 5434), frontend `1190 passed`, eslint clean. The local branch was deleted (its origin copy is identical). `d7f106d` adds the design and plan for the message box inputs. **`origin/development` is at `85b85d6`: the unidentified auto-pusher pushed `development` itself**, so phases 1, 2a and 3 are public; nobody here ran `git push`. **Not deployed:** live still runs an older build; deploying phase 3 needs a database backup first (migration 023; its Down SQL is in the file's header).

### How a piece of work goes

Moved to [Current operating rules](#current-operating-rules).

### Recommended order of work

1. **Fix: Docling's "Images: embed" keeps no pictures** (done on `fix/docling-keep-pictures`; read from the code and the installed Docling 2.142.1, not run). We set `generate_picture_images`, but `export_to_markdown`'s default `image_mode` is `PLACEHOLDER`, so every picture becomes `<!-- image -->` and the crops are dropped; the README promises embedded images. Check first: a document converted with embed shows no pictures in **MD** view. Small, user-visible, and the owner uses this option, so it goes first. ("Describe" works, but with Docling's built-in SmolVLM-256M, not a model we choose.)
2. **Message box inputs** (`docs/superpowers/plans/2026-10-27-chat-composer-inputs.md`, 9 tasks; built, see the 2026-11-02 entry): text files with secrets masked in the browser; voice input that transcribes into the box (faster-whisper on the server, or any OpenAI-compatible transcription server), off until an admin turns it on. Native audio models (gemma4 and others, many languages, any provider) plug in later through the same `Transcriber` interface (spec §6).
3. **Admin console v2 phase 2b: the embedding provider.** Indexing still calls Ollama at `OLLAMA_URL` whatever `INFERENCE_PROVIDERS` says, so a vLLM-only or Claude-only deployment can't index documents. It also unblocks the embedding-model trials (backlog item 4).
4. **Figures, designed after 2b:** keep each picture beside the converted document (shown in MD view, same access rules); describe it with a vision model the admin picks (gemma4 or a cloud one; Docling 2.142.1's `PictureDescriptionApiOptions` takes any OpenAI-compatible URL, with `enable_remote_services=True`); let a chat model that can see images look at the figure itself when a search lands on it. **DeepSeek-OCR** as a conversion preset for scans, tables and formulas: Docling ships it (`VLM_CONVERT_DEEPSEEK_OCR`, `deepseek-ocr:3b` through Ollama's `/v1`), and wiring it needs the four changes in the 2026-10-26 research note. No setting turns it on today. Its CPU cost is unmeasured.
5. **Later, by value:**
   - Robustness: replies that survive closing the tab (LibreChat's resumable streams); a backup **restore** actually tested; a lock around migrations (`WORKERS>1`); citation quality (87.9% against a 90% target).
   - Providers: when a provider's `/models` fails, fall back to its `INFERENCE_<NAME>_MODELS` list (otherwise the picker silently drops it; Anthropic's OpenAI-compatible layer may do this, unverified); per-provider parameters to drop or add; a native Anthropic adapter if Claude becomes a real option (prompt caching suits our stable prompt prefix; the compatibility layer has none, ignores `reasoning_effort` and strips audio).
   - From LibreChat and LLMRouter: chat search and export, edit and regenerate, saved assistant roles, prices per model (turns phase 3's token counts into money), an Auto model choosing by simple rules.
   - The owner's backlog: bulk upload into a project, auto tags, MD and PDF side by side, MCP, agents.

### Provider notes (for the DEPLOYMENT.md pass)

- **vLLM:** `KIND=openai`, URL ending `/v1`. It needs `--enable-auto-tool-choice --tool-call-parser <family>` (e.g. `hermes` for Qwen), or the app turns the model's tools off and it never searches the document. It needs a GPU, which this machine doesn't have. vLLM and LiteLLM are still unrun against this app.
- **Unsloth:** its GGUF quants run through the existing Ollama (`ollama pull hf.co/unsloth/<repo>:Q4_K_M`, then listed under `local:`); Unsloth Studio is an OpenAI-compatible server with `sk-unsloth-…` keys. Neither has been run here.
- **OpenAI:** set `INFERENCE_OPENAI_MODELS`, or the picker lists its embedding, TTS and image models too.
- **Claude:** `https://api.anthropic.com/v1` with `KIND=openai` works for chat, tools, images and token counts per Anthropic's docs; it is a testing layer by Anthropic's own description. The app sends no `temperature` (Claude 4.7+ rejects values below 1).
- **Audio in Ollama:** 0.40.8 lists `audio` for gemma4:e4b, but its API has no audio field (ollama/ollama#11798) and gemma4 audio regressed into made-up transcripts (#16584); hence transcription first.

### Still waiting on the owner

- Deploy (database backup first); the `docling` realm role in the live Keycloak.
- Find what auto-pushes (VS Code's sync is the suspect).
- W3: the header scrolls sideways at 375 px.
- A cloud eval before the next release.
- Keep or delete the SDD workspaces under `.superpowers/sdd/`.

---

## 2026-10-26 — Admin console v2, phase 3 (usage by model) built, walked and final-reviewed (merged 2026-10-27, see above)

**Branch:** `feat/admin-console-v2-phase3`, cut from `development` at `8e13803` (phase 2a merged). **Not merged into `development`, not deployed, no version bump; nobody here ran `git push`** (CHANGELOG entries sit under `[Unreleased]`). The owner's "Go ahead" on the subagent-driven plan was read as approval of its per-task commits on this feature branch (ledger opening ruling). **The branch is on origin up to `99a0bc0` anyway** (`git reflog show origin/feat/admin-console-v2-phase3`: one "update by push"), the same unidentified pusher as for phases 1 and 2a (see the entry below; VS Code's sync is the suspect). Everything after `99a0bc0`, including this docs commit, was local when this was written. Plan: `docs/superpowers/plans/2026-10-26-admin-console-v2-phase3.md`. Workspace ledger (rulings, every review finding and which were deferred): `.superpowers/sdd/2026-10-26-admin-console-v2-phase3/progress.md`, with each task's brief, report and review diff beside it, and the walk in `task-6-walk-report.md`. Spec: `docs/superpowers/specs/2026-10-25-admin-console-v2-design.md`.

**Commits** (`git log --oneline 8e13803..HEAD`, newest first; the docs commit that carries this entry follows them):

- `9e7fd7f` fix(admin): a person's models follow the Model filter (R5)
- `94a08f3` test(admin): Usage race tests flush and can fail
- `d561de3` feat(admin): Usage by model, person and day
- `a1aea8a` refactor(usage): admin_usage is the user_day grouping
- `f68fc68` feat(admin): usage grouped by model, person and day, tagged local or cloud
- `99a0bc0` feat(usage): chat and reader writes name their model and kind
- `78ba314` feat(usage): record usage per model and kind (migration 023)

**Gates on the final code tree (`9e7fd7f`, 2026-10-26):** backend `2447 passed, 16 skipped, 2 deselected` (was 2418 at the end of phase 2a), run with `TEST_DATABASE_URL` and `TEST_ADMIN_DATABASE_URL` pointing at the scratch Postgres on 5434; frontend `1190 passed` in 119 files (was 1170 in 118); `npx eslint .` clean. Every task was reviewed on its own diff and ended review-clean. **Whole-branch final review (`8e13803..89ed8a5`): done, verdict "with fixes".** Its findings were docs and a rollback script, no behaviour change; they were applied in one docs-only fix wave (below). The gates above are unchanged by it (the wave touches docs and a comment header in the migration; backend re-run after it, same counts).

**Final fix wave (commit `docs: final review fixes — usage docs, rollback Down for 023`, on top of `89ed8a5`):**
- `docs/DEPLOYMENT.md`: the reader-usage paragraph no longer says usage can't name the model; batches are booked to the reader model's own row (kind `reader`), and the `reader usage` log line still names it.
- `docs/ARCHITECTURE.md`: `is_local` feeds the Usage **Where** column (computed at read time by the admin usage route), not "usage later".
- `CHANGELOG.md` and `docs/USER_GUIDE.md`: an unplaceable reader model is a **Where** = Unknown case (the Model cell shows the bare name); By person shows the same token figures without Model and Where; **Requests** = model calls (each chat step, each reader batch; a tool-using reply makes several); the old Prompt/Eval columns and person-by-day rows are gone from the UI but `GET /v1/admin/inference/usage` with no `group` still returns them (`group=day&user_id=<id>` gives one person's days).
- **Rollback:** `server/sql/023_usage_by_model.sql` now carries runnable Down SQL in its header (one transaction: aggregate per `(user_id, day)`, restore the old key, drop the columns, `DELETE FROM schema_migrations WHERE version = 23`). Proved on a throwaway database on 5434 (merge sums right, old PK back, no model/kind/estimated_tokens, up re-applies); script and output in `.superpowers/sdd/2026-10-26-admin-console-v2-phase3/final-fix-report.md`. CHANGELOG Upgrade notes say plainly that the previous image against a migrated database without the Down makes every usage write fail (logged, fail-open), so budgets stop counting new usage, and the only sign is a log warning. Editing the header is safe: `server/db.py` tracks versions in `schema_migrations`, not checksums.

### What a person can do now (and where)

- **See usage by model** (Admin -> **Usage**, which now opens on **By model**): one row per model with **Where** (Local / Cloud / Unknown), **Chat** and **Reader** tokens, **Requests**, **Total** and **Estimated**.
- **See usage by person** (**By person**) and open one person's own per-model rows (the arrow on their row, label **Models for** their address).
- **See usage by day** (**By day**), days counted in the deployment's timezone.
- **Narrow By person and By day to one model** (the **Model** select: **All models**, a model, or **Unknown**). An opened person's rows follow it.
- **Change the range** (the **Usage days** select: last 1, 7, 14, 30 or 90 days). It applies to all three views and resets the **Model** select to **All models**.
- **Read the same figures by script:** `GET /v1/admin/inference/usage?days=&group=user_day|model|user|day&user_id=&model=`. No `group` returns the old per-person-per-day list (U5). `model=` empty means the Unknown rows. A bad `group` or `user_id` is a 422. `tag` appears on `group=model` rows only.
- Reading it, an admin should know: **reader tokens are booked to the reader model's own row** (the chat model's row can show **Reader** 0); **usage from before the upgrade shows as model Unknown and can't be split** (**Chat** and **Reader** read 0 while **Total** doesn't, so Chat + Reader can be less than Total); **Where follows the provider's current Local/Cloud mark**, so changing the mark re-tags history; **Estimated** is the share of tokens counted from text length because the provider sent no counts (Ollama always sends counts, so with Ollama it is normally a dash); a reader model the router can't place is recorded under its bare name (the **Model** cell) and its **Where** cell shows Unknown.

**Not possible yet:** per-person *budgets* per model, usage charts, export, or an alert when a model's spend jumps. The budget is still one number per person per day, summed over every model and kind.

**Upgrade note:** migration `023_usage_by_model.sql` runs on start and rewrites `inference_usage`'s primary key to `(user_id, day, model, kind)`. Old rows keep their tokens as model `''`, kind `''` and still count toward each person's budget that day (tested: migrating mid-day changes nobody's remaining budget). **There is no automatic Down**: the file header holds a manual, tested Down SQL (run it before starting the previous image on a migrated database, or its usage writes fail and budgets stop counting). Back up the database before deploying, as for 2a. The live site does not run this branch.

### Rulings (full text in the ledger and the plan; "cost" = what changing it later touches)

Made while building (R, ledger):
- **R1.** Task 1 left the orchestrator's writer call alone, so 16 orchestrator tests were red between Task 1 and Task 2. Cost: bisect noise on one commit (`78ba314`).
- **R2.** The "Usage recorded before this version has no model and shows as Unknown." note shows whenever the range's By model data contains a model-less row, in any view. Cost: harmless copy on a view whose rows show no Unknown.
- **R3.** The walk seeds usage with real turns on cloud or already-pulled small models, never local `llama3.2:3b`. Cost: the walk proved the UI on mostly writer-produced rows plus one seeded pre-upgrade row.
- **R4.** The walk ran before the docs, so the docs describe the journey as walked. Cost: none beyond order.
- **R5.** A person's expanded rows filter the cached per-person rows client-side to the **Model** select (still one fetch per person per range). Replaced an earlier "expansion ignores the filter". Cost: an admin who wants all of a person's models clears the select (one click).

Decisions in the plan (U):
- **U1.** Old rows get model `''` and kind `''`, both shown as Unknown (they mix chat and reader, so calling them chat would misreport).
- **U2.** The model is stored canonical (`provider:name`), so `gemma4:e4b` and `ollama:gemma4:e4b` are one row; an unplaceable reader keeps its name.
- **U3.** The tag is computed at read time from the provider's current mark, not stored. Cost: history re-tags; storing it would freeze the old mark.
- **U4.** Estimated = estimated tokens / tokens, shown as a whole percent, a dash for none, `<1%` for a small share.
- **U5.** No `group` means the old shape.

### What was walked, and what was NOT verified

- **Walked in the running app (plan Task 6, at `94a08f3`, `task-6-walk-report.md`):** backend on 8100 against a scratch database (migrated 001-023 by the app), Vite, auth off, Playwright at 1280 and 375 px. **Admin** button -> **Usage** tab -> **By model** (both models with right tags, the cloud one carrying the Reader figure), **By person** with the **Models for admin@localhost** disclosure (matched By model), the **Model** select on By person and By day, the **Usage days** select, and 375 px (no Usage table scrolls sideways; every control at least 44 px). Seeded: one pre-upgrade row; everything else was written by real turns.
- **Walk defect W1** (a person's expansion ignored the **Model** select) was fixed afterwards in `9e7fd7f` (R5).
- **Re-walked after the final fix wave (at `ec06db0`, `task-6-rewalk-report.md`), all six steps passed:** two people (a second user and 9 usage rows seeded by SQL, labelled seeded). **By person** sorted by Total, each person equal to their seeded sums; both **Models for <email>** disclosures open under **All models**, each adding up to its person row (one `user_id=` request per person); picking a model in the **Model** select left only that model's row in each open expansion, equal to the row above, with no new `user_id=` request; **Unknown** left only the person with a pre-upgrade row; **Usage days** closed the expansions, reset the filter, and a reopen fetched once per person. A production build (`vite build` + `vite preview`) sent `group=model` **once** on first open, so the doubled request seen in dev is React StrictMode only.
- **Not verified:**
  - **The Estimated percentage.** Seen only in unit tests: Ollama always sends counts, so both walks saw only dashes.
  - An expanded person who drops out under a filter and comes back; a removed provider and a changed Local/Cloud mark in the browser (backend-tested); a non-admin refused; dark mode.
  - No cloud eval was run for this phase. It touches the reader's model string (now the canonical `provider:name` key the router resolves) but no prompt; the spec's pre-release eval is still owed for the release.
- **Walk observations, not fixed:** the page is 390 px wide at 375 px on every admin view, from the app header's button group (pre-existing, phase 2a W3, not Usage); model names wrap mid-word at 375 px (`break-all`); table text is 10 px; the Estimated note shows whenever rows exist, even when every cell is a dash.
- **Deferred minor review findings** (none blocks; ledger has the rest): `KINDS` is defined mid-module in `inference_budget.py`; no router test pins the day window to `today(conn)` (it would pass with `CURRENT_DATE`); equal-token tie-breaks, `user_day` with `user_id`/`model`, and the days clamp with `group` are untested; the `group` vocabulary lives in three places; in By person and By day a failed load shows two toasts and "No usage recorded yet."; the disclosure has no `aria-controls` and the nested table no label; if the By model fetch fails the **Model** select collapses to **All models** unexplained; the **Model** select persists across the view buttons; an expansion filtered to nothing says "No usage recorded yet."; one orchestrator test doesn't assert `estimated_tokens` on the `_finalize` path.

### Open items

1. **Merge** (the final review, its fix wave, the scoped re-review and the W1 re-walk are all done): `feat/admin-console-v2-phase3` into `development`: merge and push both need the owner's go-ahead. `development` itself is still unpushed with phases 1 and 2a on it.
2. **Docs that keep the old wording on purpose:** the older `docs/superpowers/handoff/2026-10-18-project-chat/HANDOFF.md` and the design spec's problem statement keep "no model column" as history, on purpose.
3. **Deploy:** needs a database backup first (migration 023; the Down SQL in its header is the rollback). As of the phase 2a entry, live ran a build from before that phase's final fixes; check what it runs now.
4. **Phase 2b** (embedding engine and model) is next in the design; the header scroll at 375 px (W3) is still open.

---

## 2026-10-26 — Admin console v2, phase 2a built, walked and final-reviewed; merged into development

**Branch:** `feat/admin-console-v2-phase2a`, cut from `development` at `2fadfa2`. **Fast-forward merged into `development` on 2026-10-26; `development` is not pushed; no version bump** (CHANGELOG entries sit under `[Unreleased]`). **The feature branch reached origin without anyone running `git push` here** (`git reflog show origin/feat/admin-console-v2-phase2a`: seven "update by push" entries from 10:13 to 16:22, each a few minutes after a commit), as happened to phase 1's branch; the branch config carries `vscode-merge-base`, so VS Code's sync is the suspect. **Deployed anyway:** the live site has run this branch since 2026-10-26 11:39, from an image built at `0f9aec7` (before the final review); the final-review fixes are not deployed yet. Plan: `docs/superpowers/plans/2026-10-26-admin-console-v2-phase2a.md`. Workspace ledger (rulings, every review finding and which ones were deferred): `.superpowers/sdd/2026-10-26-admin-console-v2-phase2a/progress.md`, with each task's brief, report and review diff beside it. Spec: `docs/superpowers/specs/2026-10-25-admin-console-v2-design.md`.

**Commits** (`git log --oneline 2fadfa2..HEAD`, newest first; the docs commit that carries this entry follows them):

- `87a74bb` docs: the handover says live runs this branch, and records P11-P13 (renumbered P15-P17 below)
- `aec2add` fix(settings): show the whole Auto label, and the admin's size on a locked row
- `3f3ded4` fix(admin): the console's Reader must be a model the deployment allows
- `772d0b5` fix(models): the Cloud mark is cost-only; a self-hosted Ollama is always sized
- `fd7a659`, `cc325e1`, `571dc5b`, `fbc23f0`, `0f9aec7` docs: phase 2a docs and their review rounds
- `88484f4` feat(admin): search and filter People on the server
- `658423e` feat(settings): show the context size the server will use for a local model
- `0c0bdfc` fix(admin): a hidden invalid size no longer blocks Save in Models
- `bbe601a` feat(admin): the Models section
- `5d6dcfc` fix(admin): the reader line never fails because the model list does
- `fcfc134` feat(admin): Overview's reader and context lines follow the Models settings
- `dbde911` feat(admin): GET /v1/admin/models, the catalog the Models section chooses from
- `f87b38a` feat(models): the console narrows the chat models; the model list reports each local model's context size
- `7d667c8` fix(reader): a reader on a non-sized chat model sends no context size
- `facbe87` fix(reader): fall back to the chat model, choose it in the console, size it to its model
- `cc8a906` fix(chat): one context size per local Ollama model, and trim history to it
- `6aa3c9e` test(models): an empty host after the trailing-dot strip is cloud
- `c964d80` fix(models): size every self-hosted Ollama model, not only local-looking hosts
- `b1f74af` fix(models): count .local/.lan/.internal/.home.arpa hosts and 100.64/10 as local
- `80a86cb` feat(admin): the models settings section and its resolution rules
- `03acb1d` docs: admin console v2 phase 2a plan (Models, People search)
- `42bdcd6` fix(admin): say which Keycloak role to create when a capability's realm role is missing

**Gates on the final tree (2026-10-26, after the final-review fixes and the `summarize_model` removal):** backend `2418 passed, 16 skipped, 2 deselected` (was 2281 at the end of phase 1), run with `TEST_DATABASE_URL` and `TEST_ADMIN_DATABASE_URL` pointing at the scratch Postgres on 5434; frontend `1170 passed` in 118 files (was 1121 in 117); `npx eslint .` clean. Every task was reviewed on its own diff; the whole-branch final review (opus, `final-review.md` in the workspace) found no Critical and two Important issues, both fixed and re-reviewed (`final-fix-rereview.md`).

### What a person can do now (and where)

- **Choose the reader** (Admin → Models → **Reader**): the chat model of each conversation (the default) or any listed model. With none of `READER_MODEL`, `SUMMARIZE_MODEL`, `WEB_SEARCH_SUMMARY_MODEL` set, the reader is the chat model, no longer `llama3.2:3b`.
- **Set the context size of self-hosted Ollama models** (Models → **Context size for local Ollama models**, and **Per-model sizes**). Every request to such a model names a size (the per-model size, else the deployment's, else the person's own value, else 16,384; at most `INFERENCE_NUM_CTX_MAX`), history is trimmed to it, and a reader that is the chat model uses it too, so Ollama stops reloading the model between chat and reader calls. Env fallback: `INFERENCE_LOCAL_NUM_CTX`.
- **Declare a context window** for a model whose provider reports none (Models → **Declared context windows**, or `INFERENCE_<NAME>_CONTEXT_WINDOW` for a provider). Without one, history for that model is not trimmed and the Overview says "Unknown".
- **Mark a provider local or cloud** (Models → **Providers**: Auto / Local / Cloud). Cost flag only (the Overview's quota hint, later usage); it never changes sizing, so a self-hosted Ollama marked Cloud is still sized (final-fix ruling P15).
- **Narrow the chat models offered** (Models → **Chat models offered**). Intersected with the environment's allow-lists, never unioned. The turn route refuses a model outside it (422 `model_not_allowed`), and the picker lists only the ticked models.
- **Search People** (Admin → People: **Search people**, **Status**, **Capability**, 50 at a time with **Show more**, "Showing N of M").
- **Settings → Chat → Context window** shows "Set by your admin: N tokens." (locked) for a self-hosted Ollama model whose size the admin fixed, otherwise **Auto** names the size the server will use.
- Overview's **Reader** line is **OK** by default (it was a warning for the fallback); its **Context windows** line reports the size a request sends. Deployment's read-only list no longer has "Reading model".

**`SUMMARIZE_MODEL` and `WEB_SEARCH_SUMMARY_MODEL` are only older names for the Reader** (the reader's env chain is `READER_MODEL`, then those two). There is no separate summary model: the unused `InferenceConfig.summarize_model` field was removed; `GET /v1/admin/inference/config` still reports the reader under the old `summarize_model` key.

**Still not possible without `.env` and a restart:** adding or changing a provider; changing the embedding model (phase 2b). **Not possible at all yet:** usage by model or by person and model (phase 3, written afterwards, adds it: the usage table had no model column, so usage from before that migration can't be split). **No migration** (`models` is one more `app_settings` row).

**Upgrade notes** (also in CHANGELOG and DEPLOYMENT): the reader moves to the chat model (cloud chat model: reader calls count against its quota; pick a local reader in Models); local Ollama models get 16,384 tokens instead of Ollama's 4,096, which reserves more memory when the model loads (size it down in Models or with `INFERENCE_LOCAL_NUM_CTX`), and a model already loaded at another size reloads once; a person's own context size stops applying to those models once the admin sets one.

### Rulings (full text in the ledger and the plan; "cost" = what changing it later touches)

Made while writing the plan (R, `docs/superpowers/plans/2026-10-26-admin-console-v2-phase2a.md`):
- **R1.** The deployment's size is `INFERENCE_LOCAL_NUM_CTX`. Cost if wrong: renaming one env var.
- **R2.** Size order: per-model, deployment (console then env), the person's value, 16,384; clamped to `INFERENCE_NUM_CTX_MAX`. Cost: the owner wanting 16,384 to beat personal values moves step 3 below step 4.
- **R3.** A non-sized model (Ollama cloud, `openai`-kind) keeps the person's value and the reader sends none. Cost: none known.
- **R4.** Locality guess, first match wins: `-cloud`/`:cloud` name, the admin's override, the host, else cloud. Cost: a dotted LAN name reads cloud until overridden (P3 widened the host rule).
- **R5.** The default reader (the chat model) is OK, not a warning. Cost: one state word.
- **R6.** A chat-model selection whose models all vanished offers nothing and the Overview warns. Cost: none known.

Made during the build (P, ledger):
- **P1.** A provider's `detected` flag applies the host rule alone (no model name, no override). Cost: one label.
- **P2.** The turn route reads the `models` row on its own short pool connection, fail-open, not a new `Depends(get_conn)` on the streaming route. Cost: a second read pattern.
- **P3.** `.local`, `.lan`, `.internal`, `.home.arpa` hosts and 100.64.0.0/10 count as local; one trailing dot is ignored. Cost: a wrong Auto label on an exotic public host with such a suffix (the admin overrides).
- **P4.** Sizing applies to every self-hosted Ollama model whatever its host; locality is the cost flag only. `sizes_context` is the predicate. Cost: one predicate swap.
- **P5.** A reader batch never grows past `READER_INPUT_CHARS`; it shrinks to fit the window. Cost: one word if the owner wants window-filling batches.
- **P6.** A batch holds at most 16 passages (`MAX_BATCH_PASSAGES`). Cost: a few extra reader calls on many tiny passages.
- **P7.** A reader on a non-sized chat model sends no size, even if the person set one. Cost: one line.
- **P8.** The model list's `context_size` key stays snake_case beside camelCase `limits`. Cost: one inconsistent payload, one route and one parser to rename.
- **P9.** Deployment's read-only list drops "Reading model" (it reads only the environment and would contradict a console choice). Cost: one row.
- **P10.** The Overview's unset-size copy prints the window actually used ("8,192 tokens unless …" when the ceiling is 8,192). Cost: one string.
- **P11 (Task 7).** A valid per-model size whose provider is flipped to Cloud stays in the map. Moot since P15: flipping to Cloud no longer hides the box.
- **P12 (Task 10).** Docs review minors fixed in the docs round.

Made in the final fix:
- **P15.** `sizes_context` ignores the admin's Local/Cloud mark; Cloud is cost-only. Sized = `ollama`-kind, model not `-cloud`/`:cloud`, host not ollama.com. Cost if wrong: a hosted, non-ollama.com Ollama endpoint marked Cloud is sent a `num_ctx` (it loads at our size instead of its own default).
- **P16.** Saving a Reader that is not "chat" and not allowed by the deployer's allow-lists (`is_allowed`, as the chat path) is refused with 422 ("That model isn't in this deployment's model list."); the Overview's Reader line is an error when the reader, from any source, names such a model. Chat turns are unchanged. Cost: one check.
- **P17.** A Context window row locked by an admin size shows that size; the person's stored value is kept and applies again when the admin clears it. Cost: one display line.
- **P18.** The app header's sideways scroll at 375 px (walk bug W3) is parked: the header is unchanged on this branch, so the bug predates it. Cost: a later small CSS fix.

### What was walked, and what was NOT verified

- **Walked in the running app (plan Task 11, before the final fix; `task-11-walk-report.md`):** backend on 8100, scratch DB, Vite, auth off, the owner's Ollama. A document chat on `gemma4:e4b` loaded it once at 16,384 tokens (`/api/ps` and Ollama's journal: one runner, three `/api/chat` calls at `n_ctx_slot=16384`) and the reader call ran in the same runner, so **no reload between chat and reader**; an overflowing chat logged "history trimmed … (window 16384)". Models: set, save, reload, **Use the server setting** for Reader, Context size (validation too), Per-model sizes, Providers, Chat models offered; narrowing to one model left one in the picker and a turn on another got 422 `model_not_allowed`. Settings lock strings. People search by first and last name and Pending, **Show more** to 61 of 61. 0 of 542 Models/People controls under 44 px at 375 px.
- **Walk bugs:** W1 (clipped Auto label) and W2 (locked row showed the stored personal value) fixed in `aec2add`; W3 (header sideways scroll at 375 px) parked, P18.
- **Not walked:** the final-review fixes themselves (Cloud-marked sizing, Reader refusal, the two Settings fixes are unit-tested only); dark mode; a non-admin refused the admin routes in the browser; the Overview's env-sourced strings; Declared context windows (both walk models report their own window, so the row had no box).
- **No cloud eval was run.** Spec §5 requires one before a release, on `ollama:gemma4:31b-cloud` or OpenRouter (never local `llama3.2:3b`); it needs the owner's go-ahead. The one final local `gemma4:e4b` run is still owed too.
- **The 16,384 default's memory cost on the owner's machine** was not measured.
- **Deferred minor review findings** (none blocks; ledger has the rest): `test_inference_router.py` defines the `client` fixture twice and the later one wins, so every test in it runs as the seed admin; a SQL error reading the `models` row on `GET /v1/inference/models` aborts that request's transaction, so the budget is omitted too, and `GET /v1/admin/inference/config` returns 500 if the row is unreadable; the turn route holds one extra pool connection per turn; the client ignores `num_ctx_max` when validating a size (the server refuses; a toast); People: a reload racing **Show more** can drop the appended page, a failed load reads "Showing 0 of 0", a search containing a NUL character is likely a 500 not a 422, past 200 loaded rows a reload after an edit collapses to the first 200; the Overview logs a warning with a traceback per load while a provider hangs.

### Open items

1. **Push `development`**: needs the owner's go-ahead. It carries phase 1 and phase 2a; v2.4.0 is not deployed. Find what auto-pushes feature branches before the next one.
2. **Deploy the final-review fixes.** Live runs `0f9aec7` (since 11:39), which has the I1 bug (a self-hosted Ollama marked Cloud gets no size) and accepts any Reader through the API. Rebuilding from this branch's head fixes both.
3. **Live config worth setting now:** one deployment context size under Models (two people with different personal sizes otherwise reload the same model between their turns); a small local Reader if people chat on a cloud model (reader calls count against its quota) or on a large local one (every batch runs through it, slow on CPU), with `OLLAMA_MAX_LOADED_MODELS` ≥ 3 so the chat, reader and embedding models don't evict each other.
4. **Phase 3 (usage by model) is planned:** `docs/superpowers/plans/2026-10-26-admin-console-v2-phase3.md`, branch `feat/admin-console-v2-phase3` from `development`; awaiting the owner's review of the plan. **Phase 2b** (embedding engine and model) follows.
5. **The live Keycloak still lacks the `docling` realm role** (needed only for `DOCLING_CONVERT_BY=role`); People now says how to create it. W3, the header scroll at 375 px, is open.

---

## 2026-10-26 — Admin console v2, phase 1 built and walked

**Branch:** `feat/admin-console-v2`, cut from `development` at `9459201`. **Fast-forward merged into `development` on 2026-10-26** (`git log --oneline 9459201..development` lists the plan's commit first, then the tasks, the final-review fixes and this entry). **`development` is not pushed** (origin/development is still `955231d`). **Nothing deployed.** **The feature branch was pushed:** not by us. Something pushed this branch to origin four times with nobody running `git push` here: `328f68f` at 23:34:59 on 2026-10-25, then `7637c9a` (00:02:31), `469d2d8` (00:07:14) and `292a0ce` (00:07:47) on 2026-10-26 (from `git reflog show origin/feat/admin-console-v2`, all "update by push"). The cause is unknown (no git hook or Claude hook pushes this repo; VS Code's publish/sync is the suspect). Everything after `292a0ce`, including this docs commit, is local only. The owner never granted a push.

**Gates at `9a3f569` (the last code commit, 2026-10-26):** backend `2281 passed, 16 skipped, 2 deselected` (was 2139 passed at `9127981`), frontend `1121 passed` in 117 files (was 1022), `npx eslint src` clean.

### What a person can do now (and where)

Admins open the console with the **shield button in the header** (the profile menu has no Admin entry; the plan text said it had). It opens on **Overview**, with sections Overview, People, Projects, Documents, Chat, Defaults for users, Usage, Deployment (a picker on a phone).

- **See whether the deployment works.** Overview runs six checks (providers, reader, context windows, embeddings, Docling, web search), each OK / Warning / Problem / Off, in at most 5 seconds each, concurrently. **Check again** reruns them.
- **Set the deployment's timezone** (Deployment section). It decides the daily token budget's day (reset at the next local midnight, also on a daylight-saving night), the usage days, the "Today is" line without a browser zone, and People's dates. Console value, then `TZ`, then UTC. `tzdata` is now in `requirements.txt` (Windows).
- **Limit Docling conversion** (Documents section): who may convert, presets, OCR, picture descriptions, a page limit. The convert dialog greys out what is off ("Turned off by your admin"), and the server refuses a request that breaks a rule (403 `convert_not_allowed`).
- **Every setting in those sections has one look**: a source line (Set here. / From the server setting `VAR`. / The default.), **Use the server setting**, one Save, an unsaved-changes prompt. Each saved change writes an audit line.
- **No migration.** Settings are `app_settings` rows `deployment` and `documents`.

**What a user still can't do until a later phase:** choose the reader model or context sizes in the console (phase 2a), change the embedding model in the console (2b), see usage by model (3). The reader/context problems found on 2026-10-25 (a local model silently cut to 4k; the reader reloading the model) are still unfixed: they are 2a.

### Rulings that changed the plan (full text in `.superpowers/sdd/2026-10-25-admin-console-v2-phase1/progress.md`)

- **"Who may convert" is `readers` or `role`**, not "admins". `role` means people with the new **`docling` capability, a Keycloak realm role** (admins can always convert); the default `readers` keeps today's behaviour. `DOCLING_CONVERT_BY=readers|role`. The owner hadn't answered the question when Task 4 came up, so this was built on the recommendation: if wrong, revert the vocabulary entry, the realm-export role and the People checkbox and swap "role" back to "admins" (one task's worth).
- **The `documents` token scope carries `docling`** (conversion is document work), so a role holder's documents-scoped token converts. Other scopes don't.
- **OCR off refuses Accurate too**, because `docling_convert` runs OCR for Accurate whatever the flag.
- **An existing Keycloak realm must have the `docling` realm role created by hand.** The realm export only seeds a fresh database. Until then ticking docling under People fails at the Keycloak write (a 502, capability unchanged) while the Keycloak admin client is configured. A role granted in Keycloak applies at the person's next login; one ticked in People applies at once. Only needed for `role` mode.
- **The Overview reads the database first, then runs the network checks** (a check cancelled mid-query would break the connection).
- **Env fallbacks:** `DOCLING_CONVERT_BY=readers`, `DOCLING_PRESETS=fast,standard,accurate`, `DOCLING_ALLOW_OCR=true`, `DOCLING_ALLOW_PICTURE_DESCRIPTION=true`, `DOCLING_MAX_PAGES=0` (0 = no limit). The env value is the outer bound; the console can only narrow it.
- **The walk backend ran on port 8100**, never 8000, which belongs to the live app.
- **44 px targets** were brought to the moved sections (People, Projects, Chat, Defaults, Usage) with sizing classes only, after the walk measured 13-34 px there (`1100e71`).
- Task 6's profile test asserts `>= n + 900`, not the plan's `n + 1000` (the plan's arithmetic was wrong; the delta is 999 tokens).

### What was walked, and what wasn't

Walked in the running app (headless Chromium, scratch database on 5434, `AUTH_ENABLED=false`, report at `.superpowers/sdd/2026-10-25-admin-console-v2-phase1/task-13a-walk-report.md`): Overview and each state; `/api/ps` really carries an integer `context_length` and a `name` (nomic-embed-text: 2048); Check again; the timezone, the unsaved prompt (Keep editing, Escape, phone variant), Save, reload, People's dates in Colombo, Use the server setting; Documents with OCR off and a limit of 2; the Convert dialog's greyed options and page gate, then a real 2-page conversion; the server's 403s by `curl` (6 pages, Accurate with OCR off, forced OCR); phone picker; keyboard (Arrow, Home, End, wrap); a canary `SESSION_SECRET` found nowhere in the page or the API payload.

**Not walked:**
- **A non-admin refused by "Only people with the Docling role."** It needs a second signed-in user, which `AUTH_ENABLED=false` can't give. Covered by `test_convert_limits.py` only. Walk it with the throwaway Keycloak on `:18081`, never the compose one.
- **The Context windows row of a *loaded* local chat model.** The `/api/ps` shape is confirmed live; the row itself is tested with fakes. Load a local model with one message, then Check again: it should read "Loaded now (Ollama)."
- **The 44 px fix** (`1100e71`) is class-tested (`phoneTargets.test.jsx`) but not re-measured in a browser; the walk predates it.
- Dark mode; the Keycloak write when a `docling` role doesn't exist yet.

### Open items

1. ~~Merge into `development`~~ (done 2026-10-26, fast-forward). Still open: push `development`, and find out what pushed the feature branch.
2. **Deploy** is a separate decision (v2.4.0 itself is also not deployed; see the 2026-10-25 entry). This work needs no migration. For `role` mode, create the `docling` realm role first. **Upgrade note: if the backend's environment sets `TZ` (this host's `.env` does), the daily token budget and the usage days follow it from the deploy, with no console action: budgets reset at local midnight instead of UTC midnight, the switch day gives an early or late reset, and usage days shift. To keep UTC days, choose UTC under Deployment.**
3. **Deferred review findings** (minor, none blocks; the ledger has the rest):
   - `GET /v1/admin/inference/config` (`admin.py`, from before this work) calls `urlsplit(...).hostname` unguarded: a malformed provider URL is a 500.
   - (Fixed after the final review: the embeddings check now makes its own request, so it no longer waits on the indexing semaphore, and a 404 reads "answered HTTP 404".)
   - A scheme-less URL (`OLLAMA_URL=localhost:11434`) shows an empty host in the Overview and Deployment lists.
   - A page limit with a PDF pdfium can't open skips the limit; a range starting past the end counts negative pages.
   - A day boundary in a zone whose local midnight doesn't exist (a DST gap at 00:00, e.g. America/Havana) is about an hour off.
   - Console a11y: `Check again` loses focus while it runs and there is no live region; small amber/green text is about 3:1 contrast; "Use the server setting" unmounts and drops focus; two `<h1>`s while the console is open (pre-existing).
   - An invalid page-limit text alone doesn't count as unsaved; edits made during a save need a second Save with no prompt.
   - Some scoped tokens (`read_aloud`, `chat`) drop `docling` by design; only `documents` carries it.
4. **Phase 2a** (reader falls back to the chat model, one context size per local model) is next in the spec; the §7 decisions are approved.
5. The old plan workspace `.superpowers/sdd/2026-10-25-admin-console-v2-phase1/` can be kept or deleted; the `nr-c21-testpg` scratch container is still running.

### Research note: Docling can already drive DeepSeek-OCR (read from the installed code, not run)

The installed Docling 2.142.1 ships a VLM-convert preset `deepseek_ocr` (`docling/datamodel/stage_model_specs.py` `VLM_CONVERT_DEEPSEEK_OCR`): the VLM pipeline renders each page at scale 2.0 and sends it to Ollama's OpenAI-compatible `/v1/chat/completions` with model `deepseek-ocr:3b` (pulled locally, 6.7 GB), prompt `<|grounding|>Convert the document to markdown.`, `max_tokens` 4096, and parses the reply with `ResponseFormat.DEEPSEEKOCR_MARKDOWN`. Docling 2.142 also has a legacy `ApiVlmOptions` form, `vlm_model_specs.DEEPSEEKOCR_OLLAMA` (timeout 90 s, concurrency 4).

Our code does not use it. `docling_convert._build_converter` gives **Accurate** a bare `VlmPipelineOptions()`, whose default is the `granite_docling` preset run in-process (transformers, on this CPU-only machine). Wiring DeepSeek in as a preset needs four things:

- **`enable_remote_services=True`**: Docling refuses any API VLM without it, even on localhost.
- **The Ollama URL from our own config.** The preset defaults to `localhost:11434`, which inside the backend container is the container itself.
- **A per-page timeout sized for CPU.** No timing has been measured.
- **A place in the console's allow-list.** It reads page images, so the "OCR off" rule should refuse it too.

It also loads a 6.7 GB model into the same Ollama as chat and embeddings, which is the reload problem phase 2a deals with. Backlog item 3 (DeepSeek-OCR vs Docling) starts here.

### Where to look

- `CHANGELOG.md` `## [Unreleased]` (written for users), `docs/USER_GUIDE.md` § Admin console, `docs/ARCHITECTURE.md` (the five new services `console_settings`, `deployment_settings`, `deployment_info`, `docling_limits`, `console_overview`; routes `GET`/`PUT /v1/admin/settings/{section}`, `GET /v1/admin/overview`, `GET /v1/settings/docling`), `docs/IDENTITY_AND_ROLES.md` § The `docling` capability, `docs/TESTING.md` § Admin console v2, phase 1.
- Spec: `docs/superpowers/specs/2026-10-25-admin-console-v2-design.md` (phase 1 is §6 item 1). Plan: `docs/superpowers/plans/2026-10-25-admin-console-v2-phase1.md`.
- The environment and safety rules in the 2026-10-25 entry below still apply unchanged (scratch DB on 5434, never 5433, never the compose Keycloak, never `pkill -f run.py`).

---

## 2026-10-25 — v2.4.0 released; six post-release fixes; eval "drift" diagnosed; admin console v2 designed

**Branch:** `fix/folder-index-docling-progress-doc-refs`, cut from `development` at `955231d`. **Commits on it:** `6ef6ef5`, `9127981`, and the commit that added this entry and the spec. **Not merged into `development`, not pushed.** **Tests at `9127981`:** backend 2139 passed and 16 skipped, frontend 1022 passed, eslint clean. **Releases:** v2.4.0 is on `master` (`ff71f75`), tagged, pushed, and is the GitHub release marked Latest; v2.3.0 also has a GitHub release now. **The live site is NOT redeployed** (see "Deploying 2.4.0" below).

### Starting a fresh session

The first message used then:

> Read `HANDOVER.md` (the 2026-10-25 entry) and `docs/superpowers/specs/2026-10-25-admin-console-v2-design.md`. I approve the spec's §7 decisions [or: change X]. Write the implementation plan for **phase 1** of that spec with superpowers:writing-plans, on a new branch from `development` after merging the fix branch.

Before that session builds anything, the owner decides the first two items under "Waiting on the owner".

### What this session changed (all on the fix branch)

**Commit `6ef6ef5`:**

1. **Index works for a file opened with Open folder.** The reader keeps a workspace file's bytes (`docBytes` in `src/hooks/usePdfEngine.js`). `src/utils/docHash.js` `readOpenDocBytes` / `openDocHash` hash and upload those bytes, never a same-named library book's. Walked in the running app: folder → README.md → **Index** → "Indexed 3 chunks", stored under the file's own hash.
2. **Docling shows progress.** The convert job passes Docling 2.142's `progress_callback` (`services/docling_convert.py` `progress_from_event`). `_ConversionProgress` (`routers/docs.py`) stores the latest report in `documents.conversion_progress` (**migration 022**). It writes only the latest value and has at most one write in flight, posted from Docling's thread back to the event loop. The progress lives in the database, not memory, because of `WORKERS>1`. The button reads Queued → Preparing → Converting n/N → Assembling → Enriching n/N. A conversion Docling fails on offers Retry convert. Walked with a 6-page PDF.
3. **A project chat finds "17-README.md".** `server/chat/tools/scope.py` `resolve_document` takes a document's number and name together (`17-README.md`, `17. "README.md"`) or its quoted name, but only when both name the same document. Error lists now use the map's form: `1. "Alpha.md"`.

**Commit `9127981`:**

4. **`search_documents` names a document that isn't searchable yet** the way the other tools do: `Document 16 ("…") isn't searchable yet.` (`scope.documents_named_in_project`).
5. **Convert shows Queued until Docling starts.** Uploading a new PDF runs its own indexing first, which holds the document's lock. That indexing is redundant once the PDF is converted, but it is cheap and makes the document searchable sooner, so it stays.
6. **Tool specs fit the chat they're in** (`tools.tool_spec`). A project chat gets project wording for `search_documents` and `read_document_pages`; a one-document chat no longer gets the `documents`/`document` fields its code ignored. This is the "I2" change that was reverted before release on noise. It was re-measured side by side with a control, 3 repeats on `gemma4:31b-cloud`: project eval 33/42 against 32/42, document eval 27/27 both. Kept.

### The eval "drift", diagnosed

- **Not our code.** The shipped code `26ace78` scored 38/42 on 2026-10-20 and 34/42 today, the same as HEAD.
- **Not context length for the cloud model.** A 19k-token prompt to `gemma4:31b-cloud` with no `num_ctx` kept a word from its first line; Ollama's docs say cloud models get their maximum context.
- **About 2 passes per run are the eval's own scorer.** The model now writes "The documents **do not list** …", and `_REFUSAL` (`server/evals/doc_qa.py:103`) has no "list". Rescored, today's runs come to 35–36/42.
- **The rest:** sampling noise (the eval sets no temperature; four runs on unchanged code spanned 32–34). Ollama was also upgraded locally on 2026-10-22 (0.40.8); its effect wasn't separated.
- **A real bug found on the way, for local models:**
  1. Ollama gives a local model 4k tokens of context below 24 GiB of VRAM, so always 4k on this machine.
  2. With no `num_ctx` set, the app trims history against the model's *maximum* context (`chat/orchestrator.py:684-689`), so it never trims, and Ollama silently cuts the prompt.
  3. Also, Ollama reloads a model whenever a request's `num_ctx` differs from the one it was loaded with. The reader sends a per-batch size (`chat/reader.py:320-322`), so `READER_MODEL=chat` on a local model reloads the model when chat and reader calls alternate.

  Both are in the spec's phase 2a. Neither is fixed yet.

### Admin console v2: the design (`docs/superpowers/specs/2026-10-25-admin-console-v2-design.md`, revision 2)

The console gets the Settings window's layout: nine sections, one row pattern, and each setting's source shown with a reset. Console row, then env var, then default; allow-lists can only narrow. Revision 2 folds in a review whose four must-fix findings were verified against this repository and Ollama's source:

- the 768-dimension embedding probe must never trust a returned length, because Ollama cuts any vector to `dimensions`;
- changing the embedding model builds first, then switches, with a second `vector(768)` column;
- the rebuild queue moves into the database (`FOR UPDATE SKIP LOCKED`);
- one context size per local Ollama model, with the reader sized to it.

The spec also adds an embedding provider for both provider kinds, which is what removes the dependency on Ollama.

**Phases:**

1. The shell, timezone, and Docling limits.
2. Models, in two parts: **2a** the reader falling back to the chat model, plus the context-size fixes; **2b** the embedding provider and build-then-switch.
3. Usage by model.

The §8 measurements (gemma4:e4b as the reader, reload time) are deferred by the owner. Don't run them unasked.

### Waiting on the owner

1. **Merge** the fix branch into `development` (then push?).
2. **Approve the spec's §7 decisions:**
   - the reader falls back to the chat model;
   - local Ollama models get 16,384 tokens of context, one size per model;
   - Docling stays open to everyone with the reader capability.
3. **The eval scorer:** add "list" to `_REFUSAL`. Recommended.
4. **Deploying 2.4.0 plus these fixes.** Order matters:
   - back up the Postgres volume first: the compose Keycloak goes 26.0 → 26.8.0 and migrates its database irreversibly on first start;
   - run the `embedding_model` query from the release notes;
   - migrations 020–022 apply at backend start.
5. **Still open from earlier:**
   - the one local `gemma4:e4b` eval run (only with the owner's go-ahead);
   - one operational item, in the owner's private notes;
   - remove the `nr-c21-testpg` container when done;
   - delete or keep the old plan workspace under `.superpowers/sdd/`.

### Environment and safety rules

Moved to [Current operating rules](#current-operating-rules).

### Pointers

- `CHANGELOG.md` `## [Unreleased]`: the six fixes, written for users.
- The project chat's full record: `docs/superpowers/handoff/2026-10-18-project-chat/` (`HANDOFF.md`, `EVAL.md`, `WALK.md`).
- The owner's feature wish-list (bulk project upload, auto tags, DeepSeek-OCR vs Docling, embedding trials, MCP, agents, Markdown and PDF side by side, and more) is in Claude's memory as `project_feature_backlog.md`. The admin console v2 covers its timezone, Docling-limits, cloud-stats and embedding items.

---

## 2026-09-22 — Fresh-deploy debugging: founder lockout, login-flow bugs, library bounce, and the docs-404 (ownership guard) + access-model design discussion

**Branch:** `development` · **Commits:** `175ef05`, `df82ef3`, `b20a0cc` (all today) · **Tests:** backend 245, frontend 229 (guard 10/10) · Nothing merged to `master`. Two threads got fixed-and-committed; the last (docs-404) was **diagnosis only — no code**, and opened a design discussion the user is still deciding.

### Deployment topology

Moved to the owner's private notes.

### Fixed & committed
- **Founder lockout — "account is active but has no access" for the pruned admin** (`175ef05`). Three disarmed safety nets aligned: (1) `admin-user` had **no realm roles** in `realm-export.json`; (2) `BOOTSTRAP_ADMIN_EMAIL` set routes the founder through JIT **branch 2** (email-match, **no capability floor**) instead of **branch 3** (first-user, force-grants `{admin,reader,chat}`); (3) `KC_ADMIN_*` unset ⇒ the callback self-heal ([auth.py](server/routers/auth.py) `if kc is not None`) is dead. Fix: added `"realmRoles": ["admin","reader","chat"]` to admin-user; wired `KC_ADMIN_CLIENT_ID/SECRET` in `.env` (gitignored); documented across DEPLOYMENT/IDENTITY_AND_ROLES/.env.example/deploy README/README/ARCHITECTURE. **`--import-realm` drift trap:** editing the export only seeds a **fresh** DB — the live realm (Postgres `keycloak` schema) is never re-seeded; must `down -v` + re-import or do live-realm surgery.
- **OIDC callback 500** (`df82ef3`). Keycloak returned `error=temporarily_unavailable` (no code) → `authorize_access_token` raised an unhandled `OAuthError` → 500. Fix: error-param short-circuit + `try/except OAuthError` → 303 redirect to login. Test `test_callback_idp_error_redirects_not_500`.
- **Logout "Invalid redirect uri"** (`df82ef3`). Two causes: live-realm drift (post-logout URI not registered) **and** an export bug — `post.logout.redirect.uris` was space-delimited but Keycloak splits on **`##`** (`Constants.CFG_DELIMITER`). Fixed the delimiter in the export; the **live realm still needs the URI registered**.
- **Library view bounce** (`b20a0cc`). `useViewModeGuard` coerced `library` (not a capability) back to reader; Library is intentionally **ungated**. Fix: `CAP_FREE_VIEWS = ['library']`. Answer to the user's question: **no, Library does not need its own capability** — the guard was the bug. Frontend-only ⇒ needs `npm run build` and a redeploy to take effect.

### `POST /v1/docs 404` while indexing — diagnosed, NOT a bug, no code change
- **Not a routing 404.** Route is live (unauth `POST` → 401). It's the **anti-hijack ownership guard** in `register_document` ([docs.py:271](server/routers/docs.py#L271)): a `doc_id` that already exists owned by a **different** user → `404 "Document not found"` (deliberately vague to hide existence). `doc_id = sha256(file bytes)` ([docHash.js](src/utils/docHash.js)) ⇒ same file = same id across accounts.
- **Cause:** one account owned both documents, so indexing the same files from a second account collided and returned 404.
- **The real knot:** identities are split two ways — the account that **owns** docs (the first) lacks `chat`; the account with `chat` (admin) owns nothing and can't re-register. Neither can own-and-chat the same file. Same identity-churn class as the founder lockout.

### Access model reference (verified this session — for whoever builds the design changes)
- **Ownership-gated** (`assert_owns_doc`, non-owner→404): register/index/chunks/convert/**delete**, and grant add/remove (`_require_doc_owner`, **no admin escape hatch** — admin can't self-grant via API; use SQL or act as owner).
- **Read-gated** (`assert_can_read_doc` = owner OR project-member OR grantee, [authz.py:26](server/auth/authz.py#L26)): `GET /{id}`, `/search`, `/markdown`, list — **no admin bypass**.
- **Delete cascade:** `doc_chunks`/`doc_pages`/`doc_grants` are all `ON DELETE CASCADE` on `documents(doc_id)` → no storage orphans. But other users' grants vanish **silently**, chat/pins citing the doc dangle, and per-browser IndexedDB copies are untouched.
- **Projects:** `POST /v1/projects`; members `PUT /v1/projects/{id}/members/{uid}`; file a doc `PATCH /v1/docs/{id} {"project_id":…}` (owner-only; must own/belong to target project). **No create-project UI in the frontend yet** — it only *lists* projects. A doc lives in **≤1 project**.
- **Admin asymmetry:** admin **can reassign** any doc's ownership (admin-only PATCH path, [docs.py:336](server/routers/docs.py#L336)) but **cannot read** it. Give-away without open.

### Design decisions raised — user is deciding, NOTHING built
1. **Same-file collision → auto-grant read instead of 404** (possession of bytes ⇒ read right; tradeoff: loses the existence-hiding the 404 provides).
2. **Delete → pre-delete dependency preflight** (surface other users' grants / chat refs before destroying; storage cascade already safe).
3. **Admin-read-all** — currently no; if added, keep opt-in/audited and **split from delete** (admin read ≠ admin delete).
4. **Build a real "New Project" + doc-assignment UI.**
- **Open question that shapes all four:** single-tenant (few trusted identities → collapse to one shared library) vs. genuinely multi-user (isolation is a feature)?
- **Given to the user as the immediate no-code fix:** create a shared *project* (one account owner, the other a member, both docs filed in it) → both identities read+chat. Alternatives: grant the first account `chat` in Keycloak, or grant admin read on the two docs (SQL, since grant API is owner-only).

### Next
- User decides tenancy model + which of the 4 changes to build → then brainstorm → spec → plan.
- **Deploy still pending:** `npm run build` + redeploy `dist` for the Library fix; **re-import realm (or live surgery)** for founder roles + the logout post-logout URI + granting both accounts the roles they're missing.
- Nothing to `master`.

---

## 2026-09-21 — Document library (RAG Phase 0) built end-to-end

**Branch:** `feat/document-library-rag` (off `feat/admin-console`) · **Tests:** backend **195**, frontend **208**, lint clean · Migration **009**. NOT merged, NOT on `master`.

### What shipped
The 10-task document-library plan (`docs/superpowers/plans/2026-09-20-document-library-rag-phase0.md`), executed subagent-driven with a per-task review gate. New owner doc: **`docs/LIBRARY.md`**.

- **Access model** — `can_read` = owner OR project-member OR grantee, resolved entirely in SQL (`server/auth/authz.py`: `assert_can_read_doc`, `readable_docs_where`). **404-indistinguishable**: a doc you can't read is indistinguishable from one that doesn't exist, and a stranger's doc can never surface in a list even on a matching filter (no Python post-filter).
- **Schema (009)** — `projects`, `project_members` (read membership), `doc_grants` (per-doc read), `documents.project_id` (FK, `ON DELETE SET NULL`) + `documents.tags` (`TEXT[]`). Self-registers v9. Independent of auth's 008.
- **API** — read routes (`GET /v1/docs/{id}`, `/search`, `/markdown`) widened owner→`can_read`; `GET /v1/docs?q=&project_id=&tag=` list; `PATCH /v1/docs/{id}` (owner: tags/project with cross-tenant IDOR guard; admin: ownership reassignment); doc grants + a `projects` router (CRUD + members), all owner-only writes, idempotent.
- **Frontend** — a **Library** view (`viewMode:'library'`, `LibraryPage.jsx`): list/search/project-filter, owner-only tag-edit/reassign/delete, read-only "shared" rows. Upload/register gained an optional project+tags picker (`src/lib/docMeta.js` `registerDocument`, per-document `useDocMetaPicker`).

### Review-caught fixes (unit tests passed; review found these)
- **IDOR / cross-tenant assignment** (2 security reviews): a doc owner could file their doc into a stranger's project → it surfaced in that project's members' lists. Fixed: non-admin must own/be-member of the target project (`b2655b7`).
- **Search race** (Task 8): stale in-flight `GET /v1/docs` could overwrite a newer query → request-id guard (`98eecb0`).
- **Keyboard leak** (Task 8): playback/Page-nav keys were live in library/admin, mutating the hidden reader → `inReader` excludes them (`98eecb0`; closed a pre-existing admin leak too).
- **Cross-document metadata leak** (Task 9, Important): the upload picker was session-level, so a project/tag chosen for doc A silently carried onto doc B → per-document `useDocMetaPicker` reset (`6d575d9`).

### Deferred / known
- **Owner-row delete** in the Library was added beyond the literal spec (safe: server owner-gated + confirm) — flagged to the user for a keep/remove call.
- A failed metadata `PATCH` after register is logged, not surfaced (doc still registers; the Library gives owners a recovery path). Could add a toast.
- Read routes gain `require_capability("reader")` only at **integration with the auth branch** (`feat/keycloak-identity-permissions`, migration 008) — deliberately not in this branch.

### Next
- **Final whole-branch review (opus)** of `feat/document-library-rag`, then report.
- Manual browser E2E (library list/search/share/upload-picker) — not yet walked.
- **Merge decisions** for both this branch and the auth branch remain the user's — nothing goes to `master` until the UI and all are complete.

---

## 2026-09-17 (final) — post-1.9.0 documentation completeness pass + admin-console spec

**Branch:** `feat/model-router-gateway` · **Tests:** backend 143, frontend 163, lint clean (re-verified after docs-only changes) · docs only, no code touched.

### What happened
User asked: comprehensive, ordered, complete docs + test cases for **everything after tag v1.9.0** (auth + model routing), plus a proper **separate admin page** design (implementation NOT on this branch). Audit → three real gaps found and fixed:
- **CHANGELOG `[Unreleased]` was missing the entire auth feature set** (only inference items were listed). Added: multi-user OIDC auth (JIT provisioning, sessions, PATs, ownership, admin mgmt, migrations 005/006), the local Keycloak rig (with the persistence semantics), security hardening — plus a **Breaking: every route now requires auth** entry under Changed.
- **ARCHITECTURE.md had zero inference-gateway coverage.** Added: `inference.py` in § Routers (validated envelope, byte-faithful streaming, 429 pre-check + `_UsageTap`, fail-open), `model_router.py` + `inference_budget.py` in § Services, migration 007, the `callChat()`/source-switch rewrite of the `useChatEngine` row, `inferenceSource` persisted setting, ChatSidebar/InferenceSourceSelect/budget-meter components, updated "one chat turn" flow.
- **deploy/README.md was stale**: said Keycloak uses "embedded store" (now the persistent `keycloak` schema in Postgres — with the fresh-volume-only init-script semantics + hand-create-schema command), said admin console password is `admin/admin` (bootstrap creds only apply on first volume init; user has since changed it), had no inference-gateway env vars, no offboarding warning. All fixed; added the live-verified Keycloak-deletion-doesn't-propagate note to the two-user walkthrough.

### New docs
- **`docs/superpowers/specs/2026-09-17-admin-console-design.md`** — the approved-in-principle design for the separate admin page, to be built on a future `feat/admin-console` branch. Covers: `viewMode: 'admin'` + shield entry with boot-time coercion for demoted admins, Users section (incl. **user deletion** with rails: no self/last-admin/seed-row deletes; delete = full wipe via existing cascades + PDF sweep), Inference usage dashboard, read-only deployment config endpoint, 17-item TDD test plan, rollout, open questions (soft-delete, CSV export, session visibility).
- **`docs/TESTING.md`** — the post-1.9.0 test map: every test case in every file and what it asserts (verified against source, not from memory), test conventions (ASGITransport/MockTransport/`db_conn`/`stream_response`), integration seams, the manual/live-verification ledger (gateway scripted pass + Keycloak propagation matrix), and known gaps (no E2E, OIDC flow mocked at claims level, usage/budget UI + user deletion pending admin console).
- **`docs/README.md`** — docs index: all ten docs in reading order with quick-routing pointers ("why can't this user log in?", "what env vars?", "which tests guard this?").

### Next
- **`feat/admin-console`** branch (spec above) after the gateway branch merges — the usage/budget endpoints it consumes are this branch's work.
- The remaining browser click-through (dropdown/meter/toast/local-mode parity) — still open, unit-covered.
- `startup.sh` has an uncommitted user edit (Keycloak wait 30→60 retries) — left alone on purpose.

---

## 2026-09-17 (later still) — Keycloak↔app propagation live-verified; user guide written

**Branch:** `feat/model-router-gateway` · docs + live verification only · **Tests:** unchanged (143/163, lint clean).
### The question
Does creating/deleting a user in Keycloak propagate to the app? **Live-verified end-to-end** against the running rig (Postgres + Keycloak + backend auth-on + Vite), using the Keycloak Admin API + a full scripted OIDC login dance (curl through `/v1/auth/login` → KC form → `/v1/auth/callback` → `nr_session`). Results:
- **Create in KC → nothing happens app-side until first login.** Verified: created `prop-test`, users table unchanged; after the login dance, the row appeared as `pending`/`member` with `oidc_sub` = the KC UUID (JIT provisioning).
- **Delete in KC → NOTHING propagates.** Verified: row stayed `active`, and the user's **existing session still worked** (`/v1/auth/me` 200 after KC deletion — the app never re-checks the IdP).
- **The email trap is real:** a second KC user with the same email got **409 "email already linked to another identity"** at login. And the dev DB already contained a **real orphan of this class**: `user.a@…` is `active` in the app but has no Keycloak identity at all (its sub has no `user_entity` row) — this is what happens when KC deletion happens without app-side disable, or a leftover from the H2-era store.
- **Correct offboarding order: disable in the app first (hard-revokes sessions), then delete in Keycloak.** Documented in IDENTITY_AND_ROLES.md + USER_GUIDE.md.

### Also this session
- `docs/USER_GUIDE.md` — end-user guide (sign-in states, PATs & why they exist — "tokens are on the Account panel, not Admin", admin buttons, Server/Local source, budget meter/429/UTC-midnight, FAQ). Linked from README.
- Test artifacts cleaned up: prop-test + prop-test2 removed from both stores (KC natural-reader realm back to just `admin.user`; app back to 2 rows).
- Notes for replaying the dance: Keycloak's login form `action` URL needs `&amp;` → `&` unescaping; header matching must be case-insensitive (`Location:` from KC vs `location:` from uvicorn); form session codes are one-time — the whole login dance must run in one shot; KC Admin API access tokens expire in ~60s; Admin-API-created users hit `VERIFY_PROFILE` unless `firstName`/`lastName` are set. Master-realm admin password is not the bootstrap `admin/admin` (user-changed).

### Next (unchanged from below, plus)
- Admin-side **user deletion** (to free blocked emails / clean orphans) is now a motivated follow-up alongside the `viewMode: 'admin'` panel.

---

## 2026-09-17 (later) — identity deep-dive doc + gateway live verification on `feat/model-router-gateway`

**Branch:** `feat/model-router-gateway` · **Tests:** backend 143, frontend 163, lint clean · **Working tree:** docs only.

### What happened
- User commit `286fa41` ("Keycloak Presistent settings") moved the realm out of Keycloak's embedded H2 into the shared Postgres (schema `keycloak`, seeded by `deploy/postgres/init/` on first volume init). This fixed the recurring 409 "email already linked to another identity" desync: with H2, every container recreation minted new `sub` UUIDs, so returning users stopped matching `users.oidc_sub`.
- Wrote **`docs/IDENTITY_AND_ROLES.md`** — the deep-dive answering "how do Keycloak users map to natural_reader users": two stores (Keycloak schema = credentials, `public.users` = accounts) joined only by the mirrored `(oidc_iss, oidc_sub)` pair; the three `resolve_or_provision_user` branches and their guards; roles live in the app (NOT Keycloak claims) and take effect immediately (Principal rebuilt from the users row per request); credentials (sessions/PATs, sha256-only); special identities (seed admin, dev bypass); and a **proposal** for a third `viewMode: 'admin'` (gated on `role === 'admin'`) to house users + the still-UI-less inference usage/budget endpoints. Cross-linked from ARCHITECTURE.md § auth.
- **Task 13's manual pass (scripted subset) — done and green**, against a live backend (dev bypass) + real Ollama: models endpoint (allowlist filters to `gemma4:latest`; budget key with UTC-midnight `reset_at`), allowlist 422, real NDJSON streaming (thinking chunks byte-faithful), `INFERENCE_DAILY_TOKEN_BUDGET=1` → models shows `remaining_tokens: 0` + chat **429 with structured detail** (accounting had already recorded the earlier stream — recording is unconditional, budget only gates), tool_calls passthrough (gemma4 emitted a proper `current_time_date` call), `GET /v1/admin/inference/usage` (today's 27 tokens for the seed admin — the row's email is the user's real one, i.e. already linked via `BOOTSTRAP_ADMIN_EMAIL`/first-login).
- Not yet human-clicked: the browser-side bits (Server/Local dropdown, budget meter, 429 toast, disabled send in local-mode parity). Unit-tested; final confidence click-through still open.

### Next
- **AdminPanel follow-up** (now designed in IDENTITY_AND_ROLES.md § last): `viewMode: 'admin'` surface with the usage view + per-user budget knob (`PATCH /v1/admin/users/{id}`; `day` from the usage endpoint is an ISO date, not a timestamp; absent field ≠ null in the PATCH semantics).
- Document-library RAG (unblocked by the gateway), then sub-project D.
- `origin/feat/model-router-gateway` is behind local — push only when asked.

---

## 2026-09-17 — Model-router gateway (sub-project E) built on `feat/model-router-gateway`

**Branch:** `feat/model-router-gateway` (branched off `feat/security-hardening` line) · **Tests:** backend 143, frontend 163, lint clean · **Working tree:** clean at last commit.

### What happened
- Implemented the full [gateway spec](docs/superpowers/specs/2026-09-17-model-router-gateway-design.md) (all phases E1–E3) via the 13-task TDD plan ([docs/superpowers/plans/2026-09-17-model-router-gateway.md](docs/superpowers/plans/2026-09-17-model-router-gateway.md)).
- **The pipe (E1):** new `server/routers/inference.py` — `GET /v1/inference/models` + `POST /v1/inference/chat` behind `get_current_user`; strictly validated envelope (`extra="forbid"` down to per-message fields, incl. `images` + `tool_calls`); byte-faithful NDJSON passthrough (uses `client.send(stream=True)` + closes in the generator's `finally` — the StreamingResponse trap); upstream errors forwarded status+body so the SPA's think/tools fallback chain still branches correctly. Frontend: `src/lib/chatTransport.js` seam, `useChatEngine`'s four `/api/chat` sites collapsed into `callChat()`, model list via the gateway, persisted **Inference source: Server | Local Ollama** setting in ChatSidebar.
- **The router (E2):** `server/services/model_router.py` owns everything — `INFERENCE_MODELS` allowlist (422 otherwise), task models (`SUMMARIZE_MODEL` w/ `WEB_SEARCH_SUMMARY_MODEL` fallback, `EMBEDDING_MODEL`), `INFERENCE_TIMEOUT_S`, `INFERENCE_DAILY_TOKEN_BUDGET`. `embeddings.py` / `web_search.py` / `docs.py` (embedding metadata) all read from it now — no service reads Ollama env directly anymore.
- **The budgets (E3):** migration `007_inference_budgets.sql` (`inference_usage` PK (user_id, day) — **day computed in Python, UTC**, no SQL default; `users.inference_daily_token_budget` NULL=default/0=unlimited), `inference_budget.py` service, 429 pre-check + `_UsageTap` stream accounting (only counts completed generations; fresh pooled conn in the generator `finally`; fail-open on DB errors). Admin: `GET /v1/admin/inference/usage` + budget field on the user PATCH (`exclude_unset` semantics: absent=untouched, null=clear). Frontend: budget rides `/v1/inference/models`, meter in ChatSidebar, 429 intercepted in `callChat` BEFORE the retry chains, send disabled at zero.
- **Docs/config:** `.env.example` gateway section; README (new Inference Gateway API table, threat-model `/api/*` rows removed, nginx `/api/` block deleted everywhere + `proxy_buffering off` moved to `/v1/`); CHANGELOG `[Unreleased]`.

### Mid-session incident (resolved)
- The branch was accidentally switched to `master` mid-implementation. **No commits were lost** — all were on `feat/model-router-gateway`; only uncommitted Task-6 scratch files were wiped by the force-checkout and were recreated. Note: `searxng/` is owned by a container uid; checkout errors there are fixed with `git checkout -f` (the files are identical).

### Not verified here / next
- **The live browser walk-through (plan Task 13 step 5) was NOT done** — needs Ollama + a real model: server-mode dropdown/streaming, tool loop through the gateway, image attach, local-mode parity, allowlist, and a budget-exhaustion 429. All of these are covered by unit tests with a mocked upstream; the manual pass is a final confidence check.
- **AdminPanel UI** doesn't surface the usage view / budget knob yet (API only). Small follow-up.
- **Document-library RAG is now unblocked** — its Phase 2 description generation routes through `model_router`'s `summarize` task, and Phase 3's multi-round loop checks budget via the 429 detail.
- Then sub-project **D** (containerization/prod Keycloak/TLS).
- The **admin usage endpoint returns `day` as a date object** — FastAPI serializes it; if the SPA later renders it, remember it's ISO date, not timestamp.

### How to run / test
- Postgres must be up: `env -u XDG_DATA_HOME podman-compose up -d postgres` (container stops between sessions).
- Backend: `.venv/bin/pytest server/tests/` (143). Frontend: `npm run test:run` (163), `npm run lint`.
- Manual: `./startup.sh up` (loopback dev bypass = seed admin) + `npm run dev`; chat defaults to Server mode → `/v1/inference/*`.

---

## 2026-09-17 — SPA auth UI + local OIDC rig built; merged onto `feat/security-hardening`

**Branch:** `feat/spa-auth-ui` (off, and merged back into, `feat/security-hardening`) · **Tests:** backend 92, frontend 150, lint clean · **Working tree:** clean.

### What happened
- Built the **SPA auth UI** — the frontend half of multi-user, so the app is usable through the browser (before this it only ran with `AUTH_ENABLED=false`). Followed the 9-task TDD plan ([docs/superpowers/plans/2026-09-17-spa-auth-ui.md](docs/superpowers/plans/2026-09-17-spa-auth-ui.md)) implementing the [spec](docs/superpowers/specs/2026-09-16-spa-auth-ui-design.md).
- **Pieces:** a `src/utils/apiFetch.js` credential seam (every `/v1` call sends the cookie; a 401 anywhere fires a global handler → back to the login gate); `src/hooks/useAuth.js` state machine (`loading/anonymous/pending/disabled/active/error` from the `/v1/auth/me` probe); `src/components/auth/AuthGate.jsx` + screens; App gated behind it; migrated **every** `/v1` fetch across App/useTtsEngine/lib/MarkdownReader to `apiFetch` (grep-audited); `AccountPanel` (PAT create/list/revoke) and admin-only `AdminPanel` (activate/disable/role) as new collapsible **Sidebar** sections.
- **Backend:** one change — the not-active `403` now carries structured `detail.status` (`pending`/`disabled`) so the SPA branches the gate screens.
- **Local OIDC rig:** `docker-compose.yml` gains a **Keycloak** service (host port **18080**, `start-dev`, imports `deploy/keycloak/realm-export.json`); a **Vite dev proxy** makes `:5173` same-origin with the backend; `deploy/nginx/natural-reader.conf` is a reference site for the prod-like path; `deploy/README.md` has the two-user walkthrough. Verified Keycloak imports the realm and serves correct discovery (`issuer: http://localhost:18080/realms/natural-reader`).

### Project state
- **A + B+C + SPA UI now all on `feat/security-hardening`.** Still **not pushed and not merged to master** (per the standing "keep everything here until the UI and all is done" instruction).
- **The live browser login flow was NOT walked here** — infra (realm import, discovery) and all unit tests are verified, but the human two-user click-through in `deploy/README.md` still wants doing before this goes near master.

### Not done / next
- Wire the **browser extension** to send a PAT (separate repo — the Account panel now produces the token). Until then the shipped extension breaks under `AUTH_ENABLED=true`.
- Sub-project **E** (server-side model-router gateway) and **D** (full containerization / prod Keycloak / TLS / secrets) — still pending. See [memory/project_multiuser_hardening.md].

### How to run
- `deploy/README.md` is the source of truth. Short version: `env -u XDG_DATA_HOME .venv/bin/podman-compose up -d postgres keycloak`; backend with the OIDC env from `.env.example`; `npm run dev`. The pending screen needs a **second** Keycloak user (first login always becomes admin).

---

## 2026-09-16 — Multi-user auth+authz backend done; merged A+B+C onto `feat/security-hardening`

**Branch:** `feat/security-hardening` (integration branch — both sub-projects live here now) · **Tip:** `c9b4949` · **Working tree:** clean · **Tests:** 91 backend passing (needs Postgres up).

### What happened
- **Sub-project B+C (multi-user auth + authz) — backend complete.** 16-task TDD plan ([docs/superpowers/plans/2026-09-14-multiuser-auth-authz.md](docs/superpowers/plans/2026-09-14-multiuser-auth-authz.md)) all green. New `server/auth/` package (config, users+JIT provisioning, DB-backed sessions, personal access tokens, principal-resolution deps, row-ownership `authz`, OIDC RP client), routers `auth`+`admin`, migrations `005` (users + per-user ownership) / `006` (sessions + PATs), ownership guards wired into docs/chat-sessions/tools/TTS, app wiring + startup guard + `bootstrap_admin`.
- **Two rounds of background security-review findings fixed.** Round 1 (4 findings) in `9cacf8f`: TOCTOU seed-claim → atomic UPDATE, `email_verified` gate on email-match provisioning, dev-bypass keyed to the real bind host via `ipaddress`, session hard-revoke on user disable. Round 2 (1 HIGH) in `c9b4949`: the `SessionMiddleware` secret no longer falls back to a hardcoded `"dev-insecure-change-me"` — `startup_guard` refuses to boot a non-loopback bind without a strong (>=32 char) `SESSION_SECRET`; loopback dev degrades to an ephemeral per-process secret.
- **Integrated:** fast-forward-merged `feat/multiuser-auth` (22 commits, `454f2f4..c9b4949`) into `feat/security-hardening`. Sub-project A (vuln hardening, commit `21e6e39`) was already the base of that branch. Both branches now point at `c9b4949`.
- **Cleaned up a stray git state:** an in-progress cherry-pick of `defcf03` ("upgrade vulnerabilities on npm packages: humanfs", from `origin/development`) was stuck on a `package-lock.json` conflict and was aborted. **Loose end:** that npm-audit fix still needs to land on this line — bring it in properly via a `development` → `master` merge, not a cherry-pick onto a backend branch.

### Project state
- **A + B+C are done on `feat/security-hardening`, not pushed and not merged to `master`.** Awaiting the push/PR decision.
- **SPA is NOT auth-wired yet.** The frontend has no login screen / token panel and doesn't send credentials, so it only works with `AUTH_ENABLED=false` (which `startup_guard` permits *only* on a loopback bind). A follow-up plan is needed before the SPA is usable multi-user.
- Sub-projects **E (server-side model-router gateway)** and **D (containerize + proxy + secrets)** are still pending — see [memory/project_multiuser_hardening.md] and the locked design decisions there.

### How to run / test
- Start Postgres (snap-podman env gotcha — the `env -u` is required):
  `env -u XDG_DATA_HOME .venv/bin/podman-compose up -d postgres` (container **stops between sessions** — restart it; `env -u XDG_DATA_HOME podman ps` to check).
- Backend suite: `.venv/bin/python -m pytest server/tests/` (test DB `natural_reader_test`, per-test rollback; router tests use `httpx.AsyncClient`+`ASGITransport`, never `TestClient`).
- New env vars in [.env.example](.env.example): `AUTH_ENABLED`, `OIDC_*`, `SESSION_SECRET` (mandatory for exposed binds), `COOKIE_*`, `BOOTSTRAP_ADMIN_EMAIL`.

### Next step / where to resume
- **Decide integration for `feat/security-hardening`:** push + open a PR to `master`, or keep local. (Push/merge to `master` still needs explicit per-action approval.)
- Then: brainstorm → spec → plan the **SPA login-UI** follow-up (login screen, `credentials:'include'`, PAT management panel) so the frontend actually uses the new auth.
- Then sub-project **E** (model router), then **D** (containerize).

---

## 2026-09-14 — Understood project; captured document-library RAG suggestion

**Branch:** `development` · **Version:** v1.9.0 (`ed83a3f`) · **Working tree:** was clean at start; this session adds two untracked/ignored docs (see below).

### What happened
- Read the project end-to-end to understand the RAG/chat architecture (README, [CHAT_WITH_PDF.md](docs/CHAT_WITH_PDF.md), the `superpowers/specs` + `plans`, and the actual code paths).
- Captured a new feature idea — **ask chat across a library of many indexed docs (multi-project, with a document-routing step and multi-round retrieval)** — as a rich, analyzed suggestion:
  **[docs/superpowers/specs/2026-09-14-document-library-rag-suggestion.md](docs/superpowers/specs/2026-09-14-document-library-rag-suggestion.md)**
- No code changed. No spec written, no plan, nothing approved to build.

### Project state (as understood this session)
- **What it is:** local-first reader — Kokoro ONNX TTS + Ollama chat side panel, fused into "Chat with PDF" (v1.6.0+). FastAPI + Postgres/pgvector backend, React/Vite frontend. Fully local (Ollama does chat *and* embeddings).
- **Retrieval today is single-doc:** index the open doc → `nomic-embed-text` 768-dim chunks in `doc_chunks` → model gets a `search_document` tool → **one** autonomous round-trip.
- **Tool loop is capped at 1 round** on purpose ([useChatEngine.js:694-763](src/hooks/useChatEngine.js#L694-L763)); follow-up call drops `tools`.
- Recent shipped work (git log): file logging + license/contributing + v1.9.0 release; SearXNG-backed `web_search` tool (first backend `/api/generate` path, in `services/web_search.py`); hardcoded doclin support.

### Key file map (for the suggested feature)
| Concern | File |
|---|---|
| Tool registry (add tools here) | [src/lib/chatTools/index.js](https://github.com/udaravima/natural-reader/blob/v2.0.0/src/lib/chatTools/index.js) |
| Existing single-doc search tool + `when` gate | [src/lib/chatTools/searchDocument.js](https://github.com/udaravima/natural-reader/blob/v2.0.0/src/lib/chatTools/searchDocument.js) |
| Chat engine + tool loop + round cap | [src/hooks/useChatEngine.js](src/hooks/useChatEngine.js) |
| Docs + search endpoints (`WHERE doc_id`) | [server/routers/docs.py](server/routers/docs.py) |
| Schema (documents, doc_chunks, HNSW) | [server/sql/001_init.sql](server/sql/001_init.sql) |
| Backend generation pattern to reuse | [server/services/web_search.py](server/services/web_search.py) |

### Next step / where to resume
- Decision made this session: capture as suggestion (done), backlog lives under `docs/superpowers/specs/`.
- When building: start **Phase 1 (corpus search, no routing)** from the suggestion doc, via brainstorming → spec → plan. Phases 2 (descriptions + routing tool) and 3 (budgeted multi-round loop) follow.
- Open decisions still to make (all listed in the suggestion): project = column vs. table; routing = semantic vs. list-and-pick; round budget; descriptions LLM-generated vs. editable.
