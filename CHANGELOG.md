# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

- The Reader reads a very long sentence in parts, cut at a comma, and keeps the whole sentence highlighted. Before, it was silent for about 45 seconds, often from the sentence before, and then went on in the browser's own voice. Pages saved for offline listening are cut the same way.
- The Reader asks for the sentence it needs now before it prepares the next ones, and passes over a line with nothing to say, such as a row of underscores.
- Pausing while the Reader waits for the voice no longer loses the sentence it was waiting for.
- Choosing a sentence, in the list or with **Continue from here**, starts it straight away. Before, if the Reader was already reading, it kept on with the old sentence. A sentence you skipped can be chosen again.
- `WEB_SEARCH_MAX_RESPONSE_BYTES` counts a web page after unpacking. A page compressed more than once, or in another way than gzip or deflate, is not read, and a page's text encoding must be one that web pages use.

## [2.33.0] — 2027-01-01

[Upgrade and rollback notes](docs/Release_notes/RELEASE_NOTES_v2.33.0.md)

- SVG drawings show as pictures in chat replies, and in documents when they are in a code block marked `svg`, with **Show source** and **Open full size**. Before, they were code. Scripts, links and anything a drawing would load from elsewhere are taken out first. The assistant knows it may draw one when you ask for a drawing or an icon.
- The chat follows the voice, in Talk and when a reply is read aloud: the line being said stays in view. Before, the page stood still or ran ahead to the end of the reply. Scroll away and it leaves you alone; **Back to the voice** or scrolling back takes you along again.
- A diagram or drawing at the end of a new reply comes into view. It used to land partly below the screen.
- In Talk, a small model such as `gemma4:e4b` looks up the time when you ask for it. It used to say "Let me check" and stop there, or make up a time.
- Talk and phone calls no longer read code aloud when the code has an empty line in it.
- Reading a chat reply aloud no longer leaves text out. A long list counted as one sentence, took longer to voice than the browser waits, and was passed over without a word, often with the sentence after it. Lists and tables are now read item by item, and a very long sentence is cut at a comma, so the first sound comes sooner too. Talk does the same with bulleted lists and tables.
- A part of a reply that gets no sound is tried again. If the voice doesn't answer, the reading pauses at that part and **Resume** goes on from there. In Talk, a message says that the rest of the reply is written in the chat, and Talk listens again. If only one part can't be voiced, a message shows which one and the reading goes on.
- Short sentences such as "No." are read aloud in the chat. They used to be left out.
- Interrupting Talk in the middle of a list keeps the items you already heard.
- **Stop** also ends the voice requests under way, so the next thing read aloud starts sooner.
- `KC_ADMIN_BASE_URL` lets the server reach Keycloak's admin API at a private address, so the public proxy can keep it closed. Admin → Overview has a **Keycloak administration** check, and a permission change that Keycloak refused says that it wasn't saved. [Setup](docs/DEPLOYMENT.md#keep-keycloak-administration-private).
- Chat says why it failed: an expired session, no chat access, or a server error. Before, all of them read "Chat is offline".
- New guide: [self-hosting checks for a home network](docs/SELF_HOSTING_CHECKS.md).

## [2.32.0] — 2026-12-31

[Upgrade and rollback notes](docs/Release_notes/RELEASE_NOTES_v2.32.0.md)

**This version changes the database (migration 048) and the server,** so it needs a backup and a backend rebuild.

- The picture of the account you sign in with shows in the app. The server copies it just after you sign in, and it appears by itself. Before, the app ignored it. Keycloak passes it on only after one change: [how to turn it on](docs/PROFILE_PICTURES.md).
- A picture you upload or remove under **Settings → Profile** stays that way at the next sign-in. **Use my sign-in picture** there goes back to the account's own.
- A very long sign-in token no longer makes the sign-in fail behind nginx. The app leaves it out of its cookie, and Keycloak asks for a confirmation when that person logs out.
- The message box is one line and grows as you write. The **Chat settings** button beside the paperclip opens a row with who answers, what the chat may read, your language, the thinking level and how full the context is. The row stays as you left it, and attached files, pinned passages and a nearly full context show while it is closed. Before, all of it was always there and took about 175 of a phone's 844 pixels.
- On a narrow screen, **Talk** and **Send** share one place in the message box: **Send** appears once you write or attach something.
- On a phone held sideways, **Send** is on the screen again, and a long list of profiles stays below the top bar.
- **Add profile** opens right under its button, and **Edit** opens in the profile's place in the list. Before, the form opened below the edge of the screen and the button seemed dead. Pressing **Add profile** again keeps what you wrote.
- Everything else that opens in **Settings** and **Admin** comes into view too, such as a person's row under **People**. **Open** links on the **Overview** go to the setting itself.
- A save the server refuses shows the reason beside the button you pressed. Before, a phone line's reason was above the screen, and **Defaults for users** could show `[object Object]`.
- A memory note that can't be saved keeps your text and says why. Before, the text was lost without a word. **Clear all saved memory** asks first.
- **Esc** cancels a recording from the moment its **Stop** button is there.

## [2.31.2] — 2026-12-31

[Upgrade and rollback notes](docs/Release_notes/RELEASE_NOTES_v2.31.2.md)

**If your Keycloak site is behind a Cloudflare tunnel, check it again,** even if it passed before. The command in the sample since v2.30.0 can print `403` while the admin console is open to everyone, because Cloudflare itself answers `403` to that request. The [sample](docs/sample_configs/auth.example.com.sample) now has two checks that can't be fooled that way.

- Talk's **Mute** and **Unmute** do what you pressed last, also while the microphone is still opening. Before, a second press after **Unmute** was ignored and the microphone went live, and so was **Mute** while Talk said **Starting**.
- Talk says **Listening** only once the microphone is open. Until then it says **Starting**.
- Press **Read** while Talk is starting and Talk is muted, as it already was later on. Before, it listened to the page.
- Start Talk in a new chat and then open another chat, and Talk ends. Before, what you said next went to the chat you had opened.
- When Talk can't start after you allowed the microphone, the microphone is closed. Before, it stayed on until you reloaded the page.
- **End** on a muted Talk no longer stops the page or reply that is being read aloud.
- Choose several projects in a chat that has one, and the choice waits for your next message, also when you open another chat or reload the page first. Before, it went back to the one project.
- On a phone, the window for choosing projects opens without the cursor in its search box, so the keyboard doesn't cover the list.
- Untick the last file of a project and the project is unticked too, also when a file you had chosen was deleted since.
- On a phone held sideways, the floating Talk no longer covers **New group** in the Library.
- The sample nginx site answers `404` for an extension download that isn't there. Before, the browser saved the app's page as a broken `.zip`. Add the `/downloads/` block from the [sample](docs/sample_configs/chat.example.com.sample) to your site.

## [2.31.1] — 2026-12-31

[Upgrade and rollback notes](docs/Release_notes/RELEASE_NOTES_v2.31.1.md)

- On a phone, Talk leaves the screen to the text. Its controls fold away with your first words, and a small group stays in the corner: **Mute**, what it is doing, and **Interrupt** or **Send now**. Tap the word for the rest. Before, the controls took about a third of the screen.
- Choose there where the voices show: **Behind the text**, large and faint behind the messages, or **In a slim row** under them.
- On a phone, the Reader's play button is the look you picked under **Settings → Appearance → Voice animation**, and moves with the voice that reads the page.
- **Esc** with a menu open in Talk closes the menu. Before, it ended the conversation.

## [2.31.0] — 2026-12-31

[Upgrade and rollback notes](docs/Release_notes/RELEASE_NOTES_v2.31.0.md)

- Talk goes on when you open the Reader or the Library. It comes along as a small floating control with the same animation, a word for what it is doing, **Mute** and **End**. Before, leaving the chat ended the conversation.
- Press **Read** while you talk and Talk is muted, so it doesn't answer the page's voice. **Unmute** stops the reading and goes on with the conversation. The same happens when you play a selection, another reply or a voice under **Voice & reading**.
- The microphone could stay on if you ended Talk, or muted it again, in the moment after pressing **Unmute**. It is closed as soon as it opens now. (This release fixed it for **End** and **Read** only. For a second press of the same button, see v2.31.2.)
- Muting in the middle of a word no longer leaves a paused reply silent for good. It carries on.
- On a phone, the floating read-aloud button sits lower, just above the page controls. It moves up while text is selected.
- Talk shows both voices. Your voice flows in, in one colour, and the reply flows out, in another. While it prepares a reply a light goes round. Tap the animation to send what you said or to cut in. Muted, it turns grey and still.
- The look you pick under **Settings → Appearance → Voice animation in the chat** now applies to Talk as well as to the read-aloud button.
- Talk no longer sits in a box. Its buttons are in one row under the animation, and the messages fade out above it.
- Black Forest and Polar Bear are lighter at night, about as light as Classic. Before, their page was nearly black.
- The **Fireflies** look has no disc behind it any more, only the fireflies.

## [2.30.0] — 2026-12-31

[Upgrade and rollback notes](docs/Release_notes/RELEASE_NOTES_v2.30.0.md)

**If your server is behind a Cloudflare tunnel or another proxy on the same machine, check your Keycloak site by hand.** Every visitor reaches nginx as `127.0.0.1` there, so the block added in v2.29.0 may leave Keycloak's admin console open to the internet. The [sample](docs/sample_configs/auth.example.com.sample) now has the two lines that fix it and a command to check it.

- Choose projects for a chat in a window with a search box, your groups, one row per project and a **Use** button that is always in view. Before, that button sat at the bottom of a long menu, and a press outside dropped every tick.
- A chat keeps its choice of several projects, or some of a project's files, when you open another chat or reload the page. Before, it went back to **No document**. The choice stays in this browser.
- When you no longer have access to one of the projects chosen for a chat, the message says so and asks you to choose again. Before, it said the chat didn't exist.
- Pick how much the model thinks in the message box. Admins set the starting level and the highest one people can pick under **Admin → Defaults for users**. After an upgrade, people can go lower than the default but not higher until an admin raises the limit. If the default is **Off**, the switch doesn't appear until then. Talk and phone calls keep thinking off.
- A floating button pauses, resumes and stops a reply being read aloud, wherever you have scrolled. It stays when you open the Reader or the Library.
- That button moves with the voice. Pick one of eight looks and how much it moves under **Settings → Appearance**. It settles when you pause, and stays still on a device that asks for less motion.
- Black Forest and Polar Bear now colour the buttons, tabs, links, sliders and the page around a document too. Before, those stayed teal and navy.
- With those themes the forest runs across the full width of the welcome screen, and also appears in an empty chat and behind the sign-in card. **Forest on start screens** in Settings hides it.
- A few warnings and slider tracks followed the computer's dark setting instead of the app's own **Dark mode** switch. They follow the switch now.
- Download the Chrome extension from your own server under **Settings → Downloads**, with the install steps beside it. The VS Code extension is there too if the operator added it to the build.
- The sample Keycloak site refuses any path with a `;`. A path like `/admin;x/` got past the rule that closes the admin console.

## [2.29.1] — 2026-12-28

[Upgrade and rollback notes](docs/Release_notes/RELEASE_NOTES_v2.29.1.md)

- Ask for "Figure 3" and get the picture with that caption. Before, the assistant could show the third saved picture instead, which is often a different one. If a caption could belong to two pictures, it says so and shows neither. Documents already converted work without converting them again.
- When a web search is slow, the assistant can start other work sooner on a local model, because the model no longer reads the whole prompt again. In one test on a CPU that reading took 0.7 seconds instead of 8.8.
- Talk, calls and a reply's **Read aloud** leave out page numbers and web sources. The written reply keeps them.
- In a chat without a document, web search no longer tells the assistant to look in the document first. In a project chat it says "the project's documents".
- The assistant is told the real number of pages it can read at once in each kind of chat.
- A profile whose instructions name one of the app's tools gets a warning for all 13 tools. Before, only four names were noticed.
- Text inside a document or web page can't pose as a message from the app. The app speaks to the model through one field that quoted text can't reach.
- When the assistant saves something to remember in the last step before it answers, it still sees what it saved.
- The rule against copying document text into a web search also covers the opening line of a document without headings.

## [2.29.0] — 2026-12-28

[Upgrade and rollback notes](docs/Release_notes/RELEASE_NOTES_v2.29.0.md)

**Upgrading an existing server takes three steps by hand:** update both nginx sites from the samples ([app](docs/sample_configs/chat.example.com.sample), [Keycloak](docs/sample_configs/auth.example.com.sample)), run `./startup.sh upgrade-keycloak` once, and mark an email verified whenever you change it in Keycloak.

- Check sign-in and project roles before reading an upload. Requests to other routes are limited to 1 MB unless the route allows more.
- Read each document in a separate process with limits on pages, text, memory and time. A document past one is marked failed with the reason. See [the settings](docs/DEPLOYMENT.md#limits-on-reading-a-document).
- Keep `UPLOAD_MIN_FREE_MB` free for every kind of upload, not only batches into a project.
- Accept only the recording formats browsers and phones make, and stop reading a recording after 20 seconds of work.
- Limit one person to 3 replies being written at once (`CHAT_MAX_ACTIVE_TURNS`, 0 for no limit).
- Name the site beside a link in a chat reply. Ask before opening a link whose address carries text, and show the whole address.
- Take up a changed email at sign-in only when the sign-in server verified it. An address another account already holds no longer stops the sign-in.
- New Keycloak realms pause after repeated wrong passwords, ask for 12 characters and let only admins change an email. The sample proxy opens Keycloak's own console only to the addresses you list.
- Fix Admin → People on Keycloak 26.8.2 and later, which refused the app's service account. New realms work at once; an older realm needs `upgrade-keycloak`.
- Move the Compose Keycloak to 26.8.4, which includes its own security fixes. Add `./startup.sh upgrade-keycloak`, which replaces only Keycloak and then updates its realm.
- Add `BACKEND_MEMORY_LIMIT` for the backend container.

## [2.28.0] — 2026-12-26

[Upgrade and rollback notes](docs/Release_notes/RELEASE_NOTES_v2.28.0.md)

- Read or listen alongside Python exercises with Learn and Code. Use a themed editor, switch between working copies and format code locally.
- Select JSON, CSV, BIN and RAW data, including shared fixtures. Run a test against the current module, request local hints and compare with a solution on request.
- Save and resume project drafts on this browser by choice. Mark exercises complete and recover older versions as text.
- Replay a recorded run, inspect local variables, revisit loop lines and explore individual bytes of selected binary files.

## [2.27.1] — 2026-12-26

[Upgrade and rollback notes](docs/Release_notes/RELEASE_NOTES_v2.27.1.md)

- Open the Python playground from the welcome screen, Library, project tabs or a Python file row. The Reader also accepts local `.py` files and opens an editable copy with **Run Python**. Execution still requires a separate click in the editor.

## [2.27.0] — 2026-12-26

[Upgrade and rollback notes](docs/Release_notes/RELEASE_NOTES_v2.27.0.md)

- Run small trusted Python exercises in a temporary browser workspace from project preview. Select helper modules explicitly and reset without changing the project.
- Save the interpreter for offline single-file runs in an open tab.
- Review an editable error question before opening a new chat. This experimental playground has no hard memory limit.

## [2.26.0] — 2026-12-25

[Upgrade and rollback notes](docs/Release_notes/RELEASE_NOTES_v2.26.0.md) · Note your page in local files before updating.

- Retry an interrupted Library position save while the document is open. A newer save on another device stays protected.
- Local files with the same name and different contents now resume separately. Older filename-only positions are skipped.
- Pausing narration now sends pending Library progress immediately so another device can resume sooner.

- Clear an expired sleep timer when a frozen tab resumes while still hidden.

- Choose Black Forest, Polar Bear or a combination in Settings → Appearance. Classic stays the default. The optional forest only appears on the welcome screen.
- Try the static two-project walkthrough at `/showcase/index.html` without an account or model.

## [2.25.0] — 2026-12-25

[Release notes and upgrade checks](docs/Release_notes/RELEASE_NOTES_v2.25.0.md)

- Save private Library positions by account and document with migration 047. Reject stale writes and restore the saved sentence when switching documents.
- Add system Play and Pause, a sleep timer and opt-in offline audio for selected pages in the current tab.
- Label source pages by how they contributed to an answer and offer an editable project briefing prompt.
- Count tool definitions when trimming conversation history to leave room for the reply.

- Project search recognizes full paths, unique filenames and multi-word titles in folders. Explicit file filters still take precedence on follow-up searches.
- Page links accept unique short filenames. A bare page stays unlinked when several documents contributed evidence. Supported browsers highlight a unique, exact quotation immediately before a page citation.

## [2.24.0] — 2026-12-24

[Release notes and upgrade checks](docs/Release_notes/RELEASE_NOTES_v2.24.0.md)

### Projects and chat scope

- Check the upload limit before hashing and reuse hashes when changing file types. A late storage failure preserves a successful concurrent upload.

- Upload a folder into a project and keep its paths. Files at different paths keep separate histories even when their contents match. Upload the same folder again to update it by path, and move a document with its history by renaming it to a full path. Migration 044 adds `project_documents.relative_path`.
- Choose folders or files within selected projects in Chat. The selection is sent with each turn and isn't saved with the chat.
- Accept supported source and configuration files as text in projects. Keep PNG, JPEG, WebP, `.raw` and `.bin` files as download-only attachments unless identical content is also uploaded as a readable document.
- Choose which file types to upload. When a pick mixes types, a switch for each one, with its count, comes before the list, so a folder with too many files can be narrowed without picking it again. Files of a type you turn off never leave the browser, not even their names. The choice is remembered in this browser.
- Upload a file even when the same bytes are already stored as a download-only file, in any project. The document type wins: the other copy keeps its name and becomes readable and searchable.
- Browse a project's **Documents** by folder, start a **New folder**, list all files at once, or search inside the indexed text.
- Open a project's Markdown file with its relative links and pictures working.
- Show each project once in **Library → Projects** and file it into groups with **Groups** and **Confirm groups**.

### Admin console

- Review **Operations → Activity log** for account, permission, budget and settings changes, and project access changes made by an admin. Migration 043 stores IDs and changed values, not names or document content.
- Confirm permission changes in **People** before they apply. Only changed permissions are written. **Manage** shows a person's memberships, recent changes, sole-owner projects and a deletion preview.
- See previous and proposed values above **Save** in settings sections.
- Changes to the media generation settings appear in the Activity log and the audit log.
- See totals on **Overview**, search **Projects**, and confirm before giving yourself Owner of a project.

### Learning memory

- Preserve numeric signs and units when marking Local edits. If only one part of compaction succeeds, keep its result and report the partial outcome.

- **Privacy fix:** notes learned in a chat on a self-hosted model are no longer sent to cloud models in later chats. Each such note is marked **Local** and left out of cloud turns, the remember tool's replies, cloud reviews and cloud Compact. A chat switched from a local to a cloud model rebuilds its memory snapshot, and is reviewed only by a self-hosted model while its last eight messages include one from a self-hosted model. Migration 046 adds per-note marks. Existing cards flagged local get every note marked, and people can release a note with **Allow in cloud chats**.
- When the assistant changes a note, the old wording is no longer sent to a different model that takes over the chat. The model that wrote the reply still gets its own call back unchanged, so its prefix cache is unaffected.
- **Compact** no longer holds a database connection while it waits for the helper model, which could have stalled the whole server when several ran at once. A person can have one Compact running at a time.
- Memory cards show the project's or profile's name instead of an 8-character id, and never the current name of a project you've left. Settings says which assistants use your notes, or that none does yet.
- The assistant can update a note in place instead of adding another.
- Pin notes so a full card keeps them. Notes pushed out move to **Inactive notes**, which are never sent to a model, where you can restore, swap or delete them.
- Compact repeated notes with the helper model. Local notes and other notes are compacted separately, and Local notes only by a self-hosted helper. Compact and the background review save nothing if the card changed while the helper worked.
- Six `USER_MEMORY_*` settings bound notes per card. Migration 045 adds pinned and inactive notes. See [Learning memory](docs/DEPLOYMENT.md#learning-memory) and [the user guide](docs/USER_GUIDE.md#what-the-assistant-remembers-about-you).

### Upgrading

- Migration 046 marks every note on cards already flagged `local_only` as Local, because 045 didn't record which notes came from a self-hosted model. Its manual Down drops the per-note marks.
- Don't run a build from before 046 against an upgraded database where people use cloud models: it sends every note, Local ones included, to cloud models. Restore the pre-upgrade backup to downgrade. See [Maintenance](docs/MAINTENANCE.md#rolling-back).
- Reload Settings tabs left open across the upgrade: an old tab saves without the Local marks, so a note edited there loses its mark.
- Migrations 043 and 044 have no Down block. Once a file is current at two paths, 044's older unique key can't be rebuilt without dropping rows. Take a backup first and restore it to downgrade. See [Maintenance](docs/MAINTENANCE.md#rolling-back).

## [2.23.0] - 2026-12-19

- File a project in multiple personal groups and select projects or groups together in chat.
- Preserve existing filings with migration 042. Restore the pre-upgrade backup before downgrading.
- Improve named-file retrieval and Markdown page links. Report evidence coverage in two-page evaluations.
- Trim older input earlier in long conversations without changing the stored chat.

## [2.22.0] - 2026-12-18

- Organize projects into personal groups in Library and Reader. Migration 041 stores groups and assignments.
- Draft group and project descriptions from filenames and existing metadata using the configured helper.
- Warn when a citation opens a fallback page.
- Update the Compose Keycloak image to 26.8.3.

## [2.21.0] - 2026-12-13

- Resume paused Kokoro document playback in the middle of a sentence.
- Improve quickstart guidance and wait for sign-in before fetching chat models.
- Add Linux startup diagnostics, a two-reader benchmark and a disposable recovery drill.
- Verify backup checksums and package release assets from tagged sources.
- Check Chromium playback, accessibility and source navigation in CI.

See the [upgrade notes](docs/Release_notes/RELEASE_NOTES_v2.21.0.md).

## [2.20.0] - 2026-12-13

### Chat, media and voice

- Continue generating text after leaving a chat or closing a tab. Stop a specific reply, continue from partial text, or retry the latest failed turn with its original files.
- Show tool activity and available thinking in reply order. Preview direct media links on request, show saved document pictures and optionally find media through SearXNG.
- Add background image, audio and video generation with approval, profile controls, provider configuration and per-user limits. Migration 040 stores jobs and files in PostgreSQL. Generation starts disabled.
- Match Talk replies to the speaker's language, reinforce Sinhala and Tamil transcripts, and guide profile authors. Verified calls now introduce the assistant before verification and greet callers by first name when available.
- Update frontend and backend dependencies.

### Steering and background search

- Queue one text follow-up or redirect a reply. Ask for clarification while finishing independent calls.
- Let interactive text chat work during slow web searches. Keep approvals, tool results and usage accounting attached to the turn.

See the [upgrade notes](docs/Release_notes/RELEASE_NOTES_v2.20.0.md).

## [2.19.0] - 2026-12-13

- Reduce repeated work when many Library or project files share the same name. Existing numbered filenames keep their names.
- Restore retained snapshot files together and optionally remove the oldest eligible version at a configured limit. Migration 039 leaves automatic removal off.
- Chrome extension 0.3.1 stops previous playback across tabs and cancels pending audio requests on Stop or Close.

## [2.18.0] - 2026-12-12

- Chrome extension 0.3.0 adds a responsive player, light and dark themes, grouped voices, pause during loading, bounded playback memory and server-specific token handling.

- Search long project selectors, distinguish duplicate names and avoid reloading personal files on every indexing poll.
- Choose **All library documents** in Chat to search visible indexed documents across projects, uploads and shares.
- Rename a current project file, compare extracted version text and submit a library file for review.
- Record named project snapshots and set optional storage and version limits. Migration 038 adds the tables. Existing projects start with unlimited storage, unlimited versions and optional review.

## [2.17.1] - 2026-12-12

### Added

- Choose a project and then a document from **From Library** on Reader home.
- Search by filename, chat title or PDF chapter title in lists with more than eight entries.

### Changed

- Moved chat inference settings to the server. Personal context, keep-alive, thinking and reply-length overrides are ignored. [Upgrade guidance for shared models](docs/DEPLOYMENT.md#context-sizes-windows-and-the-models-section).
- Let the helper reuse a running self-hosted Ollama context within the server limit when no size is configured.
- Kept navigation, notifications and account controls in consistent positions when changing views. Reader actions move into **More actions** below 1280 px.
- Updated the browser, Apple touch and Keycloak sign-in icons to the sound-wave book design.

## [2.17.0] - 2026-12-12

### Changed

- Redesigned the reader, chat, library, onboarding and admin console for desktop and narrow screens.
- Added reading preferences, narration tracking, compact page controls and accessible voice playback pause. Improved citations and Talk feedback.
- Matched Keycloak sign-in and account pages to the app. Fresh imports give the demo user self-service profile access. [Existing realm setup](docs/DEPLOYMENT.md#natural-reader-sign-in-and-account-theme).

## [2.16.0] - 2026-12-08

### Added

- **Adaptive assistant profiles with 4 task modes (`librarian`, `guide`, `analyst`, `open`), web search policies, and optional per-user learning memory (migrations 035–037).**
  - **4 task modes:** Profiles are no longer locked into describing a book's metadata. Admins can choose **Librarian** (strict document-grounded lookup), **Guide** (teach, explain, and work through concepts from documents with examples), **Analyst** (compare, synthesize, and check across documents), or **Open** (general assistant with optional document grounding) in **Admin → Assistant profiles** and the AI character drafter. The built-in **The Librarian** stays locked plain.
  - **Per-profile controls:** Each profile can set its web search policy (`ask`, `auto`, `off`), recommended default model, tool-round budget, and whether adaptive personalization is enabled. Non-librarian modes can read up to 6 pages per `read_document_pages` call (char-budgeted) and see compact `<doc_outline>` maps plus the new `document_outline` tool.
  - **Cloud Privacy Envelope (`server/chat/privacy.py`):** Sticky local-only privacy enforcement. When a session carries sensitive document content (`real_values`), cloud models, cloud web search, and cloud reader models are blocked or clamped to local execution — enforced structurally in the orchestrator rather than by prompt instructions alone.
  - **Two-tier hot/cold tool history (`tool_exchanges`, migration 036):** Recent tool calls stay hot in full detail while older rounds compact cleanly, preserving KV prefix caching and preventing context bloat across multi-step sessions. A shared `EvidencePool` deduplicates page reads and search hits across rounds (ready for future parallel 4-mode multi-agent workers).
  - **Adaptive user memory (migration 037):** Opt-in personalization that learns a user's goals, pace, and preferences over conversations via `remember_about_user` and session consolidation, pinned per session in `<user_context>` to keep KV cache hits high. Users can toggle personalization and view, edit, or delete their memories under **Settings → Chat → Personalization & learning memory**.
- **Log step timings: a live debug switch in Admin → Deployment (off by
  default).** While it is on, the backend log gets INFO lines starting with
  `timing` that say where a chat or phone turn spent its time: the context
  build and search, the model's first output and each step, each tool, the
  total, and for a call the moments after the caller stopped speaking. A
  search or tool that failed is marked failed, so a fast failure doesn't read
  as a fast answer. Whole milliseconds, ids and the model's name only, never
  message text. No restart: a chat follows it from the next message; a call
  reads it once, when it hangs up, and then logs all of that call's turns, so
  keep it on until the call has hung up.

### Fixed

- **The admin console no longer says "You have unsaved changes" after the save has landed.** Leaving a section while its save was still running (a new phone line takes seconds to save) asked about the unsaved changes, and the question stayed up after the save finished. It now goes away by itself once nothing is unsaved, and you stay where you are.
- **A new phone line opened before the voice list arrived saves with a voice.**
  It used to get no voice and the save was refused ("Voice: String should have
  at least 1 character"). The line now takes its engine's first voice when the
  list arrives, and if the list never does, Save stays off and says why.
- **Updated `minimatch` to `11.0.10`** (`package-lock.json`).

## [2.15.0] - 2026-12-07

### Added

- **`TTS_LANES`: several Kokoro renders at once, for machines with cores to
  spare (default 1, unchanged).** Each lane is its own Kokoro session, about
  370 MB of RAM, rendering one thing at a time. With more than one lane,
  several readers, phone callers, extension pages and audiobook exports are
  served together instead of one after another. A single render is no
  faster.
  - Measured on 24 cores / 32 threads at 6 threads a lane: 2 lanes give 1.37x
    the throughput, 3 lanes 1.59x, 4 lanes 1.73x.
  - Keep `TTS_LANES × TTS_CPU_THREADS` well under the CPU threads, since
    Whisper and a local model share them; the server warns at start when it's
    over. On 8 cores or fewer, keep 1.
  - espeak-ng (the phonemizer) still runs one at a time, because it keeps
    global state: unlocked, 12 threads mixed words between sentences.
  - Checked with the real model: 3 lanes gave audio bit-identical to one at a
    time (6 voices, 5 languages); 30 requests at once raised no errors.
  - Lanes are handed out first come, first served, and a cancelled render
    keeps its lane until Kokoro returns.
- **Rich Markdown: coloured code, diffs, callouts and diagrams.** In chat
  replies, the Markdown reader and a PDF's Markdown view, code fences are coloured
  by language in light and dark, with a language label and a Copy button; `diff`
  and `patch` fences are coloured per line; `> [!NOTE]`, `TIP`, `IMPORTANT`,
  `WARNING` and `CAUTION` draw as boxed callouts (read aloud as "Warning: ..."
  rather than "[!WARNING]"); and inline `code` is a pill again. ` ```mermaid `
  fences draw as diagrams, with Show source and Open full size. Mermaid runs in a
  sandboxed frame (`/mermaid/frame-<hash>.html`, no network, no access to the app) and
  its drawing reaches the page only as a picture. A diagram that fails shows its
  source and the error, and in chat a Fix diagram button asks the model to correct
  it. The chat agent is told how to write diagrams that draw (not in Talk or phone
  calls). Admin → Deployment (or `DIAGRAM_HTML_LABELS`) chooses plain or HTML
  diagram labels; HTML labels may not show on iPhone or in Safari. Samples:
  `docs/samples/rich-markdown-sample.md` and the attack set
  `docs/samples/hostile-mermaid.md`; `scripts/diagram-check/` measures how often
  a model's diagrams parse. Every file under `/mermaid/` is named for its content
  or version, so no proxy cache rule is needed;
  `docs/sample_configs/chat.example.com.sample` shows an optional gzip and
  long-cache block.
- **Phone lines: ring a number and talk to an assistant that knows a
  project, open to anyone or to members only.** A call is the same conversation
  as Talk (listen, think, speak, and a caller who talks over the answer cuts it
  in), run on the server over Asterisk's AudioSocket. Who does what, and where:
  - **Admin → Phone lines → New line:** an admin sets a line's name,
    **Extension**, **Managers**, model, voice, welcome message, limits and daily
    tokens, pastes the three dialplan lines the console shows into Asterisk, and
    watches every line's calls under Admin → Calls. A new line has no project
    and can't be switched on yet.
  - **Profile menu → Phone lines:** a line's managers edit its welcome, voice,
    longest call and calls at once, hear the welcome, switch the line on or
    off, and read its calls.
  - **A project's Phone tab:** any maintainer or owner of the project sees it
    and can change the assistant profile and **Who may call**, or take the
    project off its line. Putting a project on a line also needs the person to
    manage that line while it is free; they pick the profile and **Who may
    call** (**Verified users only**, preselected, or **Anyone**, which shows a
    warning).
  - **Settings → Phone:** each person sees their six-digit **phone id** and
    sets, changes or removes a 4 to 8 digit **PIN**.
  - **On the phone:** a caller on a members-only line keys their phone id and
    `#`, then their PIN and `#`. The assistant then answers as that person:
    only what they may read in the project, counted against their own token
    budget. The call is saved in their own chat list as "Phone call · <line
    name>", where they can open it and keep typing. A wrong id, wrong PIN,
    locked id, non-member or spent budget all hear the same "That didn't
    match". Notifications (the bell) go out in three cases only: to the
    person when their id locks; to the admins when a line's keypad pauses;
    and to the person when their PIN was right but the call couldn't start
    (account off, no chat access, not a member, budget spent), once per call,
    naming the reason. A plain wrong PIN or unknown id notifies nobody.
    Three tries a call; five wrong PINs lock an id for 15 minutes; twenty on one
    line pause its keypad for 10 minutes.
  - **Keys** arrive as AudioSocket key events (softphones) or as tones in the
    audio (analog handsets), whichever the PBX sends. Keep the PBX's DTMF
    logging off: its logs can hold PINs. With the `Dial(AudioSocket/...)` form,
    end it with `/c(slin)`.
  - **Calls:** an anyone call's transcript shows to an admin, a maintainer or
    owner of its project, or a line manager who is a member of that project (a
    manager who isn't sees the row only); a members-only call shows its row
    only, because its words are the caller's own chat.
  - **Upgrading:** every existing line becomes "Anyone" and keeps answering as
    before, with no extension and no managers: an admin fills those in under
    Admin → Phone lines. Setting up members-only lines and PINs is done in the
    app; what is not done in the app is the Asterisk
    configuration (the console shows it but never changes it) and the
    `PHONE_*` settings in the server's environment.
  English only; the listener is off until `PHONE_AUDIOSOCKET_LISTEN` is set, only
  the peers in `PHONE_AUDIOSOCKET_ALLOW` may connect, and the knobs are
  `PHONE_PBX_ADDRESS`, `PHONE_MAX_CALLS`, `PHONE_IDLE_S`, `PHONE_MAX_UTTERANCE_S`
  and `PHONE_MODEL_KEEP_ALIVE`. The backend's log has one audio-statistics line per
  call, and a warning when audio arrives at half rate (a missing `/c(slin)`).
  `scripts/phone_fake_pbx.py` calls a line the way Asterisk does, and with
  `--keys` presses the keys as events or as tones, for trying a setup without a
  phone system. Tried on real calls through Asterisk. See
  [`docs/PHONE_LINES.md`](docs/PHONE_LINES.md).
- **Google's Chirp 3 HD voices can read the chat and Talk.** A third choice
  under Admin → Chat options → Voice for the chat and Talk, beside Kokoro and
  Gemini-TTS (`CHAT_VOICE=chirp` for a deployment). Chirp makes a sentence in
  0.6–0.8 s, where Gemini-TTS takes 2.3 s or more, and it was the slowest step
  of an all-Google call in the call benchmark. It has the same 30 voice names,
  so the admin's voice and each person's Reply voice carry over. Chirp has no
  Sinhala voice: a Sinhala sentence is read by Gemini-TTS when a Gemini model
  is set, and otherwise the person is told there is no Sinhala voice and the
  Overview warns. Text that mixes languages, such as the Hear it sample, is
  spoken a language at a time.
- **The English accent of Google's voices can be chosen.** American, British,
  Indian or Australian, for Gemini-TTS and Chirp alike: the admin picks the
  default beside Google's voice in the console (until then
  `GOOGLE_TTS_LANGUAGE`, else American), and each person can pick their own
  under Settings → Chat → Reply accent. Sinhala and Tamil sentences are read
  as before.
- **Admin → Calls shows every phone line's calls, and a call in progress as it
  happens.** A new Calls section lists the calls of all lines, newest first, 25
  at a time (More loads the next 25, up to the newest 200), with the line's name, start, length, end
  reason, turns and slowest first sound; Transcript opens one. The list and an
  open transcript read again about every 2 seconds while a call on screen is in
  progress and about every 10 seconds otherwise, only while the tab is visible.
  A call in progress shows no turn count or timings until it ends.
  A call's transcript now shows each turn's timing beside its own messages (the
  caller's line with when they stopped speaking, the reply with its first sound
  and when it was heard, a misheard clip as "Not heard at m:ss"), matched by
  message id; calls recorded before this keep the old list of timings.
  Refresh reads "Refreshing…" while it works and then "Updated hh:mm:ss"; the
  line editor's list gets the same. New API: `GET /v1/admin/phone/calls`
  (admin only, paged by a cursor).

### Changed

- **A phone call no longer says "Still checking. Thanks for waiting."** The
  "Let me check." / "One moment." filler stays. `PHONE_CHECKING_S` is gone: a
  value left in `.env` is ignored. A line's stored "Still checking" recording is
  ignored too; nothing needs to be re-saved.

### Fixed

- **A reply of nothing but `<|tool_response>` is no longer shown, saved or
  spoken.** After a tool result, `gemma4` at its default sampling sometimes
  ends its turn with its own control token as the whole reply (about 3 in 40
  such steps in a test; none at temperature 0.7). A reply made only of such
  tokens (`<|name>`, `<|name|>`, `<name|>`) is now dropped and the step asked
  again with the same messages, once per turn; if that happens again, the step
  adds nothing to the reply and the web chat shows "The model sent no answer".
  Dropped steps are counted against the budget. The backend logs a warning
  naming the token, never the conversation. Text that merely starts with `<`
  is held only until it can't be such a token (`<b>` goes at once), and a
  token inside an answer is left alone. Web chat, Talk and phone calls alike.
- **A batch of sentences no longer keeps everyone else waiting for Kokoro.**
  `/v1/batch_synthesize`, used by the browser extension (30 sentences a
  request) and the audiobook export, held Kokoro until its last sentence:
  about a minute for 30 sentences on CPU. Meanwhile the reader's sentences
  timed out (15 s) and a phone caller heard silence. It now takes Kokoro one
  sentence at a time, so a request that arrives mid-batch is rendered after
  the current sentence. The export still runs, and a batch takes longer
  only while others are also reading.
- **The browser extension starts speaking within seconds, and reads pages the
  way a listener needs them.** Reading starts with a chunk of about 100
  characters. Each next chunk holds up to twice the characters of the one
  before it (at most 3,000), since Kokoro renders about 5x faster than speech
  plays, at any speed. The first sound used to wait for 30 sentences.
  Modelled from measured render speed on real pages (not timed with audio):
  MDN about 37 s → 3 s, a GitHub README 108 s → 1.5 s, with no silence
  between chunks. A long selection is now chunked too, not sent as one
  request.
  "Read whole page aloud" announces a highlighted code block ("A code block,
  12 lines.") or a Mermaid diagram ("A diagram.") instead of reading its
  source. A plain `<pre>` (a man page, an RFC) is still read as prose. It
  reads a data table as its column names, then one row at a time (hidden rows
  skipped), and reads list items and headings separately. It skips toolbar
  buttons, hidden text, icons and scripts, but reads FAQ buttons in headings
  and the page behind an open cookie dialog. A plain-text file is still read
  as prose.
- **Read-aloud no longer stalls on a Markdown table.** A whole table was read
  as one "sentence" (1,288 characters in one document), which Kokoro can't
  render within the reader's 15 s request timeout. Three retries of the same
  text failed the same way, then the reader switched to the browser's voice.
  A table is now read as its column names, then one row at a time. A code
  block is announced ("A code block, 12 lines.") and a Mermaid or other diagram
  ("A diagram.") instead of read, including inside lists, where code was
  previously read aloud. List items are spoken apart instead of glued
  together. Page breaks and the server's citation pages don't move. A reading
  position saved before this change, on a page with a table, list or code
  block, resumes on the right page but may start a few sentences off. "Ask
  about this page" now gets tables row by row and list items apart. A code
  block inside a list reaches it as its announcement, not its glued-in text.
- **A phone line now looks up its documents for every question.** Before,
  after the first exchange of a call it often offered to look something up
  ("Would you like me to check?") instead of doing it, or answered from a
  heading in the project's list of documents: in one test call it gave no
  fact from its document in 10 turns. Now the app searches the line's project
  with the caller's words before the model answers, and hands it what it
  finds; when that search keeps nothing (a "Yeah, sure."), the model is asked
  to look the answer up itself in this turn. That request is never stored. A
  question that finds passages costs about 3 seconds more before the first
  word on a CPU-only machine, and the caller hears the filler phrase while the
  model reads them. `CHAT_PREFETCH=off` turns the search off for phone lines
  too; in the chat, `auto` is unchanged. See
  [`docs/PHONE_LINES.md`](docs/PHONE_LINES.md#how-a-line-finds-its-answers).
- **A phone call's first answer comes much sooner.** The first question of a call
  whose prompt the model hadn't read yet (the first call after the model loads, or
  the first of the day) waited while it read the line's whole prompt: about 2,150
  tokens, 25 to 32 seconds on a CPU-only machine. Now a call offers the model only
  the document search and the clock. The page-reading and extraction tools,
  which a caller never needs, took 586 of those tokens, about 640 with the
  rules' sentences about them (the outline tool is dropped too). And the
  line's prompt is read while the welcome plays, so the first answer reads only
  the caller's words and the search. Measured with the question sent 9 seconds
  into the call, the model's first words came 9 to 11 seconds after it, instead of
  25 to 32. The read is thrown away and charges no budget; it follows
  `PHONE_MODEL_KEEP_ALIVE` (`0` turns it off), and only a model on an Ollama you
  host gets one. The chat and Talk are unchanged. See
  [`docs/PHONE_LINES.md`](docs/PHONE_LINES.md#a-calls-first-answer).
- **A phone line's first answer no longer waits for its model to load.** Ollama
  unloads a model after 5 idle minutes, and phone turns asked it to keep none,
  so the first caller after a quiet spell waited for the model to load again
  (about 30 s for gemma4:e4b on a CPU-only machine). Now the model is
  loaded when the phone listener starts and kept loaded while the line is on:
  the app asks Ollama again every 2 minutes, each call asks as it connects
  (without waiting), and every turn of a call carries the same keep-alive. The
  request loads the model without generating anything, with the same context
  size as the call's turns, so the first answer never reloads it. The cost is
  the model's memory while a line is on (about 2 GB for gemma4:e4b).
  `PHONE_MODEL_KEEP_ALIVE` (default 15 minutes, capped by
  `INFERENCE_KEEP_ALIVE_MAX`) is how long it stays after the line is off; `0`
  turns this off and restores the old behaviour exactly, and a cap of 0 keeps
  nothing. Only a model on an Ollama you host is loaded: Gemini, OpenAI-compatible
  APIs, Ollama cloud models (`-cloud`, `:cloud`) and ollama.com get no request.
  It doesn't fight for memory: a model someone loaded at another context size
  is left alone; while a call lasts, a model that isn't in memory is loaded
  only if a live call uses it (models already loaded keep being refreshed); and
  if the lines' models don't fit in memory together, the one pushed out by the
  other is no longer refreshed (its calls load it as they connect) until the
  backend restarts. See
  [`docs/PHONE_LINES.md`](docs/PHONE_LINES.md#the-lines-model-stays-loaded).
- **Most file names, web addresses and underscores are read the way they're
  written.** Chat read-aloud, Talk and phone calls say "dot" in file names and
  web addresses (`Architecture.md` is "Architecture dot md", `example.com` is
  "example dot com"), where a voice used to read the dot as the end of a
  sentence. Each underscore inside a word is said as "underscore"
  (`room_number` is "room underscore number"), and is no longer taken as
  emphasis when there are two of them. Abbreviations, decimals, version
  numbers and degrees (`e.g.`, `3.5`, `v2.3.0`, `B.Com`) keep their dots, and
  so do some less usual names, for example `.env` (nothing before the dot),
  `archive.7z` (an extension that starts with a digit), `notes.markdown` (one
  longer than five letters), `photo.HEIC` (in capitals, and not a common one)
  and `X.COM` (one letter before the dot). Documents read aloud in the reader,
  and pages read by the Chrome extension, don't get these rules yet.
- **Cloud requests reuse their connections.** Every request to Google's
  speech-to-text and Gemini-TTS opened a new connection, and so did nearly
  every chat model request: TCP and TLS set-up (about 0.1 s from Colombo to
  Google) and a slow start on each, about 0.65 s of every all-Google Talk
  round (72 of 73 requests in the call benchmark). Three causes: Google's
  speech and voice made a client per request (they now share one), each chat
  provider stopped reading a stream at its end marker so the connection was
  closed unfinished (it now reads the end of the body, for at most 0.5 s),
  and httpx closed idle connections after 5 s, shorter than a caller's turn
  (now 60 s, for every cloud client). The OpenAI-compatible speech engine
  shares one kept-open client too.
- **Next page, Previous page and typing a page number start the new page from
  its beginning.** By button, by key, from the phone's bottom bar or by typing
  a number, they used to keep the old sentence position, so the new page could
  open at "49 / 56" and Play could silently skip the page you chose.
- **Opening a document over plain HTTP no longer throws an error in the
  background.** Indexing from the reader there now says it needs https and
  points to a project's Documents tab (Upload files).
- **Attaching a text file in chat over plain HTTP no longer fails.**
- **A diagram whose renderer doesn't start now says "If the app was just
  updated, reload the page."**

## [2.14.0] - 2026-11-17

### Added

- **The Librarian, a profile that is always there.** The app's own careful
  document assistant is now a built-in profile beside the admin's: it can be
  renamed, described, moved and made the default, never deleted or turned off.
  Migration 031 adds the column; the server adds the row at start, last in the
  list, without moving the default (on an empty library it is the default).
- **Choose who answers where you chat.** A chip beside the message box,
  "Talking to: …", names the profile in the chat, the chat beside the page and
  Talk, and opens the list; a new chat offers the profiles as cards. The
  sidebar's Profile picker is gone. The list is read again when a chat opens.
- **Characters with a backstory.** A profile has a **Backstory** (up to 6,000
  characters) beside its **Rules**; the model gets it after the house rules,
  labelled as the character's own life and never a source of facts. Migration
  032 adds the column.
- **Generate writes a whole character** from up to 6,000 characters of notes:
  name, description, backstory and rules, by the helper or any chat model you
  pick (a cloud one is marked: the notes leave the machine). **✦ Generate**
  writes the description from the profile, and **Try it** asks the unsaved
  profile one question with a model you pick. New routes:
  `POST /v1/admin/assistant/describe` and `/sample`; `/draft` takes `model` and
  returns `name`, `description`, `backstory` and `text`.
- **A character can't override the document steps.** A profile with text of
  its own is followed, in a chat that can read documents, by "Whatever your
  role, an answer from the documents follows the steps below and cites its
  pages."
- **The document evaluation can answer as a character.** `scripts/eval_doc_qa.py --character FILE` takes a
  file in Generate's four-part format and asks every question as that profile, so a character can be
  checked against the document before it goes live; `server/evals/fixtures/characters/seeya.md` is a
  storyteller with a full-length backstory. Each answer now shows the delay before its first word too.
- **Talk shows where each round's wait went.** Under **What it heard**, every round now has a line a stage:
  **Heard** (the speech engine's own seconds, where it runs, and the upload and wait around it), **Model** (first
  word, whole reply, words a second) and **Voice** (who spoke, the engine's own seconds, the network, how many
  sentences and the slowest), with the slowest stage marked. **Copy numbers** carries all of it. The transcription
  and chat-voice replies gain `engine_seconds` and `where`; the voice reply also says `engine`.
- **`docs/MAINTENANCE.md`, the jobs on a running server:** is it healthy,
  surviving reboots, applying a `.env` change, backup and restore with a
  nightly job, upgrading, rolling back, rotating secrets and freeing disk
  space. Backup and restore and rotating the Keycloak secrets moved there
  from DEPLOYMENT.md, whose old headings point to them.

### Fixed

- **A newer Google key (`AQ.…`) is now hidden in provider errors,** like the
  older `AIza…` keys. A Gemini error that echoed one back showed it whole.
- **A project's page on a phone.** Below about 420 px its buttons squeezed the
  project's name and the **Projects** link to nothing, and **Delete project** ran
  off the screen. The buttons now go below the name and wrap.
- **Docs: after changing `.env`, run `./startup.sh rebuild`.** DEPLOYMENT.md said
  a restart would do after changing the Keycloak secrets. It doesn't: the backend
  container reads `.env` only when it is created, so `podman restart` and
  `./startup.sh start` keep the old values. The backend's own warning about a published
  secret said "restart" too; it now says `./startup.sh rebuild`.

## [2.13.0] - 2026-11-16

### Added

- **Several assistant profiles, picked per chat.** In **Admin → Chat →
  Assistant**, admins write house rules that apply to every chat and named
  profiles on top, one of them the default. People pick a profile in the chat
  sidebar, under Model; each chat keeps the profile it used. Profiles can be
  turned off, reordered and deleted; a deleted profile's chats move to the
  default and say so.
  - Profile text may use `{{date}}`, `{{app}}` and `{{profile}}`.
  - Migration 030 turns a profile saved before into one named "Assistant", the
    default, so every chat reads what it read before.
  - `CHAT_ASSISTANT_PROFILE_FILE` now applies only while there are no profiles.
  - `GET/PUT /v1/admin/assistant` are replaced by `/v1/admin/assistant/profiles`,
    `/house-rules` and `/preview`; people read `/v1/chat/profiles` (names and
    descriptions only).
- **Name the app.** `APP_NAME`, `APP_TAGLINE` and `APP_COPYRIGHT` in `.env` set
  what the app is called in chat, on the sign-in screen and on the browser
  tab. The sign-in screen and Settings now end with one line: the name, the
  release number and the copyright, if set. Unset, everything reads as before.
  The read-aloud extension and the Keycloak sign-in page keep their own names.
- **A first draft of the assistant profile.** In **Admin → Chat → Assistant**,
  describe the assistant you want and press **Generate**: the helper model
  writes a draft into the editor. Nothing is saved until you press Save, and
  unsaved text is replaced only after a confirm. Without a helper model the
  screen says where to choose one.
- **Chats named from their first exchange.** With a helper model set up, a new
  chat gets a short title a few seconds after its first reply. It replaces the
  first message cut to 60 characters, and the sidebar updates without a reload.
  - A title you typed is never replaced, nor are chats named before this
    version.
  - **✦ Generate title**, beside Rename, asks again from the conversation so
    far.
  - A cloud helper never reads a chat that runs on a local model.
  - A reply that saw a file's real values is never sent to the helper.
  - A chat that starts with a file and no words is titled from the file's
    name and the reply.
  - Migration 029 records who wrote each title.

- **PDF and Markdown side by side.** A converted PDF's toolbar switch is now
  **PDF | Both | MD**. **Both** shows the PDF page on the left and its Markdown
  on the right, each scrolling on its own, and keeps them on the same page:
  turning the PDF page scrolls the Markdown to that page, and scrolling the
  Markdown turns the PDF page. A phone has no room for two columns, so it keeps
  **PDF** and **MD**.
- **Tags and descriptions written by a helper model.** An admin names one
  small model in **Admin → Models → Helper model** (or `HELPER_MODEL`; off by
  default). Each indexed document then gets up to five tags and a one-line
  description, written after indexing, one document at a time and only while
  nothing waits to be indexed. The model reads a sample of at most 6,000
  characters, whatever the document's size, and is shown the tags already used
  in the project. What it writes belongs to that project (or to that person's
  library copy): a file held by two projects is described for each, and
  neither project's tags reach the other. On a project's Documents tab they show under each name: a tag
  filters the list, a filter box matches names, tags and descriptions,
  Contributors type the project's own words with the pencil, and **Generate** /
  **Write tags for N documents** ask the helper. The bulk upload plan has a
  **Write tags and descriptions** tick, on by default. The Library shows the
  description and the helper's other tags as suggestions to keep. The project
  chat's document list carries the descriptions. Helper calls are counted on the
  Usage page under **Helper**. Measured on a CPU: about 30 s per document with
  `gemma4:e4b`.
- **Upload many files into a project at once.** A project's Documents tab has
  **Upload files** and **Upload folder**, and takes files or a whole folder
  dropped anywhere on it. Before anything is sent, you see what each file will
  become: a new document, the next version of the document with its name,
  unchanged (not sent), the same as an older version (left alone, or restored if
  you choose), or why it can't be sent. **Upload** with nothing touched does the
  usual thing; a name two documents share is never guessed. Uploading the same
  folder again sends only what changed. Files go into the project only, two at a
  time, with progress, **Stop** and **Try again**, and the upload carries on
  while you look at another tab. Scripts get the same rules from one route,
  `POST /v1/projects/{id}/uploads`, one request per file, safe to run again; a
  plan route says what would happen first. New settings: `BULK_UPLOAD_MAX_FILES`
  (200) and `UPLOAD_MIN_FREE_MB` (1024). Before, each file took two screens: open
  it in the reader, then file it from the project.
- **Indexing and conversion wait in a queue, and survive a restart.** Each
  server worker indexes one document at a time and runs one Docling conversion
  at a time, from a queue in the database. Before, every upload, Index, Convert
  and new version started its own job at once in the worker that took the
  request: thirty uploads meant thirty extractions together, a restart forgot
  whatever was waiting, and with several workers two could work on one
  document. A clean stop hands the running job back; after a crash, the job is
  taken over after 10 minutes; a file that stops the server 3 times is marked
  failed and its uploader told; every start queues documents left part-way.
- **"Waiting to index (3 ahead)"** in the reader, the Library and a project's
  Documents tab, with the other states in plain words, the reason on a failed
  one, and **Retry index** on a project's document that nothing is working on.
  The project tab keeps following the queue past 10 minutes.

- **A warning before a model switch hides replies.** A text file sent with its
  real values stays with the model it was agreed for, and so do that model's
  replies. Until now you learned that only after sending, from a note under the
  new model's reply. Picking another model now shows a line above the message
  box that names the file, the model it was agreed for, and how many replies
  the new model won't be sent, and says to switch back to keep them. Nothing
  about what is held back has changed.

### Fixed

- **Chat buttons on touch screens.** A chat's **Rename** and **Delete**
  buttons in the sidebar only ever showed on mouse hover, so on a phone or
  tablet they were invisible but still took taps. They now always show on a
  screen with no hover, at a size a finger can hit, and on keyboard focus.
- **Scrolling long Markdown pages turns the page.** In **MD** view, scrolling through a converted page taller
  than the window never updated the page number. It does now.
- **A project Contributor couldn't resume a document's indexing** unless the
  file was in their own library: Retry index answered "not found". Resuming
  changes no content, so a Contributor or above of a project holding the
  document may now. Re-indexing an indexed document is still its owner's.
- **A new version's failed indexing told nobody.** Its uploader now gets the
  notice, as for any upload.

- **`./startup.sh start` after a code change ran the old code.** On podman it
  built the new image, then restarted the old backend container on the old one:
  podman-compose recreates a container when the compose file changes, not when
  its image does. `start` now compares the two and recreates a stale backend.
- **`./startup.sh rebuild` after a `stop` hung.** `stop` removes every
  container; `rebuild` recreated the backend alone, which waited for a Postgres
  nothing started. It now starts Postgres, SearXNG and Keycloak first when
  Postgres isn't running.
- **CI failed six speech tests** that assumed torch was installed. The tests now
  say so themselves; no product change.

## [2.12.0] - 2026-11-14

**Security: rotate the Keycloak secrets if your realm was created by v2.11.0 or
earlier.** The realm file shipped working client secrets, a seeded admin user's
password and a fixed master admin password. See DEPLOYMENT.md, "Rotating the
Keycloak secrets".

**Notifications for each person.** Migration 026 (`notifications`). Both halves rebuild.

### Security

- **The realm file holds no secrets.** `deploy/keycloak/realm-export.json` now has
  `${PLACEHOLDERS}` that Keycloak fills from `.env` when it first creates the realm
  (`OIDC_CLIENT_SECRET`, `KC_ADMIN_CLIENT_SECRET`, `KC_SEED_USER_PASSWORD`), and
  compose takes the master admin's password from `KC_BOOTSTRAP_ADMIN_PASSWORD`.
  `./startup.sh` and `startup.ps1` generate all four. Anything unset gets a random
  value nobody knows (`deploy/keycloak-entrypoint.sh`). An existing realm is not
  changed by any of this.
- **A deployment still on a published secret is told.** The backend logs an error
  at start naming the variable, and Admin → Deployment shows "set, but to a
  published default: rotate it".
- **Sign-in off (`AUTH_ENABLED=false`) is for the machine itself, even behind a
  proxy.** The check was only that the backend listens on loopback, which it also
  does behind nginx: `./startup.sh` typed with no arguments on a production box
  made every visitor the admin. A request that came through a proxy, or for any
  name but localhost, is now refused (403 `sign_in_off_local_only`), which also
  stops a web page reaching a developer's backend by DNS rebinding. And
  `./startup.sh up` refuses to turn sign-in off when `.env` describes a live
  deployment (`ALLOW_AUTH_OFF=1` overrides).
- **A chat reply never loads a picture.** A Markdown image was fetched as soon as
  it rendered, so a model steered by a planted page or a shared document could
  send text out in its address. It is shown as a link. The nginx sample adds
  `Content-Security-Policy: img-src 'self' data: blob:`, and the Keycloak sample
  shows how to keep `/admin` off the internet.
- **A web page the chat reads is fetched from the address that was checked.** The
  check looked the site's name up, and the connection looked it up again, so a
  name that answered "public" and then "this machine" (DNS rebinding) got
  through. The fetch now connects to the checked address, with the site's own
  name in the request and for its TLS certificate. The check also refuses the
  shared address space 100.64.0.0/10, where Tailscale hosts and carrier NAT live,
  and IPv4 addresses written as IPv6 (`::ffff:127.0.0.1`).
- The name lookup and the page's text extraction no longer run on the event loop,
  where a slow resolver or a 2 MB page froze read-aloud and every open chat stream
  on that worker for seconds.

### Added

- **Google Gemini as a model provider** (`INFERENCE_<NAME>_KIND=gemini`, with a Gemini API
  key). Its chat models join the picker beside Ollama's and any OpenAI-compatible
  server's: streaming, thinking with its summary, tools, pictures and audio. Requests
  say `store: false`, so Google keeps no copy of a conversation. Chat only (not
  embeddings). Written from Google's API reference and walked against a stand-in
  server; **not yet run against Google itself**. DEPLOYMENT.md, "Google Gemini".
- **A bell in the header** with an inbox, never a popup: indexing finished or failed and a
  conversion ready or failed reach the person who asked; a re-embed paused or done,
  rebuilds failing 3 times in a row, and passages the embedding model shortened reach
  every admin. Notices that need action come first and turn the badge amber; notices of
  one kind arriving close together are one row ("5 documents finished indexing"); a
  problem that goes away by itself is marked Resolved; Mark all as read. Read notices are
  kept 30 days, unread 90 (`NOTIFICATIONS_READ_DAYS`, `NOTIFICATIONS_UNREAD_DAYS`).
- `GET /v1/notifications/unread`, `GET /v1/notifications`, `POST /v1/notifications/read`,
  `POST /v1/notifications/read-all`.
- **Backup and restore**, written down and tried on a scratch database:
  DEPLOYMENT.md, "Backup and restore". The realm lives in the app's database, so
  one dump holds both; the uploaded files go with it.

### Changed

- **The image no longer installs the test harness.** pytest, pytest-asyncio, respx and
  python-dotenv moved to `requirements-dev.txt`. To run the tests:
  `pip install -r requirements.txt -r requirements-dev.txt -c constraints.txt`.
  `./startup.sh init` installs the app's list only, so a venv it makes needs that
  line once before the first test run.
- **CI.** `.github/workflows/ci.yml` runs the backend tests (on the pinned
  versions, against a scratch pgvector Postgres), the frontend lint, tests and
  build on every pull request and on every push to `master` and `development`.
  Three tests no longer depend on packages only the Docling build has, and
  `python-dotenv` (now in `requirements-dev.txt`) is listed for the eval scripts' tests.
- Under 360 px wide the reader's header shows the bell instead of the Settings gear;
  Settings stays in the profile menu.
- `docs/ARCHITECTURE.md` no longer says the time tool is gone (v2.10 brought it back).
- **A rebuild installs the versions the tests ran on.** Every line of
  `requirements.txt` has a floor and a ceiling, and the image installs through the
  new `constraints.txt` (exact versions of those packages and everything they bring
  in). Starlette is held at 1.7 or later: 1.0 answered a malformed upload with a
  500.
- **`GET /v1/health` reports the database**: `"database": "ok"` or
  `"unavailable"`. `status` still means the read-aloud model.
- **The test suite refuses the app's own Postgres server.** A bare `pytest` used
  to create and drop databases on port 5433; it now stops with what to set.
  `TEST_DB_ALLOW_APP_SERVER=1` allows it.
- The dev rig's sign-in is `admin-user` with a generated password, which
  `./startup.sh` prints. A rig created earlier keeps `password`.

### Fixed

- A conversion that never ran (the job returned early, or failed and couldn't record
  it) no longer sends "converted and ready" or resolves an earlier failure notice.
- A re-embed stopped because the newly named model was refused now resolves its
  "paused" notice.
- **Show more** in the inbox no longer skips a row or shows one twice when the list
  moved meanwhile (a row was read, a notice arrived). A list that answers after the
  panel was closed and reopened is dropped.
- A failure notice keeps at most 500 characters of the error.
- **Read-aloud stopped silently, with the Pause button still showing**, in three
  cases: after **Skip**; after a page turned by hand while a sentence was being
  read; and at a page with nothing to read (blank, a figure, only a page number),
  where a book hung at "Changing Page…". Skip now goes on to the next sentence, a
  turned page is read from its top, and an empty page is passed over.
- **"Using browser voice" never happened.** With the voice server unreachable,
  Read retried three times and stopped. It now reads with the browser's voice,
  from the start when the server wasn't found and mid-read when it stops
  answering. A retry also repeats the same sentence; it used to move on one.
- **A document could read "Indexed" with no passages, for good.** Deleting its
  converted Markdown while it was being embedded let the old job mark the emptied
  document indexed, and the queued re-index then did nothing. The job now marks
  it indexed only if it is still indexing.
- **One "prompt too long" error switched tools off for a model** for everyone on
  the worker until a restart: the retry without tools fits, which was read as
  "this model rejects tools". Such a reply still goes without tools, but it isn't
  remembered, and any remembered rejection is tried again after an hour.
- Two uploads at once, or an upload during a conversion, could crash the worker:
  PDF reading wasn't locked across threads. It shares one lock with Docling.
- One batch read-aloud request could hold the voice for hours (10 million
  characters). A batch is capped at 200,000 (`TTS_MAX_BATCH_CHARS`).
- **A Postgres that came up after the backend left it dead until a restart.** The
  backend tried five times over about 30 seconds and gave up. It now keeps trying
  in the background and finishes its start-up when Postgres answers; compose also
  starts the backend and Keycloak only once Postgres is healthy. Routes that need
  the database answer `503 db_unavailable` meanwhile, not 500.
- **A failed migration still served traffic.** The pool was published before the
  migrations ran, so routes ran on a half-migrated schema, and each retry leaked
  a pool. It is published after they finish, and a failed attempt closes its pool.
- **Workers starting together ran the same migration at once** and retried on
  duplicate-key errors. They now take turns under an advisory lock.
- **Pending migrations ran as one transaction**, not one each as documented, so a
  late failure undid the earlier files. Each commits on its own.
- A recording upload the multipart parser rejected could answer 500 on Starlette
  1.0; it answers 400 on every version.
- **A refused call sent the whole app back to the loading screen.** Any
  `missing_capability` 403 re-read who you are with the loading gate up, which
  unmounted everything: a chat-only person's reply read aloud flashed the screen
  and lost a recording in progress. The re-read now happens quietly, once per burst
  of refusals, and the new set of permissions lands in place.
- **Every PDF opened stayed in memory for the rest of the session.** pdf.js keeps
  a parsed document in its worker until it is destroyed, and nothing destroyed
  them. A PDF is released when another document replaces it.
- **Ten slow signed-in requests could take every database connection.** Signing a
  request in held its connection until the route returned, so a route that took a
  second one and waited (a document search waits on the embedding model, up to two
  minutes cold) held two. Signing in now gives its connection back before the
  route runs.


## [2.11.0] - 2026-11-05

**Choose the embedding model in the console, and change it without losing search**
(admin console v2 phase 2b). Migration 025 (`doc_rebuilds`). Both halves rebuild.

### Added

- **Admin console → Models → Embeddings.** Pick a provider and a model, **Check** it,
  then **Use this model**. Check admits a model that gives 768 numbers, or one trained
  to be shortened to 768 (qwen3-embedding, embeddinggemma, nomic-embed-text,
  text-embedding-3), and refuses any other with its size and why: Ollama cuts any
  vector to the size asked for without an error, and a cut 1024-number model searches
  worse.
- **Changing the embedding model re-embeds the library in the background, then
  switches in one step.** Search keeps using the current model until every passage
  has a new vector; the console and the Overview show "Re-embedding for … : 1,234 of
  5,000 passages", and **Cancel the re-embed** keeps the current model. A restart or a
  crash resumes it. The same model on another provider switches at once. A changed
  `EMBEDDING_MODEL` in `.env` starts the same re-embed at the next start.
- **Embeddings through any provider.** `EMBEDDING_PROVIDER` names one of
  `INFERENCE_PROVIDERS`; an `openai`-kind provider is called at `<url>/embeddings`.
  Texts go 32 per request (Ollama's `/api/embed`) instead of one call each.
- **embeddinggemma's prefixes** are known, as nomic's were.
- **A re-embed shows how far it is and how long is left**: a bar and "1,234 of 5,000
  passages (24%), about 7 minutes left" in Models → Embeddings and on the Overview,
  counted from the table, with the time left from the filler's running rate. With
  the box open, a message says when it is done, paused, or stopped from another tab.

### Changed

- **Rebuilds of one document are queued in the database** (`doc_rebuilds`), claimed
  by one worker at a time: with several workers a document is rebuilt once, a restart
  resumes the queue, and the Overview counts waiting and failed rebuilds.
- **`EMBEDDING_TIMEOUT_S` defaults to 120 s** (was 30), since a request carries 32
  passages.
- A deployment whose `EMBEDDING_MODEL` is an embeddinggemma gains its trained
  prefixes, so its documents are rebuilt on first use.

### Fixed

- **Opening the admin console loaded the embedding model.** The Overview checked it by
  embedding a sentence, so Ollama kept `nomic-embed-text` in memory for five minutes,
  which looked like the chat holding it. The Overview now never loads a model: it
  reads whether the model is pulled and whether it's in memory, and its size, which is
  checked once (when chosen, or once in the background after a start) and kept.
  **Check** unloads a model it had to load. An OpenAI-compatible provider that lists
  the model (Ollama's `/v1`, vLLM) is treated the same way.
- **A fresh install with a shortenable `EMBEDDING_MODEL` couldn't index.** A model
  such as `qwen3-embedding` was made current without the size to ask for, so every
  request returned 1024 numbers and failed; the background check now records it.
- **Embedding models were offered as chat models**, apart from the environment's own:
  `embeddinggemma-2`, pulled to try it, failed every message with HTTP 501.
- **A re-embed's line could say "switching now" while it still filled**, when passages
  were indexed meanwhile.
- **Changing the model again mid-re-embed** finished the first model, switched to it,
  then re-embedded for the second; it now stops or starts over.
- **A passage the new model refused** (too long for a small model on vLLM or OpenAI)
  paused the re-embed for good; it is now halved until it fits.
- **Workers judged the re-embed's claim by their own clocks**; they use the database's.
- **A misconfigured provider logged its warning on every query**; once is enough. With
  the database briefly unreadable, a query used the environment's model instead of
  the one last read.
- **The Overview's Embeddings line opened Deployment**; it opens Models, where the
  picker is.

**And fixes from the bucket list.**

### Fixed

- **`BOOTSTRAP_ADMIN_EMAIL` now reserves the admin account.** With it set, whoever
  signed in first on a fresh database still became the admin, because the first-login
  path claimed the seed row without looking at the pinned email. Now only that email,
  verified, claims it; anyone else signing in first lands as a pending member.
- **The founder named by `BOOTSTRAP_ADMIN_EMAIL` gets admin, reader and chat on their
  first login**, as a founder who signs in first always did. Before, a Keycloak user
  with no realm roles was left an admin with no access. Keycloak stays authoritative
  from the second login (docs/DEPLOYMENT.md, Trap 4).
- **A People tick changes only that capability.** It sent the whole set the list
  showed, so a list opened before someone's login took away the roles that login
  brought, in Keycloak too. `PATCH /v1/admin/users/{id}` takes `add_capabilities` and
  `remove_capabilities`, applied to the person as they are now; `capabilities` (the
  whole set) still works, and a request can't send both.
- **Stepping through the speech model or engine list with the arrow keys no longer
  switches at every step.** Each step loaded (or downloaded) that model. The choice is
  made on Enter, on leaving the list, or with a click.
- **A converted speech model no longer keeps its original.** A fine-tune's checkpoint
  (about 925 MB for a `small`) was downloaded into the Hugging Face cache and kept,
  though never read once converted. It now downloads into the conversion's scratch
  folder and goes with it. Originals left by earlier versions stay until removed
  (docs/DEPLOYMENT.md, "Originals left by 2.10 and earlier").
- **One worker converts a model at a time.** Two workers asked for the same new model
  each downloaded and converted it. A second one now waits for the first's result.
- **A full database pool no longer stalls every signed-in request.** A request
  stamped "last seen" on a second connection while holding its first; with every
  connection held that way, all of them waited until the pool timed out. The stamp
  now waits at most half a second and is otherwise skipped until the next request.
- **The Speaking chip says "Auto (Sinhala)"** when Google's first ticked recognizer
  hears only one language, as Talk says "Auto (English)".
- The document eval counts "The documents do not list …" as declining to answer.

### Changed

- `filelock` is listed in `requirements.txt` (it already came with `huggingface_hub`).
- **Docs:** what the reader model is sent (the question, a goal the chat model writes,
  the pages), so a reader at another provider receives conversation content too.

## [2.10.0] - 2026-11-04

**Google speech through a recognizer per language.** An admin ticks Google's recognizers
in the console, read live from Google, and each clip goes to the first ticked one that
lists its language. No one Google model suits Sinhala, Tamil and English together
(Sinhala isn't on `chirp_3`), so a recognizer per language is how each gets a model that
hears it. And the assistant can tell the time. No migrations: one more key in the chat
options row. Both halves rebuild.

### Added

- **Admin → Chat options → Google recognizers**, once Google is set up: every ACTIVE
  recognizer in the key's project, from every region and every page of Google's list,
  with its model, languages (by name) and location, in about 3 s. Tick them in order:
  a clip goes to the first that lists its language, Auto and any language none lists to
  the first (**Auto**), and **Move up** reorders. A recognizer Google no longer lists is
  shown, to untick; a refusal shows in Google's words. `GET` and
  `PUT /v1/admin/google-recognizers`.
- The **Speaking** chip and **What it heard** name the Google recognizer and its model
  for each language and clip, as they do Whisper's models.
- **The assistant can tell the time.** A `current_time` tool gives the time where the
  person is (their browser's timezone, else the deployment's, else UTC); the rules still
  carry only today's date, so the prompt cache lasts the day. Offered on every turn with
  tools, so a chat with web search off and no document now sends one tool too; a model
  marked as not taking tools gets none, as before. Walked with `gemma4:31b-cloud`: "What
  time is it?" and "How long until 11 pm?" called it and answered right; "What's the date
  today?" didn't.

### Changed

- **Only a recognizer Google listed for this server's key can be saved**, and every
  recognizer name, `GOOGLE_SPEECH_RECOGNIZER` included, must match a strict pattern
  before a request is built from it: its location becomes the host the server sends its
  Google token to, and a location such as `evil.example#` would have sent it elsewhere.
  Every real Google name fits. A name typed with the project's id is saved as Google lists
  it, with the project's number.
- `GOOGLE_SPEECH_RECOGNIZER` is the one recognizer while none is ticked, as before; Google
  can now also be chosen once one is ticked. An engine's "needs" says
  **a recognizer ticked below**.
- **A `chirp_3` recognizer with several languages no longer reads "Auto hears only …"**:
  measured live, it picks among its languages (English and Tamil clips came back in their
  own language). The note stays for models that hear only their first, such as `long`.
- **A clip Google refuses is logged in Google's words**, with the recognizer: a `chirp_3`
  recognizer in `asia-southeast1` reads as ready but refuses every clip ("no longer
  generally available in region asia-southeast1"), and only that message says why
  (docs/DEPLOYMENT.md, "Several recognizers, one per language").

## [2.9.0] - 2026-11-04

**Speak the language you speak.** Each person switches the language they speak, Sinhala,
English or Tamil, in one tap beside the microphone and in Talk, and each language is
heard by the model an admin offered for it. With Google reading the replies, each person
picks Google's voice for them, after hearing it. No migrations: the offered list is one
more key in the chat options row. Both halves rebuild.

### Added

- **The Speaking chip**, beside the microphone (on a phone, just above the message box)
  and in the Talk panel: Auto, English, and each language with its own model, with the
  model that hears it; **All languages…** opens Settings. It sets the Speech language, so
  the next clip goes in it without stopping Talk. On Auto, Talk says **Auto (English)**:
  Talk sends `SPEECH_WINDOW_LANGUAGE` on Auto, which is why Google seemed to hear only
  English. **What it heard** names the language and model of each clip.
- **Admin → Chat options → Speech model → Offered to people**: a tick for each model made
  for particular languages. A ticked model hears its language; the model above hears the
  rest. Ticking downloads it, and people see it once it's on the server.
- **Several speech models per worker**, up to `SPEECH_MODELS_LOADED` (default 3). A
  request keeps the model it was sent to, so two people on two models are each heard by
  their own; a clip for a model still loading waits for it instead of failing; one that
  can't load is heard by the default; a dropped model's memory is handed back.
  `/v1/speech/transcriptions` answers which model heard it, and the log line says so.
- **Settings → Chat → Reply voice**, when Google reads the replies: Google's voices, the
  admin's as the default, with a sample in English, Sinhala and Tamil, fetched once per
  voice per session.

### Changed

- **Reading speed is a slider**, from 0.5× to 2×, instead of six fixed speeds. It drags
  smoothly but is pulled onto round values, every 0.05 and harder onto 1×: in a drag
  across it, about 80% of positions land on one, and the values in between are a little
  further push away. Arrow keys jump to the next round value; Shift with an arrow moves
  by 0.01. Kokoro can't go outside that range. A saved speed carries over. **Admin →
  Defaults → Reading speed** takes 0.05 steps.
- **Volume and the Talk settings' sliders** pull onto round values the same way (5%,
  100 ms, 50 ms, 0.05), with finer values between.

### Fixed

- **On a phone, Settings was cut off on the right for an admin.** The header's row of
  views (Reader, Chat, Library, Admin) and the reader's buttons took 370 px of a 360 px
  screen, so the page widened to 422 px and everything sized to it overflowed. Where the
  row doesn't fit, one button now shows the open view and opens a menu of the others: on
  a phone, and in the reader below 1280 px, where the playback controls need the room (a
  768 px tablet overflowed by 164 px). Checked from 320 to 1440 px in every view.

## [2.8.0] - 2026-11-04

**Talk settings, and Talk in a busy room.** Each person can now change how Talk listens
on their own device, under **Settings → Talk**, with this server's tested value shown
beside every control. One of them ignores a colleague a few desks away. No migrations;
both halves rebuild.

### Added

- **Settings → Talk**, for someone who may use Talk: automatic gain, noise suppression
  and echo cancellation; **Ignore quieter voices** and **How much quieter**; the pause
  that ends a turn; the speech that counts as a turn; how sure it must be that it's
  speech. Each shows its default (the server's `SPEECH_WINDOW_*` value, or the
  browser's own processing, on) and **Reset to defaults** forgets every change. Kept per
  device, so a phone and a laptop each have their own; a control moved back to its
  default follows the server again. The Talk panel's sliders button opens it.
- **Ignore quieter voices**, off by default (`SPEECH_WINDOW_GATE=on` for everyone).
  Silero tells speech from noise, not near from far, so a colleague's voice held every
  turn open. With it on, a voice more than the margin (`SPEECH_WINDOW_GATE_DB`, 9 dB)
  below the person's counts as silence, judged in a turn against that turn's own level
  and between turns against the loudest of the person's last three accepted turns. The
  panel says when it's on. Turns now end in a room where they never did; but loudness
  can't tell whose voice it is, so a colleague talking nonstop nearby still gets their
  sentences sent once one opens a turn, and the first turn begins with whoever was
  talking when Talk started (docs/DEPLOYMENT.md, "Talk in a busy room"). A headset
  microphone is the sure fix.
- **Tap the circle to send** while Talk is hearing you, for a room that still holds a
  turn open. The microphone stays open.
- **What it heard** says when the person turned automatic gain off and the browser kept
  it on, as some phones do, and **Copy numbers** includes what the browser applied and
  the settings Talk listened with.

### Fixed

- **What it heard** scrolls inside a fixed height instead of pushing the chat away.

## [2.7.0] - 2026-11-03

**Google Cloud can hear and speak in the chat and Talk, as an option.** Off until a
deployer configures it; then an admin chooses, under **Admin → Chat options**, who hears
speech (Whisper here, an OpenAI-compatible server, or Google Speech-to-Text) and who reads
the chat and Talk (Kokoro here, or Google Gemini-TTS, which speaks Sinhala and Tamil).
Documents, audiobooks and the extension keep Kokoro. No migrations; the backend has one
new package, `google-auth`.

### Added

- **Google Speech-to-Text for hearing,** through a recognizer the deployer made in Google
  Cloud (`GOOGLE_SPEECH_RECOGNIZER`, its full name). The microphone and Talk both use it;
  a recording stops at 55 s, Google's limit. Talk says **Heard by Google Cloud**.
- **Google Gemini-TTS for the chat's voice and Talk** (`GOOGLE_TTS_MODEL`), with one of 30
  voices for everyone, picked by the admin. Each sentence's language comes from its
  letters: Sinhala, Tamil, or `GOOGLE_TTS_LANGUAGE`. **Settings → Chat** tells each person
  that Google reads the replies.
- **Two admin choices,** **Speech recognition** and **Voice for the chat and Talk**, each
  greyed out with the setting it needs until the deployer sets it, and applying from the
  next recording or sentence.
- **Admin → Overview** gains a **Chat voice** line; both it and **Voice input** say when
  Google refuses, and why.
- **`startup.sh` mounts the key read-only** into the backend container
  (`compose.google.yml`) when `GOOGLE_APPLICATION_CREDENTIALS` names a readable file.
- **A sentence Google refuses says why,** once for a run of them, and is skipped: there is
  no silent fallback to Kokoro. A person is told to ask their admin; the admin gets the
  detail in the log and the Overview, an API that's off named with its project.

### Notes

- **A recognizer that can't tell its languages apart hears only its first for Auto.**
  Checked live: `long` with English, Sinhala and Tamil heard English as Sinhala. Settings
  then reads **Auto (Sinhala on this server)** and offers only the recognizer's
  languages; a `chirp_3` recognizer with the language `auto` tells them apart.
- **Google's voice is slower to start than Kokoro:** Talk's first sound took 7.1 s with
  Google speaking English, 3.0 s with Google hearing and Kokoro speaking, against 2.1 s
  for Whisper and Kokoro (medians, one connection).

## [2.6.0] - 2026-11-03

**Talk: a spoken conversation, back and forth, in the chat.** A button beside **Send**
starts it: you speak, it answers aloud, and you cut in by speaking or by tapping the
circle, while the words fill the chat like any other. It's for admins and anyone given
the new **`talk` role**, ticked under **Admin → People**. English for now. No
migrations; an existing Keycloak realm needs the `talk` role created once by hand.

### Added

- **Talk, a spoken conversation in the chat.** The button with the sound-wave icon
  beside **Send**, in the chat and in the chat beside a page, on when voice input is.
  It starts listening at once, and the typing box makes way for a circle, **Mute** and
  **End** until you're done. Speak with no buttons. Listening happens in the browser,
  so nothing leaves it until you speak. To cut in, just speak: the reply pauses at
  once, a real interruption stops it and joins the conversation, and a cough lets it
  carry on from the same word. Or tap the circle to stop it there. The model then
  remembers only what you heard. The circle's halo grows with your voice, **Esc**
  ends it, and a phone's screen stays on while you talk. **What it heard** shows every
  clip's scores and timings. First sound arrives about 2.1 s after you stop speaking,
  with `base.en` and a cloud model on a CPU.
- **The `talk` capability.** Who may use Talk; an admin always may. A tick under
  **Admin → People** and on the Enroll form, or the `talk` realm role in Keycloak
  (applied at the next login). The server refuses a spoken turn without it (403
  `missing_capability`), and a token's `chat` scope carries it. New realms get the role
  from `deploy/keycloak/realm-export.json`.
- **English-only speech models, `base.en` and `small.en`,** under **Admin → Chat
  options → Speech model**. `base.en` is the quick one for Talk on a CPU (0.4 s a
  clip against 1.0 s for `small`).
- **`TTS_CPU_THREADS`** (default 6) and **`KOKORO_MODEL_PATH`**. Kokoro was slower on
  every core than on six.

### Fixed

- **Someone holding only `talk` or `docling` sees "no access yet", not Loading forever.**
  Both roles add to Reader or Chat and open no view of their own.
- **An admin's header fits a phone.** It was 15 px too wide at 375 px and 30 px at
  360 px; the padding is narrower there and the logo tile hides below 640 px.

## [2.5.1] - 2026-11-02

**Every Kokoro voice is available, and each reads in its own language.** All 50 are
listed by language, and Sinhala and Tamil no longer come out with stray noises in them.
**Long dropdowns open with a search box,** and Admin → Models → Chat models offered
shows rows you can read. Every npm package is current, which raises the minimum to
**Node.js 22.13 or 24**. No migrations.

### Fixed

- **Sinhala, Tamil and Hindi are read without spoken noise.** Kokoro only ever gets
  phonemes, and espeak switches language by itself on a script it wasn't asked for,
  which is how any voice can read Sinhala. Each switch left a marker such as `(si)`
  that Kokoro spoke as sounds: 2 s extra on 7 s of Sinhala, and about 72% longer on a
  sentence mixing Sinhala and English. English audio is unchanged, sample for sample.
- **A voice reads in its own language.** `/v1/synthesize` and `/v1/batch_synthesize`
  asked for `en-us` for every voice, so a Spanish voice read Spanish as English.
- **River is labelled Female:** `af_` is an American female voice.
- **All 50 Kokoro voices.** **Settings → Voice & reading → Voice** now offers Hindi,
  Spanish, French, Italian, Portuguese, Japanese and Chinese voices beside the US and
  UK ones, grouped by language, each previewing in its own language. The read-aloud
  extension (0.2.1) lists them too. Japanese voices read kana but not kanji, because espeak
  can't read kanji.
- **A tab icon:** the header's speaker on its blue tile, with PNG versions for
  browsers that want them.
- **Long dropdowns open as a popup.** Past 12 entries, a dropdown is one control that
  opens with a search box at its top, already focused: open it and type, or start
  typing on it. Arrow keys and Enter work, Esc closes it and stays in the dialog around
  it, and it opens upward when there's no room below. It replaces the separate search
  box above a list, whose rows were about 15 px tall and unusable in the chat panels.
  A list of controls, such as Admin → Models → Chat models offered, keeps its search
  box.
- **Admin → Models → Chat models offered is readable.** On a wide screen every row was
  0 px tall, so hundreds of models lay on top of each other. The box was a flex column
  of limited height, which squeezes its rows instead of scrolling.
- **The Library opens on Projects,** the first tab, with Documents second.
- **The audiobook has its own icon,** headphones. It had the Library's.

### Changed

- **Every npm package is on its latest version,** including React 19.3, PDF.js 6, Lucide
  1, Vite 8 (the release Rolldown joined, so `rolldown-vite` is gone), Vitest 5 and
  ESLint 10. All 18 screens compared pixel by pixel look as they did, bar a slightly
  redrawn book icon. Keep PDF.js at 6.2.108 or later: 5.6.83 up to there has a high
  severity advisory, CVE-2026-16633.
- **Node.js 22.13 or 24 is now the minimum,** because PDF.js 6 requires it. `startup.sh`
  refuses anything older, and running the tests needs 22.22.2 or 24.15.

## [2.5.0] - 2026-11-02

**Speak a message, and hand the chat a file.** A microphone beside the paperclip
records up to 2 minutes and puts the text in the box to edit and send, on your own
server by default. A small text file can join a conversation, with its secrets masked
in the browser before anything is uploaded. **The admin console now runs the
deployment:** an Overview that checks everything, Models, Documents, usage by model
and person, a timezone and defaults, with long lists that scroll and search and Save
always on screen. **Speech models** are chosen and added there with no restart,
including fine-tuned Sinhala and Tamil models. Two migrations, `023` and `024`: back up
the database first, because 023 can't simply be rolled back.

### Added

- **Attach a text file to a chat message, with its secrets hidden first.** The
  paperclip (**Attach an image or a text file**), a drag onto the chat and a pasted
  file all take small text files (`.env`, `.txt`, `.md`, `.json`, `.yaml`, source
  files and similar; 64 KB each, 128 KB per message). The browser masks secret
  values **before anything is uploaded**: in an env file every value except ones
  like `true`, a port or a short number, and in any other file only what looks like
  a secret (private keys, well-known tokens, JWTs, `password:` lines, a password in
  a URL). The file shows as a chip with **N values masked**; click it to see exactly
  what will be sent, and **Send real values** (it asks first, names the model, and
  says when it runs on a cloud service) to send the original. Things to know:
  - Masking is a safety net, not a guarantee. A short all-digit password in an env
    file is **not** masked: to a program it looks like a port.
  - Changing the model puts masking back on, with the notice "Masking is back on:
    you changed the model."
  - **Real values stay with the model you agreed for.** If you send real values to
    one model and then pick another in the same chat, neither the file **nor that
    model's replies** are sent to the other model (a reply can quote the values). The
    other model sees a short note in their place, and under its reply you read "*name*
    wasn't sent to this model: its real values were agreed for another one. Earlier
    replies that read it weren't sent either." (a note saved with the reply, so it is
    still there after a reload). Back on the first model both are sent again; to use
    the file with another one, attach it again. Replies from before the file, and from
    models never given the values, stay. A masked file follows the chat to any model.
    **Not held back:** anything you typed or pinned yourself, and anything a model
    passes to a reader model as a written request. While a real-values file is part of
    the conversation, a web search set to **Auto** asks first, as **Ask** does, so you
    see the query before it leaves; the search guard also refuses a query that copies
    a run of the file's (or a document's) text, though a short phrase or a lone token
    can still pass, which is why that turn asks first. A file bigger than the model's
    context window is still sent in full (the new message is never trimmed), but you
    get "*name* is larger than this model's context: it may read only part of it."
    under the reply, and the context meter counts a staged file before Send.
  - The model reads each file as an `<attached_file>` block in the message, so it
    works with every model and provider. The bubble shows the chip, not the text,
    and after a reload the chip stays but the text isn't shown again.
- **Voice input: speak a message.** A **microphone** button beside the paperclip
  records up to 2 minutes; **Stop** sends it to the server, which turns it into
  text that lands in the message box at the cursor. Nothing is sent for you.
  **Cancel** or **Esc** throws a recording away. **Settings -> Chat -> Speech
  language** picks a language (default **Auto**); **Admin -> Defaults for users ->
  Speech language** sets the starting one. Things to know:
  - **Off by default.** An admin turns it on under **Admin -> Chat options ->
    Voice input**, or `CHAT_VOICE_INPUT=on` sets the starting value. **Admin ->
    Overview -> Voice input** says whether it is ready.
  - The default engine is [faster-whisper](https://github.com/SYSTRAN/faster-whisper)
    with the `small` model on the server's CPU: nothing leaves the server. The first
    time it is turned on it downloads 464 MB (46.6 s plus load on the test machine)
    and the Python packages add about 276 MB to the image. `SPEECH_ENGINE=openai`
    uses any OpenAI-compatible transcription server instead, which can cost money
    per minute with no budget in the app beyond 2 minutes and 10 MB per recording
    and one at a time per worker. A recording is kept in memory for one request:
    never written to disk, the database or a log by the app (a reverse proxy in
    front of it may buffer an upload to disk: see DEPLOYMENT.md, "Recordings and your
    reverse proxy").
  - On a CPU-only machine, a local model's reply took about 1.5 to 2 times as long
    while a transcription ran (one machine; a cloud model's reply was not slowed).
    The local engine's default threads are now shared between `WORKERS`
    (`max(1, cores // (2 * WORKERS))`), so all workers together stay at half the
    machine. A worker whose model failed to load retries by itself, at most every 5
    minutes. Leaving the chat view while recording throws the recording away, with a
    toast saying so. Without `pip install -r requirements.txt` after a bare-metal
    pull, the backend still starts and the Overview names the missing package.
  - It needs https (or `localhost`) for the microphone. The six `SPEECH_*` and
    `CHAT_VOICE_INPUT` settings, the cost on the server, how to choose a model (it
    must be in CTranslate2 format) and the nginx notes are in
    [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#voice-input).
  - Replaces the old microphone component, which had been switched off since 1.7
    (it sent the recording to the model as audio, which Ollama's gemma4 rejected).
    An audio *file* dropped onto the chat is still refused.
- **Choose the speech model in the admin console.** **Admin -> Chat options -> Voice
  input -> Speech model** lists the models and switches between them with no restart.
  One model runs for the whole server. Stock Whisper models stay the default and the
  right choice for English; nothing downloads until a model is chosen. Things to know:
  - **Fine-tuned models for Sinhala and Tamil are in the list**, and they just work:
    a Transformers-format model is converted to CTranslate2 the first time it runs (a
    few seconds, in its own process). On the same clip, run12 went from gibberish on
    stock `small` to readable Sinhala in about 2 s. Unconverted it took 8.9 s against
    1.9 s, and three times the memory, so there's an unconverted entry for comparing.
  - **Add a model** from Hugging Face under the list, as `owner/name`. It's checked at
    once (a typo, a private repo or a repo that isn't Whisper is refused with the
    reason) and pinned to a commit. **Added here** has a **Remove** for each model you
    added, in use or not.
  - **Or from a file:** `SPEECH_MODELS_FILE` adds models from YAML. It's a path on the
    host, which `startup.sh` mounts through the new `compose.speech.yml`, and
    `SPEECH_MODEL` can name any id in the list.
  - **Converting needs `torch` and `transformers`,** which only the Docling build has.
    On the plain image those models show greyed out with the reason, until one
    converted elsewhere is copied in. The same route serves a server that can't reach
    Hugging Face: see DEPLOYMENT.md.
  - With **Auto**, a model made for one language is told that language, because
    detection fails on fine-tunes (it called Sinhala Kannada at 0.92 confidence).
    **Settings -> Chat -> Speech language** says what the server's model is for.
  - One model at a time means a server can't specialise in Sinhala and Tamil together.
- **Long lists are scrollable and searchable, and Save stays on screen.** The Save bar
  of an admin section now sticks to the bottom of the view, so a long list never makes
  you scroll to the end to save. Past 12 entries, a list gets a search box: the
  per-model lists under **Admin -> Models** scroll in their own box, and long dropdowns
  (timezone, reader, chat model, voice, speech language) narrow as you type. Searching
  hides rows, not what they hold, and a box with a mistake in it stays visible.
- **The admin console is split into sections.** **Overview**, **People**,
  **Projects**, **Models**, **Documents**, **Chat**, **Defaults for users**,
  **Usage** and **Deployment**, in a list down the side (a picker on a phone), the way
  Settings is laid out. People, Projects, Chat and Defaults for users
  work as before; they moved. Usage moved too and changed (see below). Open the console with the shield button in the
  header. It uses arrow keys, Home and End to move between sections, and its
  buttons are at least 44 px tall on a phone.
- **Usage by model, person and day.** **Admin console -> Usage** now opens on
  **By model**: one row per model with **Where** (**Local**, **Cloud** or
  **Unknown**), **Chat** and **Reader** tokens, **Requests**, **Total** and
  **Estimated**. **By person** lists each person; the arrow on a row (**Models
  for** their address) opens that person's own per-model rows. **By day** lists
  the days of the range. On **By person** and **By day** a **Model** select
  narrows the list to one model (or **Unknown**); an opened person's rows follow
  it. The **Usage days** select (last 1, 7, 14, 30 or 90 days) applies to all
  three views and resets the **Model** select to **All models**. Things to know
  when reading it:
  - Reader tokens are booked to the reader model's own row, so the chat model's
    row can read **Reader** 0 while another row carries the reader.
  - Usage recorded before this upgrade can't be split. It shows as model
    **Unknown** with **Chat** and **Reader** 0 but its tokens in **Total**, so
    **Chat** plus **Reader** can be less than **Total**. It still counts toward
    each person's budget for that day, so an upgrade mid-day changes nobody's
    remaining budget.
  - **Where** follows the provider's mark **now** (**Models -> Providers**:
    Auto, Local or Cloud), not the mark when the tokens were spent. Changing a
    mark re-labels history. A model whose provider was removed from the
    configuration shows **Unknown**. So does a reader model the router can't
    place: it is recorded under its bare name (the **Model** cell shows that
    name) and it is the **Where** cell that reads **Unknown**.
  - **Estimated** is the share of a row's tokens counted from text length
    (characters / 4) because the provider sent no counts. Ollama always sends
    counts, so with Ollama it normally reads a dash.
  - **Requests** counts model calls: each chat step and each reader batch is one
    request, so a reply that uses tools makes several chat requests.
  - The old Usage table's Prompt and Eval columns and its person-by-day rows
    are no longer in the screen. `GET /v1/admin/inference/usage` with no `group`
    still returns them, and `group=day&user_id=<id>` gives one person's days.
  - `GET /v1/admin/inference/usage` takes `group` (`user_day`, `model`, `user`
    or `day`), `user_id` and `model` (empty means the **Unknown** rows). Without
    `group` it returns the old one-row-per-person-per-day list, so scripts keep
    working. A bad `group` or `user_id` is a 422.
- **Overview checks that the deployment works.** One line each for model
  providers, the reader, context windows, embeddings, Docling and web
  search, with a state (OK, Warning, Problem, Off) and a button to look
  again. A check that hangs is cut off after 5 seconds and says so, without
  holding up the others. **Context windows** lists each chat model with its
  window and whether a project-chat turn fits in it. A self-hosted Ollama
  model's window is the size requests to it send (or what it is loaded with
  right now), never Ollama's maximum; other models report what their provider
  says, else what an admin declared under **Models**, else "Unknown".
- **One look for every console setting.** A setting shows where its value
  comes from: **Set here.**, **From the server setting** `NAME`, or **The
  default.**. **Use the server setting** drops what you set. A section has one
  **Save**, and leaving it with unsaved changes asks first (**Keep editing** or
  **Discard changes**). Every saved change is written to the audit log.
- **A timezone for the deployment.** Under **Deployment**, pick the zone the
  daily token budget, the usage days and the chat's "Today is" line use. It
  applies from the next request. Without a choice here, the `TZ` variable is
  used, then UTC (before this, these were always UTC). The same section lists
  the server's own values (providers, storage, Docling, web search, workers)
  read-only; secrets only show as set or not set.
- **Limits on Docling conversion.** Under **Documents**, an admin chooses who
  may convert (everyone with the reader capability, or only people with the new `docling`
  role; admins always can), which presets are offered, whether OCR and picture
  descriptions are allowed, and the most pages one conversion may cover. The
  convert dialog greys out what is off with "Turned off by your admin", and
  Convert waits for a page range that fits. The server enforces the same
  rules when a conversion starts. When OCR is off, **Accurate** is off too,
  because it runs OCR. `DOCLING_CONVERT_BY`, `DOCLING_PRESETS`,
  `DOCLING_ALLOW_OCR`, `DOCLING_ALLOW_PICTURE_DESCRIPTION` and
  `DOCLING_MAX_PAGES` set the starting values; the console can only narrow
  what they allow.
- **A `docling` role.** Tick it for a person under **People**, or give them
  the `docling` realm role in Keycloak. It only matters when conversion is
  limited to that role. A personal access token with the `documents` scope
  carries it. A Keycloak realm set up before this release doesn't have the
  role: create it once (**Realm roles → Create role**, name `docling`). Until
  then, ticking it under **People** says so and changes nothing, instead of a
  bare "HTTP 502".
- **A Models section in the admin console** (**Admin console -> Models**).
  Six settings, each with the usual source line, **Use the server setting** and
  one Save, applying from the next message:
  - **Reader**: the model that reads documents and web pages for the chat
    model. **The chat model of each conversation** (the default) or any model
    the providers list. A model outside the deployment's allow-list
    (`INFERENCE_MODELS`, `INFERENCE_<NAME>_MODELS`) is refused on Save, and the
    Overview's Reader line is an error if the reader, from any source, names one.
  - **Context size for local Ollama models**: one size for every request to a
    self-hosted Ollama model, so it loads once. **Per-model sizes** override it
    for one model. Both are clamped to `INFERENCE_NUM_CTX_MAX`.
  - **Declared context windows**: what history is trimmed to for a model whose
    provider reports no window (most OpenAI-compatible servers).
    `INFERENCE_<NAME>_CONTEXT_WINDOW` sets one for a whole provider.
  - **Providers**: **Auto**, **Local** or **Cloud** for each provider. This is
    the cost flag (the Overview's quota hint and the **Where** column in
    **Usage**) and nothing else: a self-hosted Ollama marked **Cloud** is still sized.
  - **Chat models offered**: tick the models people may choose. It can only
    narrow what `INFERENCE_MODELS` and the providers' allow-lists permit; none
    ticked means every model the server allows. If every ticked model has
    gone from the providers, nobody is offered a model and the Overview's
    **Context windows** line says so.
- **People can be searched and filtered.** A box over the list finds a person
  by name, email or username (the server does the searching, not the
  browser), and **Status** and **Capability** narrow it further. The list loads
  50 at a time with **Show more**, under a "Showing 50 of 212" line.
  A deployment whose frontend is on another origin needs nothing extra: the
  server now exposes `X-Total-Count` to cross-origin requests.
- **Settings tells a person when the admin fixed the context size.** For a
  self-hosted Ollama model, **Settings -> Chat -> Context window** reads
  "Set by your admin: 16,384 tokens." and is locked when the admin or
  `INFERENCE_LOCAL_NUM_CTX` set a size, and otherwise its **Auto** option
  names the size the server will use ("Auto (16,384 on this server)").
- **Overview's Reader and Context windows lines follow Models.** The reader
  line says where the reader comes from (set in Models, a server setting, or
  the chat model) and, when it is the chat model and some chat model is a cloud
  one, that reader calls count against that model's quota. A local model's
  window is the size requests to it send, not Ollama's maximum.

### Upgrade notes

- **Migration 024 (applied on start) widens one check:** `chat_attachments.kind`
  also accepts `'text'`, so a message can carry a text file. Nothing else changes,
  no data is touched, and it is safe to run twice. Its Down is in the file's header
  (`server/sql/024_text_attachments.sql`); it deletes the text attachments, restores
  the old check and forgets the version, so run it only to roll back. **Voice input
  stays off**, and nothing is downloaded or loaded, until an admin turns it on. An
  existing **Web search** setting is left as it was. The backend image is about
  276 MB larger (`faster-whisper`, `ctranslate2`, `av`), so rebuild it
  (`./startup.sh rebuild`); a bare-metal install needs `pip install -r
  requirements.txt` again. Behind nginx, `/v1/speech/transcriptions` needs
  `client_max_body_size` above 10 MB (the sample vhost's 100m is enough).

- **Convert → Images → Keep** (it used to read Embed) only applies to new
  conversions. A document converted before this has no pictures saved; convert it
  again to get them. Back up `DOC_STORAGE_DIR/figures/` with the documents.

- **Migration 023 changes `inference_usage`** (applied on start): the key becomes
  `(user_id, day, model, kind)` and `model`, `kind` and `estimated_tokens` are
  added. Rows already there keep their tokens as model `''`, kind `''` (shown as
  **Unknown**). Rolling back needs the manual Down SQL in the file's header
  (`server/sql/023_usage_by_model.sql`), because the old one-row-per-day key
  can't be restored while per-model rows exist. **Run it before starting the
  previous image against a migrated database.** Without it, every usage write
  of the old image fails (logged, swallowed so a chat turn still works), so
  budgets stop counting new usage, and the only sign is a log warning
  ("Usage accounting failed"). Back up the database first.
- **An existing Keycloak realm needs the `docling` realm role created by hand**
  (Realm roles, Create role, name `docling`). The realm export only seeds a
  new database, so a running realm doesn't get it. Until it exists, ticking
  **docling** under **People** fails at the Keycloak write while the
  Keycloak admin client is configured. You only need this if you want
  "only people with the Docling role". A role given in Keycloak applies at the
  person's next login; one ticked under **People** applies at once.
- `tzdata` is added to `requirements.txt` so Windows has a zone database.
- **If your environment sets `TZ`, the daily token budget and the usage days
  follow it from this release, with no console action.** `TZ` is the
  fallback for the new deployment timezone, and it is often set for log
  timestamps. Each person's budget then resets at local midnight instead of
  UTC midnight, the day of the switch gives an early or late reset, and the
  days in **Usage** shift. To keep UTC days, choose UTC under **Deployment**.
- Apart from that, nothing changes until an admin changes it: conversion stays
  open to everyone with the reader capability, with every preset, OCR and
  picture descriptions on, and no page limit.
- Not yet in the console: changing the embedding model, a later phase.
- **The reader moves to the chat model** on a deployment that sets none of
  `READER_MODEL`, `SUMMARIZE_MODEL` or `WEB_SEARCH_SUMMARY_MODEL`. It used to
  be `llama3.2:3b`. With a cloud chat model, reader calls count against its
  quota; choose a local reader under **Admin console -> Models -> Reader** to
  keep them off it.
- **Local Ollama models now get 16,384 tokens** instead of Ollama's own 4,096
  (on under 24 GiB of VRAM), unless a person or the admin sets a size. A larger
  context reserves more memory when the model loads. Size it down under
  **Models**, or with `INFERENCE_LOCAL_NUM_CTX`, on a machine short of RAM. A
  model that was already loaded at another size reloads once, on its first
  message after the upgrade.
- **A person's own context size stops applying to local Ollama models** once
  the admin sets one (in **Models**, or `INFERENCE_LOCAL_NUM_CTX`). Their value
  stays stored and applies again if the admin unsets it. It still applies to
  models the app does not size (Ollama cloud models). The admin's Local/Cloud
  mark on a provider decides only what counts as cloud usage: an Ollama the
  deployer hosts is sized whichever way it is marked.
- **The Deployment section no longer lists "Reading model".** The reader is set
  in **Models**, and the Overview's Reader line shows what it resolves to.

### Changed

- **Voice input listens better, and a clip it can't understand no longer stalls it.**
  The local engine's voice activity detector threshold is 0.4, not 0.5, because 0.5
  cut real speech out of volunteer recordings (median Tamil error 0.24 against 0.14).
  `temperature=0` stops Whisper's retries: stock `small` on 8 Sinhala clips took 27 s,
  not 171 s, and the worst Tamil clip 2.7 s, not 18.2 s. English came out word for word
  the same. A model that fails on a recording now says so, instead of a server error.

### Fixed

- **Pictures survive a conversion.** **Images: Embed** in the Convert dialog cropped
  each picture and then threw it away: the Markdown got an invisible placeholder.
  The option is now **Keep**: each picture is saved beside the document as a PNG and
  shows in **MD** view, for anyone who can read the document, without adding a byte
  to the text that is searched or sent to the model. **Describe** keeps them too.
  Tiny pictures aren't kept, and a repeated one is saved once.

- **A local Ollama model no longer silently loses the start of a long chat.**
  Ollama loads a model at 4,096 tokens on a machine with under 24 GiB of VRAM
  unless the request names a size, and the app trimmed history against the
  model's maximum (for example 131,072), so it never trimmed and Ollama cut the
  prompt without a word. Every request to a self-hosted Ollama model now names
  a size (16,384 unless set) and history is trimmed to it.
- **The reader no longer makes Ollama reload the chat model.** Each reader
  batch asked for a context size of its own, and Ollama reloads a loaded model
  whenever a request's size differs, so chat and reader calls alternating on
  one local model reloaded it each time. A turn now uses one size for the chat
  and for a reader that is the same model, and a different self-hosted reader
  keeps its own size. A batch is cut to fit that size.
- **History is trimmed for a model that reports no window.** A model whose
  provider gave no context window was never trimmed. An admin can now declare
  one (**Models -> Declared context windows**, or
  `INFERENCE_<NAME>_CONTEXT_WINDOW`), and the Overview says "Unknown" until
  one is declared.
- **A reader on a model the app doesn't size sends no context size** (Ollama
  cloud models, `kind=openai` providers); it used to send one per batch. Those
  models get the window their provider reports, and each batch is cut to fit it.
- **A file opened from a folder can be indexed.** Index on a Markdown or
  text file opened with **Open folder** used to refuse ("open the file
  itself with Choose File"). The reader now keeps the file's bytes when it
  opens it, so Index uploads that file, and it gets its own server copy and
  chat. A file in "Your Library" with the same name is still never used in
  its place.
- **Docling conversion shows its progress.** The Convert button used to say
  "Converting" until the whole PDF was done. It now shows **Queued** while the
  upload's own indexing of the PDF's text runs first (the two share the
  document's lock), **Preparing** while Docling loads its models, **Converting 3/40** as pages finish, then
  **Assembling** and, when pictures are described, **Enriching 2/5**. The
  server stores Docling's latest report in `documents.conversion_progress`
  (migration 022) and `GET /v1/docs/{id}` returns it. A conversion Docling
  fails on now offers **Retry convert** with the reason, as a failed upload
  did, instead of a plain **Convert**.
- **Project chat finds a document named with its number.** The project map
  lists documents as `17. "README.md"`. Next to names that start with their
  own number (`10-pbx.md`), the model wrote `17-README.md`, and every tool
  answered "Unknown document" until the turn ran out. A tool now takes the
  number and the name together, or the name in quotes, as long as both name
  the same document. Its "Use a number or name from the list" error lists
  them the way the map does.
- **Project chat: a document that isn't searchable yet is named as such by
  every tool.** `search_documents` answered "Unknown document" for a project
  document still indexing (or failed), so the model kept guessing; it now
  says `Document 16 ("…") isn't searchable yet.`, as the other tools did.
- **The search and page tools describe the chat they're in.** A project chat
  was told `search_documents` "searches the open document" and
  `read_document_pages` "reads the open document"; they now say they reach
  the project's documents, named by the number or name in the project map. A
  one-document chat's tools no longer offer a document field that was
  ignored. Measured side by side against the previous wording on the cloud
  model (3 repeats): project eval 33/42 against 32/42, document eval 27/27
  both.

### Docs

- **Every living document was checked against the code (2026-11-01).** Screens
  that moved are named where they are now (Settings, the admin console's sections),
  and claims that had stopped being true are gone: sharing and project members
  being API-only, a Make admin button, roles being "owned by the app" (they are
  Keycloak realm roles), a browser mode with no backend, pins having no system
  prompt ahead of them, a Vite proxy to Ollama, and more. **Docs → DEPLOYMENT**
  gains worked examples for vLLM, Unsloth, OpenAI and Claude.

## [2.4.0] - 2026-10-25

**Ask a whole project.** A chat can cover every current document in a
project, and each fact names the document and page it came from. **Web search
asks first:** the assistant offers a search on a card you can edit, and
nothing leaves the server until you press **Search the web**. Also: Settings
opens as a window, the narration keeps playing in every view, the chat sits
beside the page on a wide screen, and there's a profile with a picture and
your signed-in browsers. **A write is now committed before its response is
sent**, which fixes v2.3.0's known issue.

Behavior changes: web search no longer runs on its own (`CHAT_WEB_SEARCH=auto`
restores that); `POST /v1/tools/web_search` returns results without page
summaries; auto-read is off by default. Two migrations (`020`, `021`), both
additive. The compose Keycloak image moves to 26.8.0. Release notes:
[docs/Release_notes/RELEASE_NOTES_v2.4.0.md](docs/Release_notes/RELEASE_NOTES_v2.4.0.md).

### Added

- **Settings is a window, not a page.** It opens over whatever you have open
  (tabs: Profile, Voice & reading, Chat, Appearance, Connection, Access
  tokens), so changing the voice or turning thinking off no longer stops the
  narration or a reply. A browser left on the old Settings view opens the
  reader.
- **The narration plays in every view.** Chat, Library and Admin show a small
  header control (pause, stop, back to the page). Opening another document
  pauses it. One voice at a time: reading a reply aloud pauses the narration.
- **Chat beside the page.** In the reader on a wide screen, the chat opens in
  a column next to the page; **Ask page** and **Ask AI** on a selection land
  there instead of switching views.
- **Profile.** A profile picture (cropped and shrunk to 256 px in the browser,
  stored in the new `user_avatars` table, migration 020), a **Manage your
  account** link to the sign-in provider's account page (Keycloak's account
  console by default; `OIDC_ACCOUNT_URL` overrides or hides it), and the list
  of signed-in browsers with **Sign out** and **Sign out everywhere else**.
  `PUT`/`DELETE /v1/auth/me/avatar`, `GET /v1/users/{id}/avatar`,
  `GET /v1/auth/sessions`, `DELETE /v1/auth/sessions/{id}`,
  `POST /v1/auth/sessions/sign-out-others`; `/v1/auth/me` adds `name`,
  `first_name`, `last_name`, `username`, `avatar_url` and `account_url`.
- **Admins find people by part of a name.** Adding a project member or
  sharing a document, a site admin gets type-ahead over every account (emails
  shown, accounts awaiting approval included) whatever `USER_DIRECTORY_MODE`
  says; with the default `exact` mode they used to need a full email address.
  In every mode, "First Last" typed together matches the full name.
- **Admin → Defaults.** An admin sets what auto-read, the read-aloud timing,
  thinking, the voice and the reading speed are for anyone who hasn't chosen
  them. People keep their own choice; **Apply to everyone** replaces it the
  next time each person opens the app. `GET /v1/settings/defaults` (any
  signed-in user), `GET`/`PUT /v1/admin/defaults`,
  `POST /v1/admin/defaults/{name}/apply-to-everyone`.
- **Sessions end when unused.** `SESSION_IDLE_HOURS` (default 12; 0 = off)
  ends a sign-in the browser hasn't used for that long. `SESSION_TTL_HOURS`
  (168) stays the absolute cap.
- **Ask a whole project.** **Ask about this project** on a project page
  (Library → Projects) starts a chat about all of the project's current
  documents; the chat's scope chip reads **Project: *name***. The assistant
  gets a map of the project (each document's name, pages and headings),
  searches across the documents as one ranked list, and tells you which
  document and page each fact came from. The chip also takes a project from
  inside any chat (**Choose a project…**), and the chat list shows a project
  chat's project. A project you can no longer see reads **Project
  unavailable**; the next message is refused with "This project doesn't exist
  or you don't have access." and the chat goes back to no project. Documents
  still being indexed are listed but not searchable yet; old versions are
  never searched.
- **Citations and source chips name the document.** In a project chat a fact
  is cited **(Guide.md, page 7)** and the link opens that document at that
  page; joined citations, page lists and ranges count. The chips under a
  reply are grouped by document (**Guide.md · p. 3 · p. 6**).
- **A reader goes through many pages for one goal.** For "every command, in
  order" the assistant hands the pages to a separate small model call that
  returns only the facts, each with a quote the app checks against the page
  and drops if it isn't there. `extract_from_documents` reads up to
  `CHAT_EXTRACT_MAX_PAGES` pages a call (the closest to the goal when there are
  more) and lists what it didn't read. It also reads the web pages the
  assistant picks. Set `READER_MODEL=chat` on a CPU-only Ollama so no second
  model is loaded. Its model calls count toward the person's daily token
  budget and show in the admin's usage figures, using the provider's token
  counts, or an estimate (characters ÷ 4) when it reports none.
- **Web search asks first.** By default the assistant can only offer a web
  search: a card, **Search the web?**, shows its reason and the query in an
  editable box, with **Search the web** and **Not now**. Yes runs exactly the
  query on the card, for that one answer; a different search needs a new
  card. Facts from the web cite their site, **(example.com)**, and the pages
  read show as links under **Web sources**. `CHAT_WEB_SEARCH=ask|auto|off`
  sets the starting mode.
- **Admin → Chat options → Web search.** *Ask first*, *Search without
  asking* or *Off*, for everyone, from the next message. It says whether the
  value was set there, comes from `CHAT_WEB_SEARCH`, or is the default, and
  **Use the server setting** hands control back to the server setting.
  `GET`/`PUT /v1/admin/chat-options` (`PUT {"web_search": "ask"|"auto"|"off"|null}`;
  `null` resets).
- **Code blocks, outlines and table cells are searchable.** A Markdown code
  block is its own passage on the page it sits on, so a command can be found
  and read; each document's headings (or a PDF's bookmarks) are stored as its
  outline. Existing documents are re-chunked in the background on first use;
  only text with no embedding yet is embedded. Migration `021` adds
  `chat_sessions.scope_project_id` and `doc_outlines`.
- New settings, all with defaults in `.env.example` and
  [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): `CHAT_PROJECT_MAP_CHARS` (6000),
  `CHAT_PROJECT_MAX_TOOL_ROUNDS` (5), `CHAT_PROJECT_FUSION_DEPTH` (50),
  `CHAT_SEARCH_PER_DOC` (2), `CHAT_EXTRACT_MAX_PAGES` (12),
  `CHAT_EXTRACT_OUTPUT_CHARS` (4000), `CHAT_WEB_SEARCH` (`ask`),
  `READER_MODEL`, `READER_INPUT_CHARS` (12000), `READER_OUTPUT_CHARS` (1200),
  `READER_MAX_CONCURRENCY` (2) and `READER_TIMEOUT_S` (60).
- API: chat turns accept `context.project_id` (an id sets the chat's project,
  `null` clears it, absent keeps it) and `context.web` (`{query}`, the
  approved search); session list and record carry `scopeProject`.

### Changed

- **The compose Keycloak image is 26.8.0** (was 26.0), and **Docling must be
  2.142 or newer** (`requirements-docling.txt`, installed only when the
  backend is built with `WITH_DOCLING=true`).
- **Auto-read is off by default, and replies are read once complete**
  (were on, and while streaming). Existing browsers forget their stored value
  for these two once, because until now every setting saved its default on
  first load as if it had been chosen.
- **A setting stores only a choice.** One you never touched follows the
  current default (the admin's, else the built-in), and changing one model
  setting no longer saves the others' defaults with it.
- **Web search asks first by default.** It used to run on its own whenever
  SearXNG was configured. A deployment that wants that again sets
  `CHAT_WEB_SEARCH=auto` (or an admin picks *Search without asking*).
- **`web_search` lists results; it no longer fetches or summarizes pages.**
  A result is its title, site, address and snippet. Reading a page is
  `read_web_pages`, through the reader, which takes the passages that match
  the goal from anywhere on the page (it used to cut each page at its first
  6,000 characters). **`WEB_SEARCH_MAX_PAGE_CHARS` is no longer read.**
  `POST /v1/tools/web_search` follows: it returns `{title, url, site,
  snippet}` per result, not `{title, url, summary, source}`. Nothing in the
  app calls it, but it is public API. `WEB_SEARCH_SUMMARY_MODEL` and
  `WEB_SEARCH_SUMMARY_TIMEOUT_S` remain only as fallbacks for `READER_MODEL`
  and `READER_TIMEOUT_S`.
- **The "Use this document" chip became the scope chip.** One menu: *No
  document*, *This document: name*, a project, or *Choose a project…*.
- **The assistant may fill a gap from general knowledge,** if it says the
  part isn't from the documents and gives it no page, and it offers a web
  search when the answer needs current or outside facts. It used to be told
  never to fill a gap from memory. This applies to a single document too.
- **Search matches part of a query.** When no passage has every word, passages
  with at least half of the query's informative words rank (document chats
  too).
- **Read Selection and Ask AI no longer float over the Chat view,** where they
  covered the Send button. To hear a reply, use its own **Read aloud** button.
  A selection already being read keeps its **Stop**, at the top of the view.

### Fixed

- **Words in a Markdown table cell can be found.** Cells ran together
  (`OIDC_ISSUERhttp://x` was one word); they are now separated in the
  searchable text. The reader's pages don't move.
- **Leaving Chat no longer stops the reply.** A deliberate effect aborted the
  stream and its read-aloud whenever you left the Chat view (and the narration
  stopped on leaving the reader); both now carry on.
- **A text page fits beside the chat.** Text and Markdown pages were sized
  to the window (80 vw), and a page wider than its column was cut off on the
  left, out of reach of the scrollbar; they now size to their column, and an
  oversized page scrolls from its left edge.
- **A write is committed before its response is sent.** Every route took its
  database connection with FastAPI's default "request" scope, which commits
  only after the response and its background tasks: an immediate re-read could
  miss the change (measured 3 of 30; now 0 of 60), and each running index held
  one of the 10 pool connections until it finished. Connections are now
  `scope="function"`, and a test fails any route that forgets.
- **Cancelling an audiobook stops the server.** Cancel aborted the browser's
  requests, but the server synthesized every cancelled page anyway, holding
  the one Kokoro lock: a one-word read right after Cancel waited 76.8 s (now
  0.3 s). The server checks between sentences and before taking the lock. The
  audiobook also shows progress while it reads the document, can be cancelled
  then, and has a Cancel item in the narrow-screen menu, which had none.
- **Thinking "off" turns thinking off on OpenRouter.** "Off" was sent as
  nothing, and OpenRouter then applies the model's default, which for many is
  on. It is now `reasoning: {"effort": "none"}` for a model OpenRouter lists
  as reasoning (not for one whose reasoning is mandatory).

## [2.3.0] - 2026-10-17

**Access tokens can be limited** to what they're for: read aloud, documents,
chat or admin, with an expiry. **The read-aloud extension works again** on a
server with sign-in on, and on strict-CSP sites such as GitHub. One behavior
change: with `FRONTEND_ORIGIN` unset, **no other website may call the API from
a browser** (it was `*`). One migration (`019`, additive). Release notes:
[docs/Release_notes/RELEASE_NOTES_v2.3.0.md](docs/Release_notes/RELEASE_NOTES_v2.3.0.md).

### Added

- **Scoped access tokens.** Settings → Account asks what a new token may do:
  **Read aloud** (the default; the TTS routes only), **Documents & projects**
  (everything `reader` covers, read aloud included), **Chat**, **Admin**. Only
  the kinds the account holds are offered. A token's scopes narrow its
  owner's current capabilities in `get_current_user`, so every route honours
  them, and they never add to the account. Scoped tokens can't create, list or
  revoke tokens (403 `token_scope`), so a leaked one can't mint a
  replacement. Tokens made before 2.3.0 keep full access and are listed as
  **Full access (old)**.
- **Token expiry in the app:** 30 days, 90 days, 1 year (default) or Never.
  The list shows each token's access, last use and expiry.
- API: `POST /v1/auth/tokens` takes `scopes` (omitted = full access, as
  before) and rejects a scope the account lacks or an expiry in the past
  (422). `GET /v1/auth/tokens` returns `scopes`. `GET /v1/auth/me` adds
  `scopes` and `read_aloud`.

### Fixed

- **The token list shows a token as soon as it's created**, and drops it as
  soon as it's revoked. It re-read the list right after each change, and the
  server can answer a write before committing it (see Known issues in the
  release notes), so the new token was sometimes missing until a reload.

- **The read-aloud extension works with sign-in on** (extension 0.2.0). Before,
  it sent no credentials, so every read on a server with sign-in on failed
  with 401, while the popup's dot still showed green. Its options page now
  takes an access token (create one under Settings → Account), kept in
  `chrome.storage.local` on that computer only. Synthesis runs in the
  extension's service worker: a request carrying a token from an ordinary web
  page would fail the server's CORS check, and the worker's host permission
  skips it. The token never enters the page. **Test connection** and the popup
  check the token through `/v1/auth/me`: green means a read will work, amber
  means the server refused you, and the line under the title says why. A
  server that isn't on `localhost` gets a site-access prompt from Test
  connection.
- **Read-aloud plays on strict-CSP sites** such as GitHub and `claude.ai`. The
  toolbar played its audio from the page, whose `media-src` policy refused the
  `blob:` audio without an error: the toolbar said "reading" and stayed
  silent. The toolbar is now an extension page in an iframe, which plays under
  the extension's own policy, and no extension code is loaded into the page.
  Dragging follows the pointer even when it outruns the bar.

### Changed

- **CORS: unset `FRONTEND_ORIGIN` now allows no cross-origin browser caller**
  (was `*`). The wildcard existed for the read-aloud extension, and it let any
  website drive your Kokoro endpoint from JavaScript. The SPA is same-origin
  and the extension now calls from its service worker, so neither needs it.
  **Upgrade note:** a page on another origin that calls the API from a browser
  stops working until its origin is listed in `FRONTEND_ORIGIN`, or `*` is set
  to keep the old behavior. Read-aloud extension 0.1.0 is among them; reload
  the extension to get 0.2.0.

## [2.2.0] - 2026-10-12

Projects become **team spaces with roles** (Reader, Contributor, Maintainer,
Owner), managed in the app. A revised file becomes **a new version** of a
project's document, with its history kept; chat and search see only current
versions. The backend can run **in a container**. Document chat searches whole
pages and exact words. Breaking API changes and five migrations, one of them
(`018`) without a down step: take a `pg_dump` and read **Upgrade notes** first.
Release notes:
[docs/Release_notes/RELEASE_NOTES_v2.2.0.md](docs/Release_notes/RELEASE_NOTES_v2.2.0.md).

### Added

- **The backend runs in a container.** A `Containerfile` (Python 3.13, the
  Kokoro voice model baked in, Docling optional) and a `backend` service in
  `docker-compose.yml` with host networking and `data/` and `logs/`
  bind-mounted from the host. A host OS upgrade no longer moves the Python
  under the app.

- **`./startup.sh quickstart [--single-user]`** takes a fresh clone to a
  running app in one command, with no host Python: it writes a local-dev
  `.env`, starts the stack and runs the frontend dev server. Re-running it
  resumes after a failure.

- **`./startup.sh start`, `stop`, `rebuild`, `logs` and `enable-autostart`**
  for live mode. `enable-autostart` brings a podman stack back after a
  reboot. `LOCAL_KEYCLOAK=auto|true|false` says whether `start` runs the
  compose Keycloak. `pytest -m container` builds and runs the real image.

- **Deployment limits on context size and keep-alive.**
  `INFERENCE_NUM_CTX_MAX` (default 32,768 tokens) and
  `INFERENCE_KEEP_ALIVE_MAX` (default 30 minutes) cap what a user's
  Settings page can ask an Ollama model for; the page offers only values
  within them.

- **"Use this document" switch.** A chip above the chat box shows the open
  document; click it to chat without the document in this chat (no search,
  no document tools). Kept per chat and per user; pins still work.

- **Source chips under answers.** A reply that used the open document shows
  the pages it came from as chips ("Sources: p. 3 · p. 8"); click one to open
  that page. They appear even when the model forgets to write "(page N)".
  When nothing in the reply matches a page, the chips show the pages that
  were searched, labelled "Searched (not cited)".

- **`CHAT_PREFETCH=auto|on|off`** controls the search the app runs before
  the model. The default, `auto`, runs it only for a model that can't search
  the document itself; a model with tools searches for itself. Measured on
  `gemma4:e4b`: 9/9 without the pre-search, 5/9 with it (handed passages,
  it answered from them and missed facts they didn't hold). The eval takes
  `--prefetch auto|on|off` for one run.

- **Passages found before the model runs arrive as a search result, not as
  part of your message** (with `CHAT_PREFETCH=on` and a model with tools).
  Text planted in a document can no longer pose as something you wrote.

- **An assistant profile for the deployment.** Admins give the assistant a
  name, personality, tone and house rules in the admin console's new
  **Assistant** section, with a preview of everything the model receives.
  A deployer can ship it as a file instead (`CHAT_ASSISTANT_PROFILE_FILE`).
  It comes first in every chat; the app's own rules about documents and
  tools follow it and take precedence.

- **The assistant follows one strategy for each message.** Small talk and
  "say that more simply" get a direct reply, without searching. Questions
  that could be about the open document are searched in the document before
  the web, and the assistant checks that a passage actually answers before
  using it. Live questions (news, prices, weather) go to the web. It also
  knows the document search isn't a web search engine, so it searches with
  short phrases and exact names, labels and numbers. Follow-ups now refer to
  your previous answer: the app's clock line no longer leads your message
  (today's date is in the assistant's instructions instead).

- **Windows startup script.** `startup.cmd` (and `startup.ps1`) do on
  Windows what `startup.sh` does on Linux and macOS: `init`, `up`,
  `up-with-dev-auth` and `down`. They run on the PowerShell built into
  Windows 10/11, with no execution-policy change needed. See README §3,
  "On Windows".

- **Open a Library document in the reader.** Each Library row has an
  **Open** button that fetches the document from the server and opens it
  like a file you picked; Index and chat work on it straight away. Someone
  a document was shared with, or who sees it through a project, can now
  read it and ask about it; before, sharing only added a line to their
  list. The route behind it, `GET /v1/docs/{id}/file`, answers 404 to anyone
  who can't read the document.

- **Click a citation to open that page.** When a reply used a document, its
  "page N" and "(page N)" citations are links: clicking one opens that
  document in the reader at that page, fetching it from the server if it
  isn't the one open. If you can no longer read it, a notice says so and
  you stay in chat. Replies that used no document are unchanged.

- **The model can read whole pages.** Asked "what's on page 12?" or about
  a table a search pointed to, the model reads up to 3 whole pages of the
  open document at once. It gets the exact text instead of a
  1,500-character excerpt. The limit per read is `CHAT_READ_PAGES_MAX_CHARS`
  (default 12,000).

- **An evaluation you can run against your own model.**
  `scripts/eval_doc_qa.py --model <id>` asks the model five questions about
  a document with planted facts, through the real chat path, and reports
  for each whether it found the fact, cited the right page, or said the
  document doesn't cover it. The five cover one fact, a two-step trail, a
  table label, a page read, and a fact that isn't there.

- **Projects for teams, with roles (A0).** Every project has members with a
  role: Reader (read the documents), Contributor (also file their own
  documents), Maintainer (also remove documents, rename, manage members up to
  Maintainer) and Owner (everything, including Owners and deleting the
  project). A project keeps at least one Owner. Library → Projects lists your
  projects; a project page has Documents, Members and Activity tabs.
- **Find people to add or share with.** Type a name or a full email address.
  `USER_DIRECTORY_MODE` (exact | domain | open), `USER_DIRECTORY_DOMAINS` and
  `USER_DIRECTORY_SHOW_EMAIL` decide who can be found; the default finds people
  only by their full email.
- **Share a document from the Library.** A Share button on documents you
  uploaded; see and stop existing shares.
- **Project activity history.** Who added or removed whom, role changes,
  renames, documents filed and removed. `PROJECT_EVENTS_RETENTION_DAYS`
  (default 0 = keep forever).
- **Admin: every project and recovery.** Admin → Projects lists all projects
  with their owners; "Ownerless only" and "Add me as Owner" recover a project
  whose last Owner was deleted. Per-user project limits
  (`PROJECT_LIMIT_PER_USER`, default 20) and `PROJECT_CREATION`
  (readers | admins). Enroll takes username, first and last name.

- **Document versions in projects.** A revised file becomes a new version of a
  project's document instead of a second document: upload it from the
  document's ⋯ menu, or file a same-named file and choose *Add as new
  version*. Each document keeps its history: open any version, restore one
  (it comes back on top; nothing is lost), delete an old one, or merge two
  documents that are really one. The Library and the project listings show
  only current versions; if you open an old version, chat answers from it and
  says it's an old version. An old chat's citation opens the version it
  quoted, labelled, and the reader shows an old-version banner with a link to
  the current one.
  Activity records who added, restored, merged or deleted versions.

### Changed

- **Kokoro uses the CPU build of ONNX Runtime (`onnxruntime`).** The
  OpenVINO build in `requirements.txt` never actually ran: `kokoro-onnx`
  also installs `onnxruntime`, both write the same `onnxruntime/` folder,
  and the app fell back to CPU without saying so, on Linux and in the
  image. The image is about 500 MB smaller. To accelerate a bare-metal
  install, swap the build as the README's Hardware Acceleration section
  shows, then check the startup providers line.

- **`up` / `up-with-dev-auth` run the backend container on your working
  tree** (code edits apply on restart). `BACKEND_RUNTIME=venv` keeps the
  bare-metal backend, from the shell or as the checkout's default in `.env`. Docling moved to `requirements-docling.txt`. Every
  compose service now uses `restart: always`, because podman's boot service
  restarts only those. Generated secrets are 64 hex characters, made without
  Python.

- **Python 3.12 or 3.13 is required** (was 3.10–3.13): the chat server
  already used a 3.12 function, so on 3.10 and 3.11 the stream-close path
  failed. `startup.sh` and `startup.cmd` now look for 3.12/3.13 only and say
  how to install one (`uv python install 3.13`).

- **Logs rotate by time.** `server.log` and `audit.log` start a new file at
  midnight (`LOG_FILE_ROLL_OVER_TIME`), keeping `LOG_FILE_BACKUPS` old ones.
  `LOG_FILE_MAX_MB` is gone.

- **`POST /v1/docs/{id}/search` answers 409 `reindexing`** ("This document
  is being re-indexed for the current search model. Try again shortly.")
  while a document is rebuilt for a new embedding model, instead of
  comparing vectors from two models.

- **"Keep model warm: Always" now means up to `INFERENCE_KEEP_ALIVE_MAX`**
  (30 minutes by default), and a context size above `INFERENCE_NUM_CTX_MAX`
  is reduced to it: on a shared server both used memory for everyone. A
  single-user deployment can lift them (`-1` and `0`). Saved settings keep
  working; the Settings page shows the capped value.

- **The model can follow a trail through the document.** An answer can now
  use up to 3 rounds of tool calls (`CHAT_MAX_TOOL_ROUNDS`, was 1). For
  example, it can find the dataset a chapter uses, then search for who
  collected it. Guard-rails:
  - a per-answer limit on tool results (`CHAT_TOOL_RESULT_BUDGET_CHARS`);
  - an identical repeated call isn't run twice;
  - web search refuses queries that copy the document's text, so document
    text isn't sent to the web.

  While it works, the reply shows what it is doing, and "Still searching…
  (round n)" from the second round on.

- **The whole of every page is searchable.**
  - Long pages are split into overlapping parts of about 1,200 characters (`CHUNK_MAX_CHARS`, `CHUNK_OVERLAP_CHARS`). Before, the bottom half of most PDF pages was never embedded.
  - Text is embedded with the prefixes the embedding model was trained with (`search_document: ` and `search_query: ` for nomic-embed-text; `EMBEDDING_DOCUMENT_PREFIX` and `EMBEDDING_QUERY_PREFIX` for other models).
  - Documents indexed before this change are rebuilt in the background the first time they're used, and stay searchable meanwhile.

- **Search finds labels and names, not only meaning.** The document search
  also matches the exact words of the query, in any language. "Table 4.2",
  "MIMIC-IV" or "§3.1" are found even where meaning-based search ranks them
  low.

- **Document search returns evidence, not noise.** The document search
  tool is now called `search_documents`. It leaves out weak matches
  (`CHAT_SEARCH_MIN_SCORE`, default 0.45) and returns the rest nearest
  first, with no score or relevance label: measured, closeness can't tell a
  passage that answers from one that doesn't, so the model reads them to
  decide (docs/CHAT_WITH_PDF.md §6.5). It doesn't repeat
  a passage the model already has in the same answer, so a second search
  finds something new. Citations in chats saved before this change still
  open their document.

- **Breaking (API):** `PUT /v1/projects/{id}/members/{user_id}` now needs a
  body `{"role": "reader|contributor|maintainer|owner"}`; a body-less call is
  a 422. Project objects drop `is_owner` and `owner_user_id` for `my_role`,
  `member_count`, `doc_count`, `created_by` and `can`.
- Deleting a user no longer deletes the projects they created; only their
  memberships go. A project left without an Owner appears in Admin → Projects.
- Admins file and remove project documents only through a member role.
- People's username, first and last name are refreshed from the login token.
- Access-log lines no longer include query strings, so search and people-lookup
  text never reaches the logs.

- **API (breaking):** `PUT /v1/projects/{id}/docs/{doc_id}` returns
  `200`/`201 {document_id, version}` instead of an empty `204`, takes the
  query parameters `as_version_of` and `keep_both`, and answers
  `409 name_exists` / `409 older_version` until the caller passes one of them.
  `DELETE /v1/projects/{id}/docs/{doc_id}` is removed: use
  `DELETE /v1/projects/{id}/documents/{document_id}`, which removes the
  document with its history. New routes under `/v1/projects/{id}/documents`
  list documents and versions, upload (`…/versions`, `…/versions/from-library`),
  restore, delete a version, merge and remove.
- **API: Library and counts.** `GET /v1/docs` lists current versions only and
  its rows gain `newer_in`; the project chips on each row gain `document_id`,
  `version` and `versions_count`. `GET /v1/docs/{id}` gains `versions_in`.
  `doc_count` (project list, project page, admin console) counts documents,
  not versions.
- A project's name for a document is stored when it is filed and no longer
  changes when the filer renames or removes their own copy.

### Removed

- **The `DOCLING_ENABLED=true` line in `startup.sh`.** It was never
  exported, so it never reached the backend; `.env` controls Docling.

### Fixed

- **Uploading a large file no longer freezes your other requests.** Every
  request from the same login (cookie or access token) used to hang until
  the upload's indexing finished, about a minute for a big file. Signing in
  a request stamped "last seen" on the request's own database connection,
  and FastAPI keeps that connection open until the background indexing
  ends, so the stamp's row lock blocked the next request's stamp. The stamp
  is now committed at once on its own short connection, at most once a
  minute per session or token (`last_seen_at` / `last_used_at` are now
  accurate to the minute).

- **Windows bare metal:** the backend no longer crashes printing ✓ / → on
  a cp1252 console (UTF-8 console streams, and `PYTHONUTF8=1` in
  `startup.ps1`). Chat and documents work: uvicorn and `asyncio.run` now
  use a selector event loop, because psycopg can't use the Windows default.
  Postgres is reached at `127.0.0.1:5433` rather than `localhost`, which
  Windows tries as IPv6 `::1` first.

- **Log out ends the Keycloak session too.** The app cleared its OIDC session
  before reading the ID token it keeps for logout, so Keycloak never got the
  `id_token_hint`. It then fell back to a confirmation page or, with the
  checked-in dev realm, refused the return address ("Invalid redirect uri"),
  and the next "Sign in" skipped the password. The dev realm export now
  allows `http://localhost:8080` and Vite's `http://localhost:5173` for
  sign-in and after logout. It also no longer carries any real deployment's
  hostnames, which the docs and sample nginx configs now spell
  `chat.example.com` / `auth.example.com`
  (`docs/sample_configs/*.example.com.sample`).
- **Admin console on a phone:** user rows wrap instead of pushing Disable and
  Delete off-screen, and the budget and project-limit fields carry visible
  captions ("tokens/day", "projects"). The Library's project filter no longer
  runs past the screen edge with a long project name.
- **Project activity** reads "added themselves" / "changed their own role"
  when an admin adds or promotes themselves.
- An admin project limit above 2147483647 is refused with 422 instead of a
  500 from the database.
- Migrations 014–016 never recorded their version and re-ran (harmlessly) on
  every startup; every migration now records itself, and a test checks it.

- **Searching one document is exact, whatever else is in the library.**
  The search could lose the open document's best passages when other
  indexed documents were closer to the question. It now ranks only the
  open document's own passages. This affects both the automatic search
  before the model answers and the document search tool.

- **The model gets clear rules about the document, not hints mixed into
  your message.** The rules the model follows (answer from the document's
  passages, cite pages as "(page N)", say when the document doesn't cover
  something) now come in one system message that names only the tools it
  actually has. Text from the document is marked as quoted material, so
  instructions hidden in a PDF aren't obeyed. A small model is no longer told
  to call a tool it can't use on the last step of an answer (it used to reply
  with the tool call written out as text). Web search results are treated
  as information, never as instructions. A model whose chat template has no
  system role (e.g. Gemma 2 or Mistral 7B v0.1 served by vLLM) gets the
  rules at the start of your message instead, remembered per model.

- **A file opened from a workspace folder no longer borrows another
  document's index.** If "Your Library" held a different file with the same
  name, Index and chat used that file's server copy. Folder files have no
  server document of their own, and Index on one now says so ("open the file
  itself with Choose File to index it").

- **Read aloud never plays a sentence from the page you just left.** A clip
  still being made when the page changed (turning the page, opening another
  document, clicking a citation) used to be kept for the same position on
  the new page; it is now thrown away.

- **Everything the browser remembers belongs to the signed-in user.** After
  "Your Library", three more things were still shared by everyone who used
  the browser: old browser-only chats, the last workspace folder (which
  reopened for the next person), reading positions and the unsent chat
  message in the composer. Each now belongs to
  the user who signed in; the next user sees none of it. As with the
  library, a browser's existing chats, folder, positions and draft go to the
  first user who signs in after the update.

- **A provider refusal says what happened.** A free OpenRouter model that
  was rate-limited used to show "The model provider returned an error:
  Provider returned error". Now a `429` says the model is busy or
  rate-limited and to try again or pick another model (with the provider's
  own detail when it gives one), a rejected key (`401`) says an admin needs
  to check the API key, `402` says the account is out of credit, and `403`
  says the provider refused the request, with its reason (OpenRouter uses
  `403` for input its moderation flags).
  A refusal before any reply still isn't counted against the daily budget.
  OpenRouter is now verified end to end (paid Gemma 4 and Mistral Small
  3.2); `.env.example` and `docs/DEPLOYMENT.md` say the key goes in
  `INFERENCE_<NAME>_API_KEY` — a bare `OPENROUTER_API_KEY` is ignored.

- **Small server fixes and stale docs.** A model id that names a provider
  but no model (`local:`) is refused as not allowed instead of being sent to
  Ollama as a model called "local:". The startup sweep for chat turns whose
  worker died now logs how many claims it cleared, including ones whose
  reply had already finished. At shutdown, the server also waits for reply
  saves that start while it is waiting (up to the same 5 seconds).
  `docs/CHAT_WITH_PDF.md` and the README's endpoint table now describe the
  server-side upload and extraction pipeline instead of the old
  client-side chunk upload.

- **Reader console errors on opening a PDF.** Stepping pages or zooming
  quickly no longer logs pdf.js's "Cannot use the same canvas during
  multiple render() operations": the previous page render is cancelled
  first. A recent file on the welcome screen is no longer a button inside a
  button (it opens with Enter or Space too, and its remove control stays
  separate). The reader's read-aloud audio keeps each clip alive while it's
  loaded, instead of discarding it at the end of a sentence or page, which
  could make the browser fetch a discarded `blob:` URL
  (`ERR_FILE_NOT_FOUND`).

- **"Your Library" on the welcome screen belongs to the signed-in user.** It
  used to be one list per browser, so on a shared machine the next person to
  sign in saw, and could open, the previous person's files. Each saved file
  now belongs to the user who opened it, and each user sees only their own
  (the five-file limit is per user too). Files saved before this release go
  to the first user who signs in on that browser, so a single-user install
  keeps its library. Signing out only hides the list; nothing is deleted.

- **A tool call a model writes as text now runs instead of becoming the
  answer.** Small models such as `llama3.2:3b` often reply with
  `{"name": "search_document", "parameters": {...}}` as plain text, sometimes
  in a ```` ```json ```` fence, and that JSON was saved as the reply. The server
  now holds a step's opening text while it could still be such a call (at most
  2,000 characters); if it is one object naming a tool offered on that step
  and the provider sent no real tool call, it runs as a tool call and the JSON
  is neither shown nor saved. Anything else streams as before, and prose is
  never held. A model its provider has seen reject tools now reports no tool
  support (its picker loses the "tools" badge), so it is offered none and
  nothing it writes is taken as a call.

- **`web_search` page fetches are capped by size, time and type.** A fetched
  page is now streamed and cut off at `WEB_SEARCH_MAX_RESPONSE_BYTES` instead
  of being buffered in full first — a large file (e.g. a 111 MB PDF) no
  longer holds a chat turn open for minutes. Each fetch (redirects included)
  has a total deadline, `WEB_SEARCH_FETCH_TOTAL_S` (default 15s), and a
  non-text `Content-Type` (anything but `text/*`/`application/xhtml+xml`) is
  skipped before any of the body is read. The SSRF guard is unchanged.

- **The Index button no longer gets stuck on "Index" after opening a brand
  new file.** Opening a PDF, text, or Markdown file for the first time set
  the reader's file name before the file finished writing to IndexedDB; the
  effect that hashes the open document to check its backend status read the
  bytes back immediately, found nothing, and never retried, so the button
  stayed on "Index" for the rest of the session even after the server had
  indexed it — reopening the file was the only fix. The file now saves to
  IndexedDB first, and the reader opens only once that's done. If the save
  itself fails, the document still opens, with a toast: "Couldn't save this
  file locally — Index and chat about it may not work until you reopen it."

### Upgrade notes

- **Switching to the backend container:** run `./startup.sh stop` (or
  `down`) first. The first `start` builds the image (~1.3 GB of downloads,
  more with Docling). Existing `data/`, `logs/` and `.env` are used as they
  are, and documents uploaded before the switch still open (and ones
  uploaded in the container open after a rollback to the venv). On podman,
  run `./startup.sh enable-autostart` once for reboots; an empty
  `pod_natural-reader` left by the old layout can go (`podman pod rm
  pod_natural-reader`). Only `.env` (plus `HOST`/`PORT`/`WORKERS`) reaches the
  container, so move any key exported only in your shell into `.env`. The
  container runs on Linux x86_64; Windows and macOS keep the bare-metal flow.

- **Migration `014`** adds `documents.embedding_profile`. It is additive only.
- **Migration `015`** adds `doc_chunks.text_search`, a stored full-text
  column with a GIN index. Postgres rewrites `doc_chunks` once to fill it:
  on a large library the backend's first start after upgrading takes longer.
- **After upgrading, every indexed document is rebuilt once, in the
  background, the first time someone chats with it or searches it.** Its
  old chunks keep answering meanwhile. The rebuild re-embeds the whole
  document: expect about one embedding call per 1,000 characters of text, one
  document at a time.
- **Changing `EMBEDDING_MODEL` no longer needs a manual re-index**, as long
  as the new model has the same dimension (`EMBEDDING_DIM`). Each document
  rebuilds on first use. Until it does, it can't be searched: vectors from
  two models can't be compared.

- **Take a `pg_dump` before upgrading.** Migration `018` changes the primary
  key of `project_documents` and has no down step, so the dump is the only way
  back. Existing project documents become version 1 of themselves, with the
  names they show today. Existing duplicates are not merged automatically: use
  **Mark as newer version of…** on the Documents tab.
- **Custom scripts that call `PUT` or `DELETE /v1/projects/{id}/docs/{doc_id}`
  will break** (see Changed). The app itself is updated in the same release;
  nothing in `extension/`, `scripts/` or `deploy/` calls them.

## [2.1.0] - 2026-09-28

Chat runs **on the server**: the server builds the prompt, calls tools and the
model through configurable **model providers** (native Ollama plus
OpenAI-compatible servers), streams the reply and saves it as it goes.
Documents are **uploaded and indexed on the server** from their real bytes, and
can sit in several projects. Breaking API changes and three data migrations —
read **Upgrade notes** first. Release notes:
[docs/Release_notes/RELEASE_NOTES_v2.1.0.md](docs/Release_notes/RELEASE_NOTES_v2.1.0.md).

### Added

- **Server-side upload and indexing (A1).** The browser uploads the file
  (`POST /v1/docs`, multipart) and the server hashes it: a file the server
  already has is added to your library at once with no re-processing; a new
  one is extracted and indexed on the server with the reader's own page rules
  (committed parity fixtures), so citation page numbers match the reader.
  Upload caps `PDF_UPLOAD_MAX_MB` (50) and `TEXT_UPLOAD_MAX_MB` (10); refusals
  say why.
- **Library entries (A1).** Each person holds their own entry for shared
  content: **Remove from my library** removes only yours, and content is
  deleted when nobody holds it (plus a startup sweep). The Library shows
  "shared by …" and "via project" badges. Sharing a single document is
  API-only (`PUT`/`DELETE /v1/docs/{id}/shares/{user_id}`) until the
  project-management screen ships.
- **Content that other people use can't be changed under them.** Re-index and
  convert are refused with a plain reason when someone else holds the
  document ("Other people also use this document…") or a project does ("This
  document is in a project…"); an admin can still do it.
- **Audit log** (`LOG_AUDIT_FILE`, default `logs/audit.log`): who-holds-what
  changes (entries, shares, placements, garbage collection), IDs only.
- **New project from the Library.** Library → **New project** creates a
  project you own.
- **Documents can belong to several projects.** New `project_documents` join table
  (migration `010`, backfilled from `documents.project_id`, which is dropped).
  Link/unlink with `PUT`/`DELETE /v1/projects/{id}/docs/{doc_id}`; the Library shows
  one chip per project with add/remove.
- **Server-side chat.** Each turn runs on the server and streams typed events.
  The reply is saved on the server as it streams: if you stop it, close the
  tab, or lose the connection, the partial reply is kept and marked "Stopped";
  a chat whose reply is still being written elsewhere (another tab or device)
  shows "Still generating…" and refreshes until it settles. Any image you
  attach stays visible to the model for follow-up questions, including after a
  reload.
- **Model providers.** Native Ollama plus any OpenAI-compatible server (vLLM,
  OpenRouter, LiteLLM), configured in `.env` (`INFERENCE_PROVIDERS`). The
  model picker groups models by provider and shows what each model can do.
- **Stage 0.** The open document is searched before the model runs, and the
  reply shows "Used N passages from …"; the time is in the prompt.
- **Admin console: model providers at a glance.** The Deployment config
  section now lists every configured model provider (name, kind, host, and
  either a model count or "unreachable"); API keys are never shown. The old
  "Ollama URL" row is now "Embeddings (Ollama) URL", since that's the only
  thing it still configures.

### Fixed

- **Project owners can read documents members file into their project.** The read
  check only looked at `project_members`, and owners never get a membership row.
  "Can read" is now one SQL definition shared by every read path.
- **A saved model id whose provider was renamed is now migrated instead of silently
  mismatched.** The model picker used to show its first option while still sending
  the stale id underneath, which a provider rejects. The server also now refuses a
  model that isn't in its provider's own model list (`422 model_not_allowed`, "This
  model isn't available.") instead of forwarding it and surfacing a provider error.
- **The embedding model no longer appears in the chat model picker.** Picking it
  always failed; `GET /v1/inference/models` now omits `EMBEDDING_MODEL`.
- **Stopping a reply the moment you send it no longer locks the chat.** A Stop
  (or closed tab) before the reply started streaming used to leave the chat
  refusing new messages ("A reply is still being written in this chat.") for
  about a minute. The empty reply is now marked "Stopped" at once.
- **One stalled model provider no longer empties the model picker.** A provider
  that connects but never answers is now given 5 seconds to list its models,
  then reported unreachable; the other providers' models still show, and Send
  keeps working.
- **Prompts now fit strict chat templates (Gemma, Mistral and similar on
  vLLM).** The prompt has at most one system message, first, and user and
  assistant turns strictly alternate, as those templates require. Before, such
  a model rejected every chat from its second message with a provider error.
- **Long silent phases no longer get cut by a proxy.** While a tool runs or the
  model reads a long prompt, the server now sends a keep-alive every 15
  seconds, so a proxy's idle timeout (nginx 60 s, Cloudflare 100 s) doesn't end
  the reply early.
- **Replies that searched before answering are readable.** Text the model wrote
  before and after a tool call used to run together ("Let me search.The
  answer…"); each part is now its own paragraph.

### Changed

- **Breaking:** `PATCH /v1/docs/{id}` no longer accepts `project_id` (422), which
  also fails any tag change sent in the same request. `GET /v1/docs` and document
  status responses return `projects: [{id, name}]` (projects you can see; a doc's
  owner sees all of its links) instead of `project_id`/`project_name`.
- **Breaking: document upload is one multipart `POST /v1/docs`**, hashed by
  the server. The old register-then-send-client-chunks routes are gone; an
  old SPA gets a clear 404/405.
- **Breaking: `POST /v1/inference/chat` is removed.** Chat turns are
  `POST /v1/chat/sessions/{id}/turns` (server-sent events).
- **Breaking: `PUT /v1/chat/sessions/{id}` is removed.** The server writes
  messages itself; `POST /v1/chat/sessions/import` copies a legacy browser-only
  chat.
- **`GET /v1/inference/models`** returns objects `{id, provider, kind, name,
  capabilities}` instead of name strings.
- **Local mode (browser → Ollama directly) is removed.** Chat always goes
  through the server, which by default uses the same `OLLAMA_URL` as before.
- **Pins now sit near the top of the prompt** instead of just before your
  message, so providers can reuse cached work across turns.
- **The `current_time_date` tool is gone.** The current time is in every
  prompt.
- **`CHAT_PREFETCH_MIN_SCORE` default lowered from `0.75` to `0.6`**, measured
  against `nomic-embed-text`: at `0.75` the model missed the document answer
  and fell back to `web_search` every time in testing.
- **The daily token budget now charges stopped and failed replies too.** A
  reply you stop, or one that fails partway through, still counts against
  your daily token budget — the provider's own token count when it reported
  one, otherwise an estimate from the text length.

### Upgrade notes

- Migration `010` is the first migration that **drops data**
  (`documents.project_id`, after copying it into `project_documents`). The
  backend applies it automatically on its next start — not on merge. **Back up
  first**, e.g.
  `podman exec natural-reader-postgres pg_dump -U natural_reader natural_reader > natural_reader-pre-010.sql`
  (docker: same command with `docker exec`).
- **Deploy the SPA and the backend together** (rebuild + `deploy.sh` in the
  same window as the backend restart). Mixed versions lose data silently: an
  old SPA against the new backend gets a 422 on `PATCH /v1/docs` (the tags in
  that request are lost too); a new SPA against the old backend has no
  `PUT /v1/projects/{id}/docs/{doc_id}` route, so project links are silently
  dropped (logged to the browser console only).
- There is **no code rollback past 010** without restoring the backup.
- Migration `011` (content vs library entries) **drops `doc_grants` and some
  `documents` columns**: owners become upload entries, grants become shared
  entries. Back up first.
- Migration `012` marks every existing holding **unverified**. Right after the
  upgrade, **every document registered before 2.1 disappears from its holders'
  libraries, search and chat** (404); nothing is deleted. A holder gets it
  back by opening the file in the reader and pressing **Index** (that uploads
  it); the upload also restores the shares and project placements they made.
  Details: [docs/LIBRARY.md](docs/LIBRARY.md#upgrade-notes-migration-012).
- Migration `013` is additive: it runs on the next backend start. Back up
  first as usual.
- Deploy the SPA and backend together.
- A saved selection like `qwen2.5:7b` becomes `ollama:qwen2.5:7b`
  automatically.
- Proxies that buffer `text/event-stream` make replies appear all at once
  (see DEPLOYMENT.md).
- Audio attachments are still disabled in the UI (unchanged).

## [2.0.0] - 2026-09-23

Major release: Natural Reader becomes a **multi-user, authenticated, hosted
application**. Every API route now requires a principal (OIDC session or personal
access token); inference is brokered through a server-side gateway with per-user
budgets; documents gain a projects/grants sharing model with a browsable Library;
capabilities (reader/chat/admin) are Keycloak realm roles enforced end to end; and
the SPA is reorganized around a dedicated Settings page and a profile menu. The
API-auth change is breaking for pre-1.9.0 open deployments — see **Changed**.

### Added
- **Inference gateway (model router).** The SPA's chat no longer talks to Ollama
  directly — it goes through authenticated backend endpoints
  (`GET /v1/inference/models`, `POST /v1/inference/chat`) using the session cookie
  (or a PAT), so the previously unauthenticated browser→Ollama path is closed.
  The chat passthrough is **byte-faithful NDJSON streaming** (the SPA's tool loop,
  thinking-trace fallbacks, and image attachments are unchanged) behind a strictly
  validated request envelope — unknown fields are a 422, never a silent
  passthrough, and `/api/pull`/`/api/delete` & co. are unreachable through app
  auth. A new **Inference source: Server | Local Ollama** setting in the chat
  sidebar switches between the gateway (default) and the old direct mode.
  ([server/routers/inference.py](server/routers/inference.py), [src/lib/chatTransport.js](src/lib/chatTransport.js))
- **Model allowlist.** `INFERENCE_MODELS` (comma-separated) caps what the gateway
  serves — the SPA's model dropdown only offers allowlisted models and
  non-listed chat requests 422. Unset = all models (dev convenience). One config
  module (`server/services/model_router.py`) now owns every server-side model
  choice: chat allowlist, `SUMMARIZE_MODEL` (replaces `WEB_SEARCH_SUMMARY_MODEL`,
  which still works), and `EMBEDDING_MODEL`.
- **Per-user daily token budgets.** `INFERENCE_DAILY_TOKEN_BUDGET` sets a default
  daily prompt+eval token allowance (from Ollama's final-chunk real counts,
  UTC-midnight reset); over-budget requests get a 429 with remaining/reset detail
  that the SPA surfaces as a toast + a "N tokens left today" meter, and the send
  button disables at zero. Admins can override per user
  (`PATCH /v1/admin/users/{id}`) and view usage via
  `GET /v1/admin/inference/usage`. Aborted streams are never accounted; budget
  checks fail open if Postgres is down — chat never dies with the DB.
  (migration `007_inference_budgets.sql`, [server/services/inference_budget.py](server/services/inference_budget.py))
- **Multi-user auth (OIDC) + per-user data.** The backend is now multi-user:
  OIDC login (`/v1/auth/login|callback|logout|me`, any discovery-based provider,
  PKCE S256), JIT user provisioning (first login becomes the admin; others land
  `pending` until an admin activates them), DB-backed browser sessions and
  personal access tokens (`nrp_…`, sha256-at-rest, shown once — for the browser
  extension and scripts), per-user ownership of documents and chat sessions
  (other users' rows are 404s, not 403s), and admin user management
  (activate/disable/role; disabling hard-revokes sessions). The SPA is gated
  behind an auth screen per account state. Migrations `005`/`006`.
  Deep-dive: [docs/IDENTITY_AND_ROLES.md](docs/IDENTITY_AND_ROLES.md); user guide:
  [docs/USER_GUIDE.md](docs/USER_GUIDE.md).
- **Production deployment behind nginx + TLS.** New guide
  [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) covers serving the SPA + backend on one
  origin (`chat.example.com`) with Keycloak on its own (`auth.example.com`): two
  nginx vhost samples ([docs/sample_configs/chat.example.com.sample](docs/sample_configs/chat.example.com.sample),
  [docs/sample_configs/auth.example.com.sample](docs/sample_configs/auth.example.com.sample)), the five config
  values that must agree, and the traps (KC proxy headers, live-realm ≠ export,
  `COOKIE_SECURE`, `client_max_body_size`, stale QUIC). `docker-compose.yml` gains
  `KC_PROXY_HEADERS`/`KC_HOSTNAME` passthrough (empty by default) so Keycloak emits
  `https://` URLs and a matching `issuer` behind a TLS-terminating proxy. The two
  nginx samples now live together under `docs/`; the old
  `deploy/nginx/natural-reader.conf` is removed.
- **Local OIDC rig.** `./startup.sh up-with-dev-auth` runs a Keycloak container
  (realm `natural-reader`, seeded from `deploy/keycloak/realm-export.json`)
  whose realm state persists in the shared Postgres (schema `keycloak`,
  created on first volume init via `deploy/postgres/init/` — survives container
  recreation, so `sub` UUIDs and the app's `users.oidc_sub` links stay stable).
  Walkthrough: [deploy/README.md](deploy/README.md).
- **Security hardening** on the API surface: loopback-only default bind, strict
  `doc_id` (sha256 hex) validation blocking path traversal, SSRF guard on the
  web-search fetcher (public IPs only, re-checked per redirect hop), TTS request
  size caps, and startup guards that refuse insecure auth configs on
  non-loopback binds.
- **Capabilities: Keycloak realm roles enforced end to end.** Feature access is
  no longer a single `role` column — `reader`, `chat`, and `admin` are Keycloak
  realm roles mirrored into `users.capabilities` (migration `008`) and enforced
  deny-by-default on the feature routes (`require_capability`). The SPA reads
  capabilities from `/v1/auth/me`, gates the reader/chat/admin views on them, and
  re-probes on a `403 missing_capability`; an active user with no capabilities
  lands on a distinct "access not yet granted" screen rather than a broken app.
  Admins enroll users (creating the Keycloak user with an invite or one-time
  temp password, with a graceful fallback when SMTP is absent), edit
  capabilities, and disable/delete — all propagated to Keycloak, with a
  last-active-admin guard on every path that could remove the final admin and
  hard-fail (never fail-open) if the Keycloak write errors.
  ([server/auth/kc_admin.py](https://github.com/udaravima/natural-reader/blob/v2.0.0/server/auth/kc_admin.py),
  [server/auth/capabilities.py](https://github.com/udaravima/natural-reader/blob/v2.0.0/server/auth/capabilities.py),
  [src/components/admin/AdminConsole.jsx](src/components/admin/AdminConsole.jsx))
- **Document Library with a projects / grants sharing model (RAG Phase 0).**
  Documents move from strictly private to *shareable*: a document is readable by
  its owner, by members of a project it's assigned to, or by an explicit
  per-document grantee — writes stay owner-only, and non-readers still get a 404
  (never a 403 that would leak existence). New endpoints back it —
  `GET /v1/docs` (own / member / granted, with `q`/project/tag filters),
  `PATCH /v1/docs/{id}` (tags, project assignment, admin reassignment), owner-only
  project CRUD, project members, and per-doc read grants — with IDOR guards on
  cross-tenant project assignment. The SPA gains a **Library** page: list, search,
  project/tag filters, share indicators, and optional project + tags on
  upload/register. Migration `009` adds `projects`, `project_members`,
  `doc_grants`, and `documents.project_id`/`tags`. Access model:
  [docs/LIBRARY.md](docs/LIBRARY.md).
  ([server/routers/docs.py](server/routers/docs.py),
  [server/routers/projects.py](server/routers/projects.py),
  [src/components/library/LibraryPage.jsx](src/components/library/LibraryPage.jsx))
- **Consolidated Settings page + profile menu (app shell).** Voice & reading,
  chat & inference (with a per-model inference selector), connection, appearance,
  and account (personal access tokens) settings — previously scattered across the
  reader sidebar and chat sidebar — now live on one dedicated **Settings** view
  reachable from a header gear button and a new profile menu (identity, Settings,
  dark-mode toggle, log out). The reader sidebar keeps navigation only; the chat
  sidebar keeps the model picker and sessions. The chat composer draft also moved
  up to `App`, so it now survives switching tabs.
  ([src/components/settings/SettingsPage.jsx](https://github.com/udaravima/natural-reader/blob/v2.0.0/src/components/settings/SettingsPage.jsx),
  [src/components/ProfileMenu.jsx](src/components/ProfileMenu.jsx))

### Changed
- **Breaking: every API route now requires authentication.** Pre-1.9.0 the
  backend was open; now `/v1/*` (TTS, docs, chat sessions, tools, inference)
  resolves a principal from the session cookie or a Bearer PAT and denies by
  default. Deployments that relied on the open API must set `AUTH_ENABLED=false`
  (loopback only) or provision tokens. The SPA is same-origin with the backend
  (blank `apiHost`) — the only cookie-compatible setup; a stale `localhost`
  value is migrated away on boot.
- **nginx: delete the `/api/` block.** With the gateway live, Ollama becomes
  backend-only (loopback bind, nothing proxied). The reference configs
  (`deploy/nginx/natural-reader.conf`, `docs/sample_configs/chat.example.com.sample`) and the
  README example have dropped it; `proxy_buffering off` now matters on `/v1/`
  (that's where NDJSON streams).
- Server-side summarize (web_search) and embedding calls route through
  `model_router` instead of reading `OLLAMA_URL`/model env vars in each service.

### Fixed
- **Reader toolbar collapses into a "⋯" menu on mobile instead of running
  off-screen.** The PDF options bar was a single non-wrapping row, so on a phone
  the wide right-hand cluster (Fit/Width, Ask-page, and the converted-doc
  view/export controls) was pushed past the screen edge and became unreachable.
  Below the `md` breakpoint those secondary actions now collapse into a compact
  "⋯ More" dropdown (`PdfToolbarMenu`, mirroring the header's overflow menu); the
  bar also wraps as a fallback and uses tighter mobile padding. Desktop keeps the
  full inline toolbar unchanged. ([src/components/PdfViewer.jsx](src/components/PdfViewer.jsx),
  [src/components/PdfToolbarMenu.jsx](src/components/PdfToolbarMenu.jsx))
- **Enroll and delete buttons now show a busy state while their request runs.**
  Clicking "Enroll" (admin console) or "Confirm delete" (library) fired an async
  request with no visible acknowledgement — it felt like the click hadn't
  registered, and the button could be clicked again mid-flight. Both now disable
  and show a spinner ("Enrolling…" / "Deleting…") until the request settles,
  which also blocks accidental double-submits.
  ([src/components/admin/AdminConsole.jsx](src/components/admin/AdminConsole.jsx),
  [src/components/library/LibraryPage.jsx](src/components/library/LibraryPage.jsx))
- **Chat draft lost when switching tabs.** The SPA has no router — each view
  (reader/chat/library/admin) fully unmounts the others — and the chat composer's
  in-progress text lived in `ChatView`'s local state, so leaving chat and coming
  back discarded a half-typed message. The composer's draft (and pending image
  attachments) now live in `App`; the text draft is persisted (it survives a
  reload too), while attachments are kept in memory to avoid packing base64 blobs
  into `localStorage`. ([src/components/ChatView.jsx](src/components/ChatView.jsx),
  [src/App.jsx](src/App.jsx))
- **Founder lockout on a fresh Keycloak realm ("account is active but has no
  access yet").** Capabilities are Keycloak realm roles mirrored into
  `users.capabilities`, and login sync treats Keycloak as authoritative — so a
  founder whose Keycloak user had **no realm roles** was wiped to zero
  capabilities on login and locked out, with the seed-admin bootstrap unable to
  save them: setting `BOOTSTRAP_ADMIN_EMAIL` routes the founder through the
  email-claim path (no capability floor) instead of the first-login force-grant,
  and the app's self-heal that re-assigns the roles in Keycloak is a no-op unless
  `KC_ADMIN_CLIENT_ID`/`KC_ADMIN_CLIENT_SECRET` are set. The checked-in
  `deploy/keycloak/realm-export.json` now assigns `admin-user` the
  `reader`/`chat`/`admin` realm roles **directly** (applied on a fresh import),
  and the trap + a recovery runbook are documented in `docs/DEPLOYMENT.md`
  (Trap 4), `docs/IDENTITY_AND_ROLES.md`, and `.env.example`. No code change —
  the fix is realm config + operator guidance.
- **OIDC callback 500 on an IdP error redirect.** When Keycloak bounced back to
  `/v1/auth/callback` with `error=...` instead of a `code` (an expired auth flow,
  a cancelled login, a denied consent), Authlib raised `OAuthError` and it
  surfaced as an unhandled **500**. The callback now detects an `error` param and
  catches `OAuthError` around the token exchange, redirecting to the SPA (which
  re-probes `/auth/me` → 401 → login) instead. ([server/routers/auth.py](server/routers/auth.py))
- **Logout "Invalid redirect uri".** The `natural-reader` client's
  `post.logout.redirect.uris` in `realm-export.json` was space-delimited;
  Keycloak splits that attribute on `##`, so both URIs were parsed as one bogus
  value and `post_logout_redirect_uri=https://chat.example.com/` matched nothing.
  Fixed the delimiter; documented the login-vs-logout allow-list drift (a live
  realm still needs the URI added by hand — `--import-realm` only seeds a fresh
  DB) in `docs/DEPLOYMENT.md` Trap 2.
- **Library view bounced back to reader.** `useViewModeGuard` permitted a view
  only when the user held a capability of the same name — but Library is
  intentionally ungated (no `library` capability), so opening it was coerced to
  the first held capability view. The guard now recognizes capability-free views
  (`CAP_FREE_VIEWS = ['library']`) and leaves them alone.
  ([src/hooks/useViewModeGuard.js](src/hooks/useViewModeGuard.js))

## [1.9.0] - 2026-08-10

### Added
- **Web search (`web_search` tool).** The chat model can now search the live web
  through a self-hosted **SearXNG** instance: for each result the backend fetches the
  page, extracts the readable text with trafilatura, and summarizes it with a small
  model (`llama3.2:3b` by default), returning per-result summaries the chat model
  synthesizes and cites. Fan-out is bounded by a semaphore like the embedding
  pipeline, and a page that fails (timeout, paywall, blocked) degrades to its search
  snippet rather than dropping. The endpoint is synchronous (a tool call can't poll)
  and **SSRF-guarded** — only `http`/`https` to hosts resolving to public IPs, every
  redirect hop re-checked, so a result can't point the fetcher at your internal
  network or a cloud metadata endpoint. SearXNG runs from `docker-compose` bound to
  `127.0.0.1:18043` (API-only), and `./startup.sh up` bootstraps its config on first
  run. New env: `SEARXNG_URL`, `WEB_SEARCH_*` (see `.env.example`).
  ([server/services/web_search.py](server/services/web_search.py), [server/routers/tools.py](server/routers/tools.py), [src/lib/chatTools/webSearch.js](https://github.com/udaravima/natural-reader/blob/v1.9.0/src/lib/chatTools/webSearch.js))
- **File logging.** The backend now writes to a size-rotating `logs/server.log`
  (10 MB × 5 backups) alongside the console, and finally wires up the app's own
  loggers so `INFO` messages surface instead of being swallowed by the missing
  handler. Tunable via `LOG_LEVEL`, `LOG_DIR`, `LOG_FILE_MAX_MB`, `LOG_FILE_BACKUPS`;
  `logs/` is gitignored. ([server/logging_config.py](server/logging_config.py))
- **Per-model Ollama inference settings.** A new `Inference` block in the chat sidebar
  exposes four request parameters — **context window** (`options.num_ctx`), **keep-alive**
  (`keep_alive`, including *Always* = `-1`), **thinking level** (`think`), and **max reply
  tokens** (`options.num_predict`) — stored per model name, because a 9.7B and a 3B want
  different context sizes on the same machine. The thinking control replaces the old
  boolean toggle with five states: `Off`/`On` send booleans (identical to previous
  behaviour, and the old `enableThinking` preference migrates into it automatically),
  while `Low`/`Medium`/`High` send Ollama's graduated levels. A model that accepts the
  boolean but rejects a level is retried once with plain thinking rather than losing it.
  Every setting defaults to **unset**, which omits the key from the request entirely — so
  installing this changes nothing until you opt in. That is deliberate: Ollama already
  sizes context from available memory (4k under 24 GB, 32k at 24–48 GB, 256k above), and a
  hardcoded default would *downgrade* well-equipped machines. All of it is per-request, so
  no `OLLAMA_CONTEXT_LENGTH`, no systemd override, and no daemon restart is needed.
  ([src/hooks/inference.js](src/hooks/inference.js))
- **Context meter + truncation warning.** A `~3.3k / 16k ctx` estimate sits above the
  composer (amber past 75% of the window; no denominator when the window is left on Auto),
  and a cut-off reply now raises a toast naming the real token counts.

### Changed
- **SearXNG is bound to `127.0.0.1` and API-only.** The search container publishes on
  localhost instead of all interfaces (it's an unauthenticated meta-search), on a
  non-default port (`18043`), and its config drops the HTML output format — leaving
  only the JSON API the backend uses.

### Project
- Added an **MIT `LICENSE`** (the project had none) and a **`CONTRIBUTING.md`** plus a
  Contributing section in the README, making the terms of use and how to contribute
  explicit.

### Fixed
- **Silently truncated replies.** A reply could stop mid-sentence with the only evidence
  being `done_reason: length` inside a collapsed stats disclosure. The cause was that the
  chat engine never sent an `options` object at all, so Ollama applied its own default
  context window — a real case hit prompt 3317 + generation 779 = exactly 4096. The window
  is now configurable and exhaustion is surfaced, on both the initial response and the
  tool follow-up (whose history is strictly larger, and so more likely to overflow).

## [1.8.3] - 2026-08-09

### Added
- **Pinned chat context:** "Ask AI" on a selection (or "Ask page") now *pins* the
  excerpt to the conversation — it stays attached across follow-ups instead of
  being sent once. Multiple pins accumulate as removable chips, are saved with the
  chat session (restored on reload), and are bounded (max 6 pins / 12k chars).
  Whole-document breadth continues to come from semantic retrieval.
- **Chat tool scaffold.** Frontend tool-calling gained a `current_time`/date tool and
  the `web_search` tool stub, plus a refactor of the tool response structure that the
  1.9.0 backend builds on.

### Fixed
- Ask-AI context is no longer stranded at the front of a multi-turn chat (the model
  previously reported "no content attached" on follow-up questions).

## [1.8.0] - 2026-07-28

### Added
- **Chrome "Read Aloud" extension (`extension/`, v0.1).** A Manifest V3 browser extension that reads the selected text or the whole page aloud on any site through the same local Kokoro TTS backend the app uses (`http://localhost:8000`). Vanilla JS, **no build step** — load `extension/` unpacked. A floating Shadow-DOM toolbar (play/pause, stop, seek, voice, speed, drag, close) is injected on demand via the right-click menu or the popup; whole-page reads are split into ~30-sentence chunks and played back-to-back with prefetch-one-ahead, so audio starts after the first chunk instead of the whole page. Includes a popup (read buttons + backend status dot) and an options page (default voice, speed, backend URL, test-connection). Loopback-only host permissions; page/selection text is rendered `textContent`-only (XSS-safe); the backend is unchanged. Pure `shared/` modules are unit-tested (20 tests); built TDD via subagent-driven development. See [extension/README.md](extension/README.md); design spec + plan in [docs/superpowers/](docs/superpowers/).
- **Markdown folder workspace.** Open a folder (File System Access API, with a `webkitdirectory` picker fallback) so a Markdown/text document's cross-file links actually navigate: relative `.md`/`.txt` links open the target in the reader, `#heading` anchors scroll to the heading (via `rehype-slug` ids), and relative images render from the folder. Adds Back/Forward history with a header workspace badge; workspace state is persisted in IndexedDB (new v4 store) and restored on load (File System Access re-permission prompt, or a re-pick for the snapshot fallback). Link hrefs pass through a safe-scheme allowlist that rejects `javascript:` / `data:` / other dangerous schemes. New Vitest + Testing Library test infrastructure underpins it. ([src/lib/workspace.js](src/lib/workspace.js), [src/lib/WorkspaceContext.jsx](src/lib/WorkspaceContext.jsx), [src/components/WorkspaceLink.jsx](src/components/WorkspaceLink.jsx), [src/utils/resolvePath.js](src/utils/resolvePath.js))

### Changed
- **`startup.sh` modernised into a real lifecycle script.** Rewritten with `set -euo pipefail`, container-engine auto-detection (docker / podman), and pre-flight **version checks** (Node `≥20.19` or `≥22.12`, Python `3.10–3.13`) before it runs anything. Model downloads are now **atomic and idempotent** — the Kokoro ONNX model and voice pack are fetched to a `.partial` temp and moved into place only on success, and already-present files are skipped instead of re-downloaded. `up` starts the `run.py` backend under a pidfile; `down` — and Ctrl-C during `up` — **SIGTERM** the backend and bring the containers down cleanly via a trap (engine-aware, so nothing is left running). The README gained a tiered **Software Requirements** section.

### Caveats / known limitations
- **Extension site compatibility.** The extension works on ordinary pages (Wikipedia, blogs, docs) but can fail on sites with a **strict Content-Security-Policy** (e.g. `claude.ai`) — the content script's dynamic module import gets blocked and a small "could not start on this page" notice shows instead of the toolbar. It also only runs in the **top page**, so text inside a **sandboxed iframe** (e.g. an embedded artifact) reports "nothing to read", and the localhost fetch from an HTTPS page may be gated by Chrome's **Private Network Access** depending on Chrome version. These are documented in [extension/README.md](extension/README.md#site-compatibility-known) and slated for a follow-up (route synthesis through the service worker).
- **No highlight-follow** in the extension (no word-by-word highlight), and **loopback backend only** (`localhost` / `127.0.0.1`) — remote/hosted backends are not yet supported.

## [1.7.3] - 2026-05-23

### Fixed
- **PDF canvas went blank after toggling Reader ↔ Chat.** Toggling to Chat unmounts `PdfViewer`; toggling back mounts a fresh `<canvas>` DOM node, but the render `useEffect` only re-fired when `[pdfDoc, currentPage, scale, fileType]` changed — none of which moved on a view-mode toggle — so the new canvas stayed empty until the user manually stepped the page. Fixed by exposing `canvasRef` from `usePdfEngine` as a callback ref: every time the `<canvas>` attaches, a `canvasMountNonce` state bumps and the render effect re-paints the current page against the fresh node. ([src/hooks/usePdfEngine.js](src/hooks/usePdfEngine.js))

## [1.7.2] - 2026-05-23

### Fixed
- **Tablet header was cut off.** The secondary-action buttons hid at `sm:` (640 px) and the inline group did not have enough room between 640 px and 1024 px — the buttons that didn't fit were just clipped. Inline buttons now hide at `lg:` (1024 px) instead, and the `⋯` overflow menu activates `lg:hidden` so phones AND tablets / squeezed desktop windows reach every action through the dropdown. Full desktop (≥ 1024 px) layout is unchanged. ([src/components/Header.jsx](src/components/Header.jsx), [src/components/HeaderOverflowMenu.jsx](src/components/HeaderOverflowMenu.jsx))
- **Floating "Read Selection" / "Ask AI" buttons overlapped the mobile bottom nav.** Their `bottom-6` position sat directly on top of `MobileBottomNav`, so taps on the next-sentence / play buttons were stealing the floating-button area. Bumped to `bottom-24 right-4 md:bottom-6 md:right-6` so phones get clearance over the nav and desktop is unchanged. ([src/components/overlays/ReadSelectionButton.jsx](src/components/overlays/ReadSelectionButton.jsx))

### Changed
- **Distraction-free mode keeps basic playback controls visible.** The earlier bare "Exit" pill was too minimal for actual reading sessions. New floating pill at bottom-center carries **prev sentence / play-pause / next sentence**, a clickable **page-number input** (jump pages without leaving the mode), and **Exit**. In chat mode or with no document open, the pill collapses to just Exit. `F` still toggles the mode. New component [src/components/DistractionFreeBar.jsx](src/components/DistractionFreeBar.jsx).

## [1.7.1] - 2026-05-23

### Fixed
- **Chat session reload — messages appeared in the wrong order.** The save path bulk-inserts every message in one transaction (same `created_at`), and the user prompt + the empty assistant placeholder are created in the same `Date.now()` tick (same `timestamp`). The final tiebreak fell to `id`, where `a-<ts>` sorts before `u-<ts>` lexicographically — producing the `[response, query, response, query]` pattern. Fixed in two layers: the SELECT now adds a role-based `CASE` between `timestamp` and `id` (`user` before `assistant`) so existing saved sessions read back correctly without a migration, and `sendMessage` bumps the assistant's `timestamp + id` suffix by 1 ms so new pairs are monotonic without depending on the tiebreak. ([server/routers/chat_sessions.py](server/routers/chat_sessions.py), [src/hooks/useChatEngine.js](src/hooks/useChatEngine.js))

### Added
- **Distraction-free reading mode.** Press `F` (or click the new `Maximize2` button in the header) to hide the Header, sidebar, mobile bottom nav, and the PDF toolbar — leaving just the document content and a small floating **Exit** pill in the top-right. Persisted across reloads. Listed in the keyboard-shortcuts modal. Works in both reader and chat. ([src/App.jsx](src/App.jsx), [src/hooks/useKeyboardShortcuts.js](src/hooks/useKeyboardShortcuts.js))
- **Mobile overflow menu (`⋯`) in the header.** Several actions were `hidden sm:*` and simply vanished on phones (dark mode toggle, TTS-backend switch, page-audio download, audiobook export, keyboard shortcuts, home, distraction-free). They're now all reachable through a small dropdown rendered only on small screens (`sm:hidden`). Desktop layout unchanged. ([src/components/HeaderOverflowMenu.jsx](src/components/HeaderOverflowMenu.jsx))
- **Audiobook export — parallel page synthesis.** The page-by-page loop in `downloadBookAudio` now runs up to 3 page-synth requests in flight at once via a small worker-pool pattern. Pages are slotted by index so the final WAV concatenation preserves document order even though synthesis completes out-of-order. Cancel still works mid-pool. ([src/hooks/useTtsEngine.js](src/hooks/useTtsEngine.js))
- **Multi-worker uvicorn support.** `run.py` honours a new `WORKERS=N` env var (also `HOST` and `PORT`). With one worker the audiobook pipelining is a small overlap win; with N workers (each loading its own Kokoro model) it actually fans out across CPU cores so audiobook jobs scale roughly linearly. Trade-offs (RAM per worker, Postgres pool sizing, GPU caveat) documented in [docs/CHAT_WITH_PDF.md](docs/CHAT_WITH_PDF.md) §10.

### Caveats
- **Multi-worker uvicorn loads one Kokoro model per worker** (~300–500 MB on the ONNX-CPU build). Budget RAM accordingly; on a 4 GB host stick to 1–2 workers.
- **Postgres pool is per-process** — default `max_size=10` × N workers = up to 10 N connections. Default Postgres `max_connections` is 100, so re-tune above ~9 workers.
- **The mobile overflow menu only renders below the `sm` breakpoint** (640 px). It's deliberately invisible on tablets / desktops where the inline buttons handle the same actions.

## [1.7.0] - 2026-05-23

### Added
- **Docling PDF → Markdown conversion** — new backend pipeline that converts PDFs into layout-aware Markdown using [Docling](https://github.com/DS4SD/docling) (MIT, IBM/DS4SD). Click **Convert** in the PDF toolbar to open an options dialog with a **Fast / Standard / Accurate** quality preset (the Accurate path uses the VLM `granite_docling` pipeline when available), an OCR force-toggle for scanned PDFs, table extraction toggle, image handling (drop / embed-base64 / VLM describe), and an optional page-range limiter. After conversion the doc is automatically re-chunked and re-embedded from the cleaner Markdown text so retrieval picks up tables and headings the native pdf.js extractor was missing.
- **PDF ↔ Markdown reader toggle** — once a doc is converted, the PDF toolbar gains a small **PDF | MD** segmented control. **MD** swaps the PDF canvas for a new `MarkdownReader` that renders the docling output per page with anchored separators, syncs the toolbar's page number with whichever page is in view, and lets TTS / "Read selection" / "Ask AI" work on the cleaner text. Reader view is per-doc and persists across navigation.
- **Export converted Markdown** — Download icon in the toolbar (visible when `conversion_state='converted'`) saves the full document MD as `{filename}.md` via blob download.
- **Delete converted Markdown** — Trash icon (with confirm prompt) wipes `doc_pages` + the chunks/embeddings derived from them and resets `conversion_state` so the **Convert** button reappears. The retained PDF on disk stays in place so reconversion is one click.
- **Retained PDF on the server** — `POST /v1/docs/{id}/pdf` (multipart, ≤ `PDF_UPLOAD_MAX_MB`, default 50 MB) parks the bytes in `./data/pdfs/{doc_id}.pdf` so reconversion with different settings doesn't require a re-upload. New `DELETE /v1/docs/{id}/pdf` removes them. Deleting the document row cleans up the file automatically.
- **Per-message audio export in chat** — every assistant chat message gets an **Audio** action button (next to Read aloud / Copy). Click it to synthesize the whole message through Kokoro and download a `.wav` named after the active session title + assistant-message index (e.g. `Session Title_msg2.wav`). Shows an inline spinner while generating; only one message synthesizes at a time. Hidden when Kokoro isn't selected.
- **Audiobook export — full document as a single WAV** — new **Library** icon in the header (reader mode + Kokoro only) extracts every page's text and synthesizes them one page at a time via `/v1/batch_synthesize`, stitches the WAVs client-side into one file, and downloads `{filename}_audiobook.wav`. While exporting, the button morphs into a progress card showing `current/total` + the current label ("Synthesizing page 14…") with an **X** to cancel. Failed pages are skipped with a toast at the end instead of aborting the whole job. New client-side WAV concatenator (`src/utils/wavConcat.js`) parses RIFF chunks, reuses the first file's header, concatenates `data` payloads, and rewrites RIFF + `data` sizes.
- **Home button to return to the library** — new Home icon in the header (reader mode, doc open) stops TTS, drops the loaded document, clears the active doc id, and brings up the welcome screen with the recent-books list. Reading progress was already persisted, so reopening the doc resumes where you left off.

### Changed
- **MarkdownReader and MarkdownPageRenderer width** widened from `min(820px, 80vw)` to `min(1200px, 95vw)` so MD prose, tables, and code blocks have room to breathe on wide screens.
- **MarkdownReader no longer maintains an inner scroll container** — scrolling and page-nav scroll happen via the existing PdfViewer outer scroller. Combined with a small "programmatic-scroll quiet window" (`PROG_SCROLL_QUIET_MS = 800`), this fixes the feedback loop where a "next page" click was getting overridden mid-scroll by the IntersectionObserver. The observer now uses the viewport (`root: null`) and respects the quiet window.
- **Server schema** — new migration `server/sql/003_docling.sql` adds `documents.pdf_path`, `documents.conversion_state`, `documents.conversion_options` (JSONB), `documents.conversion_error`, `documents.converted_at`, and a new `doc_pages` table (`doc_id`, `page`, `markdown`). `_fetch_doc_status` now returns `conversion_state` / `converted_page_count` / `conversion_options` / `has_pdf` so the frontend can mirror the full lifecycle. Stale `conversion_state='converting'` rows are reset on startup the same way stale `state='indexing'` already was.
- **`_run_index_job` lock** renamed from `_index_locks` to `_doc_job_locks` and shared with `_run_convert_job` since they touch the same `doc_chunks` rows. The old `_get_index_lock` / `_index_locks` names remain as aliases.
- **Python deps** — adds `docling>=2.0` and `python-multipart` to `requirements.txt`. Docling pulls in transformers + torch (CPU); first conversion downloads layout/table model weights (~500 MB to ~2 GB total). Gate the feature with `DOCLING_ENABLED=true` env var so the rest of the server boots without the heavy stack installed.
- **Persistent storage** — `./data/pdfs/` is created on app startup and added to `.gitignore`. Set `PDF_STORAGE_DIR` to override.
- **ESLint config** — `globalIgnores` now also covers `.venv` and `node_modules` so vendored minified JS inside the Python virtualenv (e.g. the `mpire` dashboard's bundled bootstrap.js) doesn't pollute lint output.

### Fixed
- **MD-file zoom & toolbar controls now feel responsive** — the box is much wider, page next/prev actually scrolls to the requested page in the converted MD view, and the observer no longer fights programmatic scrolls.

### New endpoints
- `POST /v1/docs/{doc_id}/pdf` — multipart upload, persists raw PDF bytes for later reconversion.
- `DELETE /v1/docs/{doc_id}/pdf` — remove retained PDF bytes (keeps markdown + chunks).
- `POST /v1/docs/{doc_id}/convert` — `202 Accepted`; kicks off a docling background job with the supplied options.
- `GET /v1/docs/{doc_id}/markdown` (optionally `?page=N`) — returns the converted Markdown as `text/markdown`.
- `DELETE /v1/docs/{doc_id}/markdown` — wipe converted markdown + derived chunks/embeddings; doc row + retained PDF stay in place.

### Caveats
- **Docling conversion is heavy.** Standard preset on a 50-page text PDF takes a few minutes on CPU; Accurate (VLM) is slower still. The Convert button polls every 2 s for up to 20 min before warning the user. Cancel isn't wired yet — kill the backend if you need to abort.
- **Audiobook export is single-threaded** because kokoro-onnx is. A long book may take many minutes; the rest of the app stays usable while it runs.
- **WAV concat assumes identical PCM format across pages.** Since every page in a single export uses the same voice + speed, that holds. Don't change voice mid-export.
- **Page-range applies to conversion only**, not RAG retrieval. Search still returns top-K across all converted pages.
- **Reconverting a doc** wipes `doc_pages` then `doc_chunks` then re-embeds. The PDF on disk stays.

## [1.6.0] - 2026-05-16

### Added
- **Document Chat & RAG end-to-end** — five-PR arc that lets the local LLM see, search, and autonomously query the document you're reading. Full walkthrough at [docs/CHAT_WITH_PDF.md](docs/CHAT_WITH_PDF.md). Headline bits below.
- **Postgres + pgvector backend (PR 1)** — `docker-compose.yml` brings up `pgvector/pgvector:pg16` on host port 5433. New `server/db.py` runs an async `psycopg` pool with retry/backoff, applies file-based SQL migrations (`server/sql/001_init.sql`, `002_tool_calls.sql`) on startup, and resets any stale `state='indexing'` rows to `chunks_uploaded` so a crash mid-job is recoverable. Pool registers the pgvector codec per-connection so Python lists bind as `vector(...)`.
- **Chat sessions move to Postgres (PR 1)** — five new tables (`chat_sessions`, `chat_messages`, `chat_events`, `documents`, `doc_chunks`) and a `schema_migrations` version table. New endpoints: `GET/PUT/PATCH/DELETE /v1/chat/sessions/{id}`, `GET /v1/chat/sessions`. New `src/lib/sessionStore.js` abstraction merges Postgres (new) and IndexedDB (legacy read-only) under one API; writes always target Postgres, and editing a legacy IDB session forks to a fresh pg session leaving the original intact. Legacy IDB chats show with a small amber **LOCAL** badge in the sidebar.
- **Per-message doc context (PR 2)** — new toolbar **Ask page** button (sends the current page text, capped ~8000 chars) and new floating **Ask AI** action paired with the existing **Read Selection** button (sends the highlighted snippet). Both prefill a removable `DocContextChip` above the chat input and land in `useChatEngine.sendMessage(text, attachments, docContext)` as a synthetic system preamble. The chip persists on user messages so reloading a session re-renders the chip. Lazy sha256 of file bytes via Web Crypto (`src/utils/docHash.js`) gives every doc a stable `doc_id` independent of filename.
- **Manual document indexing (PR 3)** — `IndexButton` in the PDF toolbar runs `POST /v1/docs` (register) → `POST /v1/docs/{id}/chunks` (batches of 50) per file type: one chunk per PDF page, one per Markdown block (code blocks skipped), one per TXT pseudo-page. Idempotent on `(doc_id, text_hash)` so re-indexing is safe. New `extractAllChunks()` helper in `usePdfEngine.js` handles all three formats.
- **Embeddings + semantic retrieval (PR 4)** — `server/services/embeddings.py` wraps Ollama's `/api/embeddings` with `Semaphore(4)` concurrency and a 768-dim assertion (hard-locked to `nomic-embed-text` for v1). `POST /v1/docs/{id}/index` runs a FastAPI `BackgroundTasks` job under a per-doc `asyncio.Lock`, embeds chunks 16 at a time, and flips the doc state to `indexed` or `failed`. `POST /v1/docs/{id}/search` returns top-k chunks by cosine similarity (HNSW). Frontend polls status every 2 s (300-poll / 10-min cap). New **"Use whole document"** checkbox on the doc-context chip folds top-3 retrieved chunks into a second system preamble with bracketed `[1] (page 5) …` citations the model is told to use.
- **Autonomous tool calling (PR 5)** — once a doc is indexed and a tools-capable chat model is selected, the model gets a `search_document` tool in every `/api/chat` request and can decide on its own whether to invoke it. Tool-call loop is frontend-orchestrated (no backend changes): Ollama returns `message.tool_calls`, the frontend executes against `/v1/docs/{id}/search`, then re-POSTs `/api/chat` (without `tools`) so the model produces the final text answer. Single round-trip cap to prevent loops. Models without tool support silently ignore the field. Thinking + tools fallback: on a 4xx from the initial request, retry once without `tools` (keep thinking on) and toast once per session. A new transient `toolStatus` indicator ("🔄 Searching document…") shows on the streaming bubble, and a collapsible **🔎 ToolCallsDisclosure** mirrors the existing stats disclosure.
- **Pluggable tool registry** — `src/lib/chatTools/` houses one tool per file; each exports `{name, definition, when(ctx), execute(args, ctx)}` and the registry filters by `when(ctx)` on every send. Adding `web_search`, `read_url`, etc. later is one new file + one registry-index line. `src/lib/chatTools/_example.js` documents the shape end-to-end.
- **Persisted tool calls** — new migration `server/sql/002_tool_calls.sql` adds a `tool_calls JSONB` column on `chat_messages`. Each invocation is stored as `[{name, arguments, result_summary}]` so the 🔎 disclosure re-renders correctly on session reload.
- **docker-compose service** for Postgres so first-run is a single command.

### Changed
- **Python deps** — adds `psycopg[binary,pool]>=3.2`, `pgvector>=0.3`, `httpx>=0.27` to `requirements.txt`. Kokoro / TTS deps unchanged.
- **`useChatEngine` API** — now accepts `apiHost`, `apiPort`, `currentDocId`, `currentDocIndexState`. `sendMessage` gained a third `docContext` argument. Backward-compatible — old callers pass `null` and get pre-1.6 behavior.
- **`server/app.py`** — mounts two new routers (`chat_sessions`, `docs`), starts/stops the embedding HTTP client + DB pool around startup/shutdown.

### Caveats
- **Embedding dimension is hard-locked at 768** (`nomic-embed-text`). Switching models requires dropping `doc_chunks.embedding` and re-indexing every document. Per-model column sharding is on the roadmap; not in scope for 1.6.
- **Tool calling requires a tools-capable Ollama model** (qwen2.5, llama3.1+, mistral, gemma2, …). Other models still chat fine — the `tools` field is silently dropped server-side.
- **Backend down** still doesn't break chat: Ollama is independent, so streaming + TTS keep working. Only Postgres-dependent calls (session save, document register/search) return 503, with a one-time toast on the first failure.
- **Multi-iteration tool calls** are not supported — PR 5 caps at a single round-trip to prevent runaway loops. Multi-step agent workflows need budget/loop controls before they're safe.
- **No-chip retrieval** isn't wired — the "Use whole document" toggle only appears when a chip is attached. Autonomous tool calling (PR 5) covers the same ground without manual setup; a manual no-chip toggle stays on the deferred list.

## [1.5.1] - 2026-05-10

### Added
- **Markdown (`.md`) reader support** — drop or pick a `.md` / `.markdown` file and it joins the existing library alongside PDFs and `.txt` files. Renders properly via `react-markdown` + `remark-gfm` (headings, lists, code blocks, tables, blockquotes) instead of showing raw `**bold**` / `# heading` markup.
- **Paragraph-level highlight while reading** — the block (paragraph, list, heading, table, blockquote) containing the currently-spoken sentence gets a subtle background tint and auto-scrolls into view. Pagination is paragraph-aware: pages cap at ~40 sentences but always end on a block boundary. Block detection is AST-driven (`mdast-util-from-markdown` + GFM) so the highlight aligns with what react-markdown actually renders, including non-blank-separated headings and HRs. Offset-based block lookup keeps alignment correct under arbitrary nesting (e.g. nested lists inside list items).
- **Markdown-aware TTS for the reader** — sentences are passed through `mdast-util-to-string` per block before being handed to the TTS engine, so `**bold**` reads as "bold" (not "star star bold star star"), `[link text](url)` reads as "link text", and fenced code blocks are skipped entirely.
- **Library tile for markdown** — `.md` files in the recents list show a `FileCode` icon with a purple gradient to distinguish them from `.txt` (teal) and `.pdf` (blue).

## [1.5.0] - 2026-05-10

### Added
- **Image attachments in chat** — paperclip button, drag & drop onto the chat view, and `Ctrl + V` paste from clipboard. Files preview as thumbnails above the prompt and inside user bubbles after sending; attached images are sent to Ollama via the per-message `images: [base64]` field. Size cap 10 MB per image.
- **Same-origin / reverse-proxy support** — leaving the **Host** field blank in either sidebar now issues requests as relative URLs (`/v1/synthesize`, `/api/chat`, …) so an nginx/Caddy front can serve the frontend and proxy both backends from a single hostname. New `src/utils/url.js` helper centralizes URL construction and accepts bare hosts, `http(s)://`-prefixed hosts, or no host at all.
- **Model response stats footer** — every assistant bubble has a small collapsible `⚡ N tok · X.X s · Y.Y tok/s` line. Expanded view shows model name, total time, load time, prompt eval (tokens + time), generation (tokens + time + throughput), and `done_reason` when non-trivial. Pulled directly from Ollama's final NDJSON chunk.
- **Stick-to-bottom scroll** — chat list auto-tails new tokens only when the user is already near the bottom (within 80 px). Scrolling up pauses the auto-tail so you can read history during a long stream; returning to the bottom resumes it.
- **Reverse-proxy production deployment docs** — README now includes a worked nginx example covering both `/v1/*` and `/api/*`, plus notes on `proxy_buffering off` for streaming, Ollama Host-header allowlist (override or `OLLAMA_ORIGINS`), and serving `.mjs` files with the right MIME type so Firefox can load PDF.js's worker.
- **Security & Hardening section in README** documenting the threat model for client-side API calls and ready-to-paste recipes for HTTP Basic Auth, IP allowlist, rate limiting, and tighter Kokoro CORS. The sample nginx config (`docs/sample_configs/chat.example.com.sample`) ships the same recipes as commented-out blocks so applying them is copy/paste.

### Changed
- **Voice recording / audio attachments paused** — Ollama's image projector chokes on non-image bytes (`unknown data type` on raw audio), and there's no native audio path in the daemon for this gemma4 build. The mic button + `<VoiceRecorder>` component were removed from the visible UI, and audio files are filtered out of drop / paste with a friendly toast. Component files and utilities remain on disk so re-enabling is a small re-toggle once a transcription step (Whisper) lands.

### Fixed
- **Chat bubble horizontal stretch** — the stats footer's grid `1fr` second column was forcing the bubble's flex column to expand to its `max-w-[85%]`. Switched to `max-content` for both columns and added `w-fit` to the disclosure wrapper, so bubbles size to their actual content again.

## [1.4.0] - 2026-05-09

### Added
- **Local AI Chat (Ollama integration)** — new top-level Reader↔Chat toggle in the header. Streams responses from a local Ollama server (`/api/chat`), with model picker auto-populated from `/api/tags` and configurable host/port (default `localhost:11434`).
- **Plain text (.txt) file support** — drag, drop, or pick a `.txt` file to read it the same way as PDFs. Files are paginated into pseudo-pages of ~40 sentences and use the existing TTS, sentence highlight, library, and resume-progress flow. New `TextPageRenderer` component; `fileType` discriminator on library records.
- **Multi-session chat memory** — every chat is auto-saved to IndexedDB (new `chat_sessions` store, DB migrated to v3). Sessions list in the sidebar with switch / rename / delete; auto-named from the first prompt; LRU-capped at 50 sessions.
- **Per-session event log** — each session records `sent` / `received` / `aborted` / `error` events with timestamps. Viewable as a collapsible "Session log" section in the sidebar.
- **Per-message read-aloud controls** — every assistant bubble has a "Read aloud" button to start/stop TTS for that message specifically. Works with auto-TTS off; you can re-read finished messages later.
- **Per-message copy button** — one-click copy of any chat message (user or assistant) to clipboard, with toast confirmation.
- **Markdown rendering in chat** — assistant replies render as proper Markdown (lists, code blocks, tables, headings, links) via `react-markdown` + `remark-gfm`. User messages stay plain.
- **Reasoning model support** — toggle "Enable thinking" in the chat sidebar to send `think: true` to Ollama and surface `message.thinking` traces (for deepseek-r1, qwen3-thinking, gpt-oss, etc.). Thinking renders in a collapsible disclosure that auto-expands while streaming and auto-collapses once the answer arrives.
- **Streaming vs after-complete TTS modes** — toggle between reading sentences as they stream in, or waiting for the full reply. Mode is locked at message-start so toggling mid-stream applies to the next message.
- **Markdown-aware TTS** — chat speech strips Markdown markup (`**`, `__`, `#`, fenced code, link URLs) before synthesis, so the audio reads visible text only — no more "star star bold star star".
- **Collapsible chat sidebar sections** — Settings, Sessions, Conversation, and Session log are independently collapsible with their own scroll containers, plus an outer scroll for the whole sidebar.

### Changed
- **TTS engine refactor** — extracted reusable `synthesizeText`, `playChatUrl`, `playChatSpeech`, and `stopChatPlayback` helpers; the chat side composes them on its own audio channel (`chatAudioRef`) so chat playback and reader playback can never collide. Reader playback is now gated by an `enabled` prop and pauses automatically when switching to chat mode.
- **Bounded chat TTS prefetch** — chat synthesis now mirrors the reader's pattern: only the current sentence plus the next two are in flight at any moment. Eliminates the cascading per-sentence timeouts that previously caused chat TTS to stop after a few sentences on long replies.
- **Centralized toast + IndexedDB transactions** — single transaction in `saveBook`/`updateBookMeta`, fewer round-trips, race-condition-free. Toast helper consolidated in `App.jsx`.

### Fixed
- **Stop button for chat TTS** — clicking Stop on a chat message now silences audio immediately, drops queued sentences, and resets the playback chain (previously the in-flight sentence and queued ones kept playing).
- **Long chat replies cutting off mid-message** — the prefetch bound (above) prevents Kokoro's serialized inference from timing out queued sentences and silently skipping them. Replies after horizontal rules and other mid-message structure now read all the way through.

## [1.3.0] - 2026-03-05

### Added
- Health check endpoint (`GET /v1/health`) for frontend availability detection.
- Configurable API request timeouts and unlimited batch timeout toggle.
- Collapsible settings section in the sidebar.
- Duplicate synthesis request prevention (deduplicates in-flight fetches).
- Backend auto-failover with toast notification when Kokoro is unreachable.

### Changed
- **Major refactor**: Frontend split into modular React hooks (`usePdfEngine`, `useTtsEngine`, `usePersistedState`, `useKeyboardShortcuts`, `useMobileDetect`, `useTheme`).
- **Major refactor**: Backend restructured from single `server.py` into a `server/` package (`app.py`, `endpoints.py`, `model.py`, `schemas.py`).
- Entry point changed from `python server.py` to `python run.py`.
- Removed verbose TTS endpoint logging for cleaner server output.
- State management optimized — removed unused variables and refined `useState`/`useEffect` patterns.

### Fixed
- **TTS auto-continue on page change** — reading now automatically continues on the next page without needing to pause and replay. Fixed race condition where the playback loop would re-run with stale text from the previous page.
- **StrictMode double-run** — playback index update reordered to prevent React StrictMode from skipping sentences.
- Improved `useEffect` dependency linting across hooks.

## [1.2.0] - 2026-02-02

### Added
- GPU support for Kokoro TTS (CUDA, OpenVINO for Intel Arc/NPU).
- "Continue from here" and "Selective Read" features in PDF Reader.
- Batch synthesis endpoint (`/v1/batch_synthesize`) for merging audio.

### Fixed
- UI overlaps on mobile devices.
- PDF frame resizing and header layout issues.

## [0.1.0] - 2026-01-31

### Added
- Initial release
