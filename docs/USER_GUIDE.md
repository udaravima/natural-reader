# User Guide — accounts, the library, chat and the admin console

This is the **end-user guide**: signing in, your account, personal access
tokens, the admin console, the Library and projects, chat, and the daily token
budget. (For developer internals see [ARCHITECTURE.md](ARCHITECTURE.md) and
[IDENTITY_AND_ROLES.md](IDENTITY_AND_ROLES.md); reading features are covered in
the [README](../README.md).)

- [Signing in](#signing-in)
- [Where things live: Settings, profile menu, Admin](#where-things-live-settings-profile-menu-admin)
- [Listening while you do something else](#listening-while-you-do-something-else)
- [Profile: your picture, password and signed-in browsers](#profile-your-picture-password-and-signed-in-browsers)
- [Access tokens](#access-tokens)
- [Admin console (admins only)](#admin-console-admins-only)
- [Library: documents on the server](#library-documents-on-the-server)
- [Projects and people](#projects-and-people)
- [Chat: models and streaming](#chat-models-and-streaming)
- [What the assistant remembers about you](#what-the-assistant-remembers-about-you)
- [Attaching a text file](#attaching-a-text-file)
- [Speaking a message](#speaking-a-message)
- [Asking a whole project](#asking-a-whole-project)
- [When the assistant offers a web search](#when-the-assistant-offers-a-web-search)
- [The daily token budget](#the-daily-token-budget)
- [FAQ](#faq)

---

## Signing in

Open the app and you'll get a sign-in screen. Clicking it sends you to your
organization's login page (Keycloak or whatever identity provider your
deployment uses); after logging in you land back in the app automatically.

Depending on your account state you may see one of these screens instead:

| Screen | Meaning | What to do |
|---|---|---|
| **Your account is awaiting approval** | Your account was created on first login but an admin hasn't activated it yet | Ask an admin to activate your account |
| **Your account is active but has no access yet** | Your account has no permission to use any part of the app | Ask an admin to give you one |
| **Your access has been disabled** | An admin disabled your account | Contact an admin |
| **Can't reach the server** | The server is down or unreachable | Press **Retry**, then check with whoever runs the deployment |

You stay signed in on that browser until you click **Log out** in the
**profile menu** (top-right of the header), until you haven't used it for 12
hours, or for at most 7 days (both are your deployment's defaults:
`SESSION_IDLE_HOURS`, `SESSION_TTL_HOURS`).

## Where things live: Settings, profile menu, Admin

Use the view switcher near the top left to move between Reader, Chat and
Library. On narrow screens, tap the current view’s icon to see the choices.
Your profile stays at the top right. On phones, open it to reach **Settings**.

Under **Settings → Appearance → Theme**, choose **Classic** (the default),
**Black Forest**, **Polar Bear**, or **Polar Bear by day, Black Forest by night**.
The combined theme follows the **Dark mode** switch. The choice is saved in
this browser. With a custom theme, the forest also appears on the welcome
screen, in an empty chat and behind the sign-in card. Turn off **Forest on start
screens** to hide it and keep the colours. Opening a document removes the scene.
With reduced motion the scene stays still. Without WebGL the colours still work.

Under **Settings → Appearance → Voice animation**, pick one of eight
looks. It is used for the floating button that pauses a reply being read aloud,
for [Talk](#talking-with-the-assistant), and for the play button under a page on
a phone, which moves to the voice that reads the page. The first four take the colours of
your theme; the last four keep their own. **Movement** sets how much it moves
with the voice, from **Still** to 150%. If your device asks for less motion, it
stays still. Both choices are saved in this browser.

**Since v2.17.1**, long sidebar lists have a search box.
**Find a chat** searches saved session titles. **Find a chapter** searches
the PDF outline. Both appear when there are more than eight entries.
Clear the search to see the full list again.

- **Notifications** — the **bell** near your profile: what finished or went wrong
  while you were elsewhere. See [Notifications](#notifications-the-bell).
- **Profile menu** — your picture (or a person icon) at the top-right of the
  header. Your name, **Profile**, **Settings**, **Phone lines** (for someone who
  manages one), the dark-mode toggle, and **Log out**.
- **Settings** — a window over whatever you have open, from the header
  **gear** or the profile menu, so the narration, a reply being written and
  your place in the document all carry on underneath. Tabs: **Profile**,
  **Voice & reading**, **Chat**, **Talk** (for someone who may use Talk),
  **Phone** (for someone who may call a verified line),
  **Appearance**, **Connection** and **Access tokens** (the only place tokens
  are created). **Esc**, the **×** or a click
  outside closes it; it opens on the tab you used last.

  **Voice** on **Voice & reading** holds all 50 of Kokoro's voices, grouped by
  language: open it and type to find one, and the play button beside it previews it.
  Each reads its own language best. Sinhala and Tamil have no voices of their own, but
  any voice can read them, and English words among them stay English. Try the Hindi
  voices first. Japanese voices read kana but not kanji. **Speed** is a slider from
  0.5× to 2×. It drags smoothly but pulls onto round values (every 0.05, and harder onto
  1×, the voice's own pace), so it usually stops on one; drag a little further for the
  values in between. Arrow keys jump to the next round value, Shift with an arrow moves
  by 0.01. A change applies from the next sentence; the reading carries on. **Volume**
  and the sliders under **Settings → Talk** pull onto round values the same way.
- **Admin** console — a separate view opened from the **shield** button in the
  top view switcher (Reader / Chat / Library / Admin). Only admins see it. Where the
  row of views doesn't fit (a screen under 1024 px wide), one
  button shows the open view's icon: tap it for the others.
  **No token creation happens here.**

## Notifications: the bell

Indexing a long document, a Docling conversion, or (for admins) re-embedding the
library can take minutes. You don't have to watch: when it ends, a notice waits for you
under the **bell** in the header, in every view. Nothing pops up over the page; the bell
only counts.

**What arrives, and to whom**

| Notice | Goes to | Needs action? |
| --- | --- | --- |
| A document finished indexing, or is converted and ready | the person who uploaded it, or asked for the Index, Retry or Convert | no |
| A document couldn't be indexed, or a conversion failed (with the reason) | that same person | **yes** |
| Re-embedding paused: the new embedding model stopped answering | every admin | **yes** |
| The library now uses the new embedding model | every admin | no |
| A document has failed to rebuild 3 times in a row (its old index still answers) | every admin | **yes** |
| The embedding model refused some passages, and they were shortened to fit | every admin | no |

**Reading the bell.** The number counts unread rows. It turns **amber** when one of
them needs action; otherwise it's blue. Open the list: notices that need action come
first, then the other unread ones, then the ones you've read, newest first in each
part. Opening the list marks nothing read.

**Groups.** Notices of one kind that arrive close together (each within 30 minutes of
the last) are one row: "5 documents finished indexing". Clicking a group marks all of
it read and opens it in place, one line per document; click a line to open that
document. Failures and finishes are never in the same group.

**Clicking a notice** marks it read and opens what it is about: the document in the
reader, or for an admin notice the console's **Models** or **Overview** section. A
document you no longer have says so, as the Library does.

**Resolved.** When the problem behind a needs-action notice goes away by itself (the
re-embed carried on, the document indexed on a later try), the notice says
**Resolved** and stops counting as needing action. It stays in the list until you read it.

**Mark all as read** at the top of the list clears the count.

**Cleanup.** Read notices are kept 30 days, unread ones 90; older ones are removed once
a day. Your administrator can change both (`NOTIFICATIONS_READ_DAYS`,
`NOTIFICATIONS_UNREAD_DAYS`). Notices are in the app only: no email.

On a screen under 768 px wide the header has no gear: open Settings from the
profile menu.

## Listening while you do something else

The narration keeps reading whichever view you open: Chat, Library, Admin or
Settings. Outside the reader, a small control in the header shows the
document and page with **pause**, **stop**, and the name, which takes you back
to the page being read. Pause keeps the control there; Stop removes it.
Opening a different document pauses the narration.

**Resuming across devices.** Open the same file from **From Library** on
both devices using the same account. The reader saves your page and
sentence on the server about every five seconds while you move through
the document. It also tries to save when you pause narration, hide the tab
or close the document.
Wait a few seconds before switching devices. Reopen the document to pick
up the latest position. Read aloud starts the saved sentence again.

A chat citation takes you to the cited page. If another device has already
saved a newer position, the older tab stops syncing and shows a notice.
Reopen from the Library to resume syncing.

If a save cannot be confirmed, keep the document open. You can keep
reading. Once connected, select **Retry save** to send your current page
and sentence. The reader checks for a newer save before updating the
position. If it finds one, reopen from the Library to use that position.
Closing or reloading before a successful retry can lose unsaved progress.
If sync was unavailable when you opened the document, reopen it from the
Library once connected.

**Local files and recent copies.** Picking a file from your device, a local
folder or the browser's recent files keeps reading progress in that browser.
For up to seven days, the reader matches your account, the filename and a
local fingerprint of the contents. Different files called `README.md` can
resume separately. Identical copies with the same name share a position.
Editing or renaming a file can start it on page one. Older positions saved
by name alone are skipped. Recent files still keep only the latest copy
under each name, so pick the original file again if needed. The first
Library open starts on page one if there is no server position yet.

**Offline listening (prototype).** While connected, choose a server voice,
pause narration and open **Reading preferences → Save page offline**.
Wait until the page appears under **Saved pages**. Repeat for the next
pages you want, up to 24 MiB of audio per tab. Use **Read aloud** as usual.
If the device reports it is offline, narration pauses before an unsaved
page. Keep this tab open. A suspended or discarded tab can lose its audio.

**Delete saved audio** stops playback and removes the saved pages after
confirmation. Changing document, voice or speed, reloading, leaving the
site or signing out also clears the saved pages. The browser keeps them
in memory only. The separate WAV export saves a file on your device
that you manage yourself.

**Sleep timer.** In Reading preferences, choose 15, 30, 45 or 60 minutes.
The clock starts immediately and keeps counting while paused. A moon marks
the preferences button until the timer ends. Open it to check the end time
or choose **Off**. At the deadline, active narration pauses. Press Read aloud
to resume. If your browser suspends the tab, the pause can happen late.
Stop, opening another document or reloading the tab clears the timer.

**Phone media controls.** Start a document with a server voice. On supported
browsers, look for **Natural Reader** in the system media controls. The app
leaves the document name out of the media title. Use **Pause** and **Play**
to hold and resume the current sentence. If the phone interrupts the audio,
return to the reader and press **Read aloud** to continue. The position is
kept while the same audio clip is loaded. A call can mute the sound while the
playhead keeps moving. Pause before answering if you can, or go back to
the last sentence you heard afterward.

Available buttons vary by phone and browser. If the system ignores Stop,
use the app's Stop button. Browser voices and suspended tabs may require
returning to the app. Background playback still needs a connection to
generate new sentences.

A reply you asked for keeps being written when you leave Chat, and is there
when you come back.

Three replies can be written for you at once, over all your chats (your server may
set another number). Start one more and the app says so and keeps your text: wait for
one to finish, or stop one.

**Chat beside the page.** In the reader, the **speech-bubbles button** in the
header opens the chat in a column beside the page: the same chats as the Chat
view, with its own model picker, **New chat**, and **Open in the Chat view**.
With it open, **Ask page** and **Ask AI** on a selection add the page or text
to it and keep you in the reader. It needs a wide screen; on a phone those
open the Chat view instead (the narration carries on there too).

**One voice at a time.** Reading a reply aloud pauses the narration, and the
header says **Paused for the chat reply**. Press **Read** (or the play button)
to carry on; that also stops the reply's read-aloud.

**Read Selection.** Select text in the reader and **Read Selection** reads it
aloud (**Ask AI** beside it sends it to the chat). The two buttons don't show
in the Chat view, where they covered the Send button: to hear a reply, use the
reply's own **Read aloud** button. A selection still being read when you
switch to Chat keeps its **Stop** at the top of the view.

## Profile: your picture, password and signed-in browsers

Open **Profile** from the profile menu (or the Profile tab in Settings).

- **Picture:** **Add a picture** takes any image; it is cropped to a square
  and shrunk to 256 px in your browser before upload. It shows in the header.
  **Remove** takes it away.
- **The picture of your sign-in account** (your Google picture, for example)
  shows by itself about a second after you sign in, if your admin has
  [turned that on](PROFILE_PICTURES.md). It follows that account until you add
  or remove a picture here. **Use my sign-in picture** goes back to it.
- **Name, email, password and two-step sign-in** belong to the account you
  sign in with (Keycloak), and your name and email here follow it each time
  you sign in. **Manage your account** opens that account's own page, where
  you change them.
- **Signed-in browsers** lists each browser signed in to your account (marked
  **this browser** for the one you're using), when it was last used, and a
  **Sign out** for each other one, or **Sign out everywhere else**. That ends
  the browser's session here. A browser still signed in to your sign-in
  account can come back without a password until that ends too: end it under
  **Manage your account**.

## Access tokens

Open **Settings → Access tokens**. Your email and role (`admin` or `member`)
are on the first line.

Below that is the **token manager**: what the token may do (**Access**), when
it expires, a name box, a **Create** button, and your list of tokens. Each
line in the list says what that token can do, when it was last used and when
it expires, with a **Revoke** button.

### Why do these tokens exist?

Your normal login uses a **cookie** the browser attaches automatically —
perfect for the web app, useless to anything that isn't the app in your
browser. A **personal access token** is a long-lived secret
(`nrp_…`) that proves "I am this user" in a single HTTP header:

```
Authorization: Bearer nrp_your_token_here
```

Things that need one:

- **The Chrome read-aloud extension.** It can't do the interactive login, and
  it can't borrow your cookie. You paste a token into it once and it
  authenticates from then on.
- **Scripts, cron jobs, curl, notebooks** — anything calling the server's API
  outside a browser.

If you only use the web app itself, you never need a token. Creating one is
purely optional.

### Creating one

1. Open **Settings** and go to the **Access tokens** tab.
2. Under **Access**, tick only what the token is for. **Read aloud** is ticked
   by default, and that's all the extension needs.
3. Pick when it **Expires**: 30 days, 90 days, 1 year (the default) or Never.
4. Type a name (e.g. `my-laptop-extension`) and click **Create**.
5. The token appears once, with a **Copy** button. **Copy it now** — the server
   stores only a hash, so it can never be shown again. If you lose it, revoke
   and create a new one.

| Access | The token can | Your account needs |
|---|---|---|
| Read aloud | turn text into speech (the extension) | `reader` |
| Documents & projects | everything in the library and projects, people search, and read aloud | `reader` |
| Chat | chats and models | `chat` |
| Admin | the admin console's API | `admin` |

Only the kinds your account has are offered. A token never gets more than your
account: if an admin takes `reader` away from you, your read-aloud tokens stop
working too. **No token can create, list or revoke tokens**; only the signed-in
app can, so a leaked token can't make itself a replacement. Tokens made before
2.3.0 show as **Full access (old)**: they can do everything you can,
including managing tokens. Replace them with narrower ones and revoke them.

To use it in the extension: right-click the Read Aloud icon → **Options**,
paste the token into **Access token**, and click **Test connection**. It
should say *Connected as* your email. The token stays on that computer: the
extension keeps it in local storage, not in Chrome sync. If your server is not
on `localhost`, Test connection also asks Chrome to let the extension reach
it; allow it, or every read fails.

Treat a token like a password: anyone holding it can do whatever its access
allows, as you, until it expires, is revoked, or your account is disabled. Give
each device/purpose its own token with only the access it needs, so a leak
costs little and you can revoke them independently.

### Revoking

Click **Revoke** next to a token's name. Whatever was using it stops working
immediately. Revoking is the correct move for a lost laptop, a shared
screenshot, or just cleaning house.

## Admin console (admins only)

If you see a **shield** button in the top view switcher (Reader / Chat /
Library / Admin), you're an admin — click it to open the Admin console. (It's
that button only; the profile menu has no Admin entry.) It opens on
**Overview** and is split into sections, in a list down the left side. On a
phone the list becomes a picker at the top. With the list focused, **Up** and
**Down** move between sections (wrapping at the ends), **Home** and **End**
jump to the first and last.

| Section | What it holds |
|---|---|
| **Overview** | Whether the deployment works right now ([below](#overview-does-it-work-right-now)) |
| **People** | Every account, enrollment, roles, budgets, project limits |
| **Projects** | Every project, ownerless ones, taking one over |
| **Models** | The reader, context sizes, windows, which providers are local, which chat models are offered, the helper model, and the embedding model ([below](#models-the-reader-context-sizes-and-which-models-people-get)) |
| **Documents** | Limits on Docling conversion ([below](#documents-what-a-conversion-may-use)) |
| **Chat** | The assistant's profile, the web search mode and whether the microphone is on ([below](#speaking-a-message)) |
| **Defaults for users** | Defaults for speech and reading preferences, plus thinking for typed chats: the level people start with and the highest one they can pick. **Apply to everyone** beside a default replaces the choice each person made for themselves; it asks first |
| **Phone lines** | Numbers people can ring to talk to an assistant that knows one project: the line's extension, model and managers ([below](#phone-lines-calls-answered-from-a-project)) |
| **Usage** | Token use by model, by person and by day ([below](#usage-who-spent-tokens-on-which-model)) |
| **Activity log** | Recent account, project access and settings changes |
| **Deployment** | The deployment timezone, and the server's own values read-only |

**People** lists accounts 50 at a time. Select **Manage** to expand a person.
Their panel shows permissions, limits, project memberships and the last five
recorded changes affecting their account. **Sole owner** marks a project that
would lose its last owner if you deleted this person. The deletion preview
counts library entries and documents with no other holder at the time you
opened the panel. Deletion still requires typing the person's email.
Choose **Enroll a person** to open the enrollment form.

The list has three filters.

- **Search people** (the box that says "Name, email or username") finds
  accounts as you type, after a short pause (300 ms). It matches part of an
  email, username, display name, first or last name, or the two together
  ("Ada Lovelace"), in any letter case. The server does the searching, so it
  covers every account, not only the ones already on screen.
- **Status** (All, Active, Pending, Disabled) and **Capability** (Any, or one
  capability such as `docling`) narrow the list. They combine with the search:
  a person has to match all of them.
- A line under them reads "Showing 50 of 212": how many are on screen, and how
  many match. **Show more** loads the next 50. With nothing matching, the list
  says "No one matches."
- Changing someone (a button, a permission change, a budget) keeps your search
  and filters, and the rows you had opened with **Show more**, up to 200 rows;
  past 200 the list reloads as its first 200.

Each row has buttons per user:

| Button | Effect |
|---|---|
| **Activate** | Moves a `pending` account to active — the user can sign in (do this after you've vetted them) |
| **Disable** | Signs the user out **everywhere, immediately** and blocks them until reactivated. Their data is kept |
| **Delete** | Removes the account for good, once you type their email to confirm: sessions, tokens, usage, library entries, project memberships and chats go with it, and so do documents nobody else holds. Projects survive (ownerless if this was their last Owner). With the Keycloak service account configured, their Keycloak user is deleted too |

In **People**, select permission buttons on a person's row. A check mark means selected.
Review the email address and the proposed grants and revocations, then choose
**Confirm permissions** or **Cancel**. Activating or disabling an account also asks
for confirmation. `talk` gives someone [Talk](#talking-with-the-assistant), the spoken conversation in the chat; it adds to `chat` and `reader`, and alone it opens nothing. A change takes effect on their very next request, with no re-login; their open tab refreshes its view on the next page load.

**Enrolling someone.** The **Enroll a person** form creates an account before its owner ever logs in: their email and name, a status, a budget and permissions. With the Keycloak service account configured it also creates their Keycloak user and either emails them an invite or shows a one-time temporary password, once, to pass on. Without it, the row waits for its owner's first login with that email.

Notes:

- You can't disable or delete **yourself**, or remove your own `admin`, from
  this list — the controls are hidden or locked on your own row, and the server
  refuses to remove the last active admin.
- New users appear here automatically, as `pending`, the first time they log
  in.
- **Offboarding order matters.** To remove someone: click **Disable here
  first** — that signs them out everywhere and blocks their tokens — and only
  then delete them, with **Delete** here or in the login system (Keycloak).
  Deleting them in Keycloak *alone* does **not** remove them here:
  their account stays active, any already-issued tokens keep working, and that
  email address becomes permanently unusable (a new account with the same
  email will be rejected with "email already linked to another identity").
- **Capabilities live in the login system.** They are Keycloak realm roles, and
  each login copies them into the app. A confirmed change writes to Keycloak first when
  the server has the Keycloak service account (`KC_ADMIN_*`), so it lasts.
  Without that account a change lasts only until the person's next login. See
  [IDENTITY_AND_ROLES.md](IDENTITY_AND_ROLES.md#where-roles-actually-live-keycloak-realm-roles--userscapabilities).
- **A role given in Keycloak applies at the person's next login**, not on a reload.
  A confirmed change applies at once. A realm set up before a role existed has to be given
  it by hand once (**Realm roles → Create role**): `docling` from 2.5, `talk` from
  2.6. Until then the error says which role to create.
- **Only the permissions you changed are updated**
  on the person as they are now, so roles their login brought since you opened the
  list stay. (Up to 2.10 a tick sent the whole set the list showed, and could take
  those roles away.)
- Each person's daily token budget is the **Budget** box on their row under
  **People** (empty = the deployment default, 0 = unlimited; press **Set**).
  **Usage** shows tokens by model, by person and by day.
- The **Deployment** section's read-only list shows every configured model
  provider as `kind · URL` (for example `ollama · http://host:11434`), so you
  can see at a glance what's wired up without reading `.env` on the server.
  API keys are never shown here or anywhere else: a key reads only **set** or
  **not set**. The embedding server has its own row, **Embedding server**
  (that's the only thing the `OLLAMA_URL` setting still controls; chat models
  come from the providers). Whether a provider answers, and how many models it
  lists, is in **Overview → Model providers**, not here. There's still no
  button to add or change a provider: that's a [server configuration change](MAINTENANCE.md#after-changing-env) for
  whoever runs the server. The [full list](#deployment-the-timezone-and-the-servers-own-values)
  is below.
- **Assistant** (in **Chat**) sets who the assistant is. Every chat starts
  with the **house rules**, then the **profile** that chat uses; the app's own
  rules about documents and tools follow and win where they conflict, so a
  profile can't, for example, stop the assistant citing pages. Edits apply from
  each chat's next message.
  - **Profile basics** opens when you add a profile. Expand it again when editing.
    Choose a task mode, describe the personality in Backstory and give concrete
    instructions in Rules. The editor flags common English-only instructions and
    repeated call greetings. These reminders do not prevent saving. Test the tone
    with **Try it**, then check Talk in the languages you expect people to speak.
    Leave phone greetings and keypad verification to the line.
  - **House rules** (up to 2,000 characters) apply to every chat, whatever its
    profile: what the assistant may and may not do, and how it treats people.
    Empty means none.
  - **The Librarian** is always in the list, marked **Built in**: the app's
    own careful document assistant, with no text of its own (it answers with
    the app's rules about documents, after the house rules, and its first line
    gives it its name). You can rename it, change its description, move it and
    make it the default; you can't delete it or turn it off. On a server that
    had profiles before, it arrives last and the default stays as it was; on a
    new one it is the default. While it is the only profile, a deployment file
    (`CHAT_ASSISTANT_PROFILE_FILE`) is used as its text.
  - **Profiles** are named assistants, or characters: a name (up to 60
    characters), a one-line description that people see under it when they
    choose, a **Backstory** (optional, up to 6,000 characters: who they are,
    their past, their voice) and the **Rules** they keep (up to 8,000
    characters), for example "- Answer warmly and briefly.
    Ask one question at a time." The backstory goes to the model after the house rules, under a
    line that says it is the character's own life and never a source of facts
    about documents or the world; the rules follow it. **Add profile** starts one,
    right under the button; **Edit** opens a profile in its place in the list. Each row also has **Make
    default**, **Turn off** / **Turn on**, **Up** / **Down** (the order people
    see) and **Delete**.
  - One profile is the **Default**: a chat nobody picked a profile for gets it.
    The default can't be turned off or deleted; make another the default
    first. A chat keeps the profile it used when the default changes later.
  - A profile with text of its own is a character, and characters set the
    voice, not what a document says: in a chat that can read documents, the
    app adds "Whatever your role, an answer from the documents follows the
    steps below and cites its pages." after it. **What the model receives**
    shows it.
  - **Turn off** hides a profile from the picker; chats already using it keep
    it. **Delete** asks first and says how many chats use it; those chats use
    the default from their next message, and say so until then.
  - With two or more profiles and no house rules, the section reminds you that
    each profile is sent on its own: rules every profile needs belong in
    **House rules**.
  - **Placeholders** in house rules or a profile are filled in on every
    message: `{{date}}` (today's date in the person's timezone), `{{app}}`
    (the app's name) and `{{profile}}` (this profile's name). Where you use
    `{{date}}` or `{{app}}`, the app doesn't add its own "Today is…" or "You
    are working in…" sentence. Anything else in double braces is sent as
    written, and the editor warns you.
  - **Generate** writes a whole character for you. Put your notes in
    **Describe the character** (up to 6,000 characters: who they are, where
    they come from, how they speak, the rules they must keep; a biography
    pasted in works too), choose who writes it under **Written by**, and press
    **Generate**. **Written by** offers the helper model from **Models** and
    every chat model; a cloud one is marked, because your notes leave the
    machine. The draft fills the backstory and the rules, and the name and
    description only where they are empty. It may invent a past, a voice and
    habits that fit your notes, but it is told to copy each rule you gave
    without changing its meaning. On this project's CPU-only test machine a
    whole character took 14 to 23 seconds with `gemma4:e4b` and about 9 with
    `llama3.2:3b`; a bigger model takes longer (the server waits up to 10
    minutes). Nothing is saved until you press **Save
    profile**, and text you haven't saved is replaced only after you agree.
    Read the draft before saving: a model can still change what a rule means.
  - **✦ Generate** beside the description asks the helper model for the one
    line people see, written from the name, backstory and rules (it never
    quotes a rule). It is there when a helper model is set.
  - **Try it** asks the profile as it is in the editor, unsaved, one question
    ("Introduce yourself." to start with) with the chat model you pick under
    **Answered by**, the way a chat with no document would. The answer shows
    under it and is kept nowhere. Generate, ✦ Generate and Try it all count
    towards your own daily budget.
  - **What the model receives** shows the whole instruction text a chat would
    get with the text you're editing, unsaved, after the saved house rules,
    placeholders filled in.
  - Keep them short: every character is read before every reply (the counter
    shows the rules with the house rules and the backstory, and about how many
    tokens that is per message).
  - Don't name the app's tools (`web_search` and so on): describe the
    behaviour you want. The section warns you if you do.
  - While there are no profiles, the server's `CHAT_ASSISTANT_PROFILE_FILE`
    (if set) is the profile, and **Add profile** starts from its text. Once you
    add a profile, the file is no longer used.
  - Upgrading turns a profile saved here before into one profile named
    **Assistant**, the default, with the same text: chats read exactly what
    they read before.
- **Chat options** is also in **Chat**. Set up [voice input](#speaking-a-message) and the [Talk voice](#talking-with-the-assistant) here. Voice input starts off.
  - **Media generation** controls providers, saved pictures, media search, profiles and limits. Choose **Save media settings** to apply these changes.
  - **Web search** offers **Ask first** (the default), **Search without asking** and **Off**. Selecting an option saves it immediately. Check the profile's own web setting too.
  - The line under the choices says where the current value comes from: **Set
    here.**, **From the server setting CHAT_WEB_SEARCH.** or **The default.**
    When it was set here, **Use the server setting** removes your choice, so the
    deployer's value applies again.
  - With no search engine configured on the server, the choices are disabled and
    the section says *Web search isn't set up on this server (SEARXNG_URL).*
  - After a change, the Assistant section's **What the model receives** updates
    to show the rules a document chat gets in that mode.

### Profile setup checklist

1. In **Admin → Chat → Assistant**, choose the task mode. Librarian prioritizes document evidence, Guide teaches, Analyst reviews and Open follows your task instructions. Use Backstory for voice and Rules for behavior. Keep shared policies in House rules.
2. Write language preferences explicitly. For example, “Use the language of the latest question unless the person asks for another.” Keep the phone introduction and verification out of the profile.
3. Check the selected model supports tools. Review web access, tool restrictions and round limits. A deployment with web search off disables it for every profile. Otherwise the profile can override the server default. Sending real values in a text file changes automatic search to approval first.
4. In **Admin → Chat options → Media generation**, choose the providers and allowed profiles. **Allow all profiles** includes future profiles. When restricting access, select each intended profile. Saved pictures and media search have separate switches.
5. Tick **Learn and adapt to each person** only for profiles that should keep notes about each person between chats. It is off by default and unavailable for The Librarian. People can still turn learning off for themselves. See [What the assistant remembers about you](#what-the-assistant-remembers-about-you).
6. Use **Try it** for tone. Then try a real chat with a fictional document, a question the document cannot answer and a follow-up in another language. Check the cited page, search consent and media buttons. Test Talk separately with the intended microphone and voice.

### Settings that share one look

**Models**, **Documents** and **Deployment** show where each setting comes from and let you return to the server setting. Each section shows the previous and proposed values above **Save**. In **Chat options**, the web search choice saves immediately. Media has its own **Save media settings** button. **Assistant** and **Defaults for users** also have separate Save buttons.

**Long lists.** The Save at the bottom of a section stays on screen as you scroll, so
you never have to go to the end of the page to reach it. Past 12 entries, a dropdown
(timezone, model, voice, language) opens as a popup with a search box at its top: open
it and type, then click a row or use the arrow keys and Enter. The per-model lists
under **Models** have a search box above them and scroll in their own box. Searching
those hides rows, not what they hold: ticks and numbers you can't see still save, and
a box with a mistake in it stays visible.

- A line under the setting says where its value comes from: **Set here.**
  (you chose it in the console), **From the server setting** `NAME` (the
  deployer's `.env`), or **The default.**
- **Use the server setting** appears once you've set one here. It removes
  your choice, so the deployer's value (or the default) applies again.
- In **Models**, **Documents** and **Deployment**, a section has **one Save**, for
  everything you changed in it. Nothing is written until you press it.
  **Discard changes** puts the section back as saved.
- Leaving a section with unsaved changes (another section, a phone's picker,
  **Back to reader**, or the header's Reader / Chat / Library buttons and Log
  out) asks first: **Keep editing** stays and keeps your changes, **Discard
  changes** leaves without them. **Esc** is the same as Keep editing. The same
  question covers unsaved house rules, an unsaved profile or a Defaults change. Reloading or
  closing the browser tab is not guarded.
- A change applies at once, on every worker: the next request, message or
  conversion reads it. There is no restart.
- **The console can only narrow what the server allows.** If `.env` allows
  only the Fast and Standard presets, ticking Accurate here changes nothing,
  and the section says the server setting turned it off.
- Every saved change writes a line to the audit log: who, which setting, the
  value before and after. Media providers are shown as on or off, never by name.

### Activity log

**Operations → Activity log** shows the most recent changes first, 50 per page.
Select **Older changes** to look back. Timestamps use the deployment timezone.
The log records account enrollment, status, permissions, budgets, project limits,
deletion, project membership changes made by administrators, shared model,
document and deployment settings, chat, speech and media generation choices, and
user defaults.
It does not cover every administrative operation. For example, phone line
edits and assistant profile text are outside this history.

The log starts with migration 043. It stores IDs and looks up the current
account email or project name when you open the log. A deleted account appears
by ID. **Configured** hides values such as model names and provider identifiers.
The database retains these entries until removed by an operator. Include the
history in your database backup and retention planning.

### Overview: does it work right now?

The overview shows person and project counts, document count and size, failed
documents, tokens used today since midnight UTC and the app version.
Document size sums stored document metadata in MiB. It excludes indexes,
backups and model files. Use **Check again** to refresh the numbers and checks.

**Overview** runs a check for each part of the deployment that can be quietly
broken, and shows a state for each: **OK**, **Warning**, **Problem** or
**Off**, then one line of why. **Check again** runs them again. A check that
hangs (a provider or a search server that accepts the connection and then goes
silent) is cut off after 5 seconds with "Didn't answer within 5 seconds.", and
the others still show. A line's **Open …** link jumps to the section that
changes it.

| Check | What it looks at |
|---|---|
| **Model providers** | Which providers answer, and how many models each lists |
| **Reader** | The model that reads documents and web pages for the assistant, and where it comes from. The chat model itself is **OK**; a named model is checked: is it in the deployment's model list (`INFERENCE_MODELS` or the provider's own list; an **Error** if not, from wherever the reader is set), and is it pulled on its provider? When the reader is the chat model and some chat model is a cloud one, the line adds that reader calls count against that model's quota, and points to **Models** |
| **Context windows** | Each chat model's window, where the number comes from, and whether a project-chat turn fits in it |
| **Embeddings** | Whether the embedding model in use is there (pulled, and whether it's in memory now) and gives the width (768) the database holds; checking never loads it. A re-embed's progress ("1,234 of 5,000 passages (24%), about 7 minutes left") or why it paused; how many documents are waiting to be rebuilt, or failed and will be retried. **Open Models** goes to the picker |
| **Docling** | Whether conversion is on |
| **Web search** | Whether the search server answers |
| **Voice input** | **Off** ("Off. Admin → Chat options turns it on."), **Warning** while the speech model downloads or loads ("Getting ready: downloading or loading small."), **OK** when it is ready ("local · small · runs on this server", the host a remote engine calls, or "google · long · runs on Google Cloud", with what Auto hears when the recognizer can't tell its languages apart), or **Problem** with the reason when it isn't working |
| **Chat voice** | **OK** with who reads the chat and Talk ("Kokoro on this server…", or Google Gemini-TTS with its model and voice, and that replies are sent to Google Cloud; Chirp 3 HD is Google too), or **Problem** when Google refuses this server's key, with Google's reason |

**Context windows** gives each model the number the app works with, and says
where it came from. First match wins:

1. a self-hosted Ollama model that is loaded right now: **Loaded now (Ollama)**,
   with the size it was loaded at;
2. a self-hosted Ollama model that isn't loaded, whether its provider is marked
   **Local** or **Cloud**: the size requests to it send: its own size, or the
   deployment's size, set in **Models** or by `INFERENCE_LOCAL_NUM_CTX`; with
   neither, 16,384 tokens (lower if `INFERENCE_NUM_CTX_MAX` is lower);
3. an Ollama cloud model (a name ending `-cloud` or `:cloud`, or the ollama.com
   host): its maximum;
4. any other model: what its provider reports;
5. else what you declared under **Models -> Declared context windows** (or
   `INFERENCE_<NAME>_CONTEXT_WINDOW`);
6. else **Unknown: the provider doesn't report one. Declare it in Models.**

Ollama's own maximum for a local model (131,072, say) is never shown as its
window: Ollama loads the model at a smaller size, and the number the app trims
history to must be the one it was loaded with. If every chat model chosen in
**Models** has gone from the providers' lists, the line is a **Warning**: "None
of the chat models chosen in Models is listed by a provider: nobody can chat."

### Models: the reader, context sizes, and which models people get

**Admin console -> Models** sets how the server uses the models it can reach.
A change applies from the next message, on every worker, with no restart. The
section saves once (**Save**, **Discard changes**), and each setting's source
line and **Use the server setting** work as [above](#settings-that-share-one-look).
The models and providers it lists come from the providers themselves: above the
settings it says **Loading the models...** while it asks, or **Couldn't load the
models.** if that fails (the settings still show, with empty model lists).

| Setting (the label on screen) | What it does | Server setting (default) |
|---|---|---|
| **Reader** | The model that reads documents and web pages for the chat model. **The chat model of each conversation**, or a model from the list (a model the console doesn't list stays selectable if it is already set). Save refuses a model outside the deployment's model list: "That model isn't in this deployment's model list." | `READER_MODEL`, then `SUMMARIZE_MODEL`, then `WEB_SEARCH_SUMMARY_MODEL` (the chat model) |
| **Context size for local Ollama models** | One size, in tokens, for every request to a model the app sizes (below). A whole number from 2,048 to 2,097,152 (Save stays off while a box holds anything else); the line under it names the ceiling `INFERENCE_NUM_CTX_MAX` | `INFERENCE_LOCAL_NUM_CTX` (unset: 16,384) |
| **Per-model sizes** | A size for one model, which beats the size above. One box per model the app sizes; empty = the size above | none |
| **Declared context windows** | The window history is trimmed to for a model whose provider reports none. One box per such model; 1,024 to 10,000,000 | `INFERENCE_<NAME>_CONTEXT_WINDOW` per provider (`<NAME>` as in `INFERENCE_<NAME>_URL`) |
| **Providers** | **Auto**, **Local** or **Cloud** for each provider; **Auto** names what it guessed from the address ("Auto (cloud)") | none |
| **Chat models offered** | Tick the models people may chat with. None ticked = every model the server allows | none (`INFERENCE_MODELS` and each provider's own allow-list still apply) |

**Which models get a context size.** Ollama loads a model at 4,096 tokens on a
machine with under 24 GiB of VRAM unless each request names a size, and cuts the
start of a long prompt without saying so. So the app names one on every request
to a **self-hosted Ollama model**, whatever its host name and whether you marked
its provider **Local** or **Cloud**. Not sized: Ollama cloud models (a name
ending `-cloud` or `:cloud`, or the ollama.com host), the only Ollama models
without a size, which get the window their provider reports; and every model on
an OpenAI-compatible provider (that API has no such option). For those the app
never sets a size of its own.
The app has no personal context size setting. Only an API client can send one
with a chat message (clamped to the ceiling; an OpenAI-compatible provider
ignores it). For those models the reader's calls send none; a reader on a sized
model gets a size (see **The reader** below).

For a sized model the size is the first of these that is set, then clamped to
`INFERENCE_NUM_CTX_MAX` (32,768 unless changed):

1. **Per-model sizes** for that model;
2. **Context size for local Ollama models** (the console's, else
   `INFERENCE_LOCAL_NUM_CTX`);
3. 16,384 tokens.

A bigger size reserves more memory when the model loads, so on a machine short
of RAM lower it here rather than leaving 16,384.

**Since v2.17.1**, personal inference settings no longer apply.
The context meter uses the server’s size. If you used a personal context
window, ask your administrator to set the required size under **Per-model
sizes**. Setting a larger window can increase memory use.

**The helper** uses the configured model size. Without a configured size it
can reuse the same model’s running context within the deployment limits.
See [context sizing](DEPLOYMENT.md#context-sizes-windows-and-the-models-section).

**The reader** uses the chat model and its context size by default. If you
select a separate local reader, its own size applies. A cloud chat model
also uses its quota for reader calls when it doubles as the reader.
Each batch fits within the window, up to `READER_INPUT_CHARS` and 16 passages.

**What the reader is sent.** Each reader call carries the person's question, a goal
of up to 500 characters that the chat model writes, and the pages being read. The
chat model chooses what goes in that goal, so anything in the conversation can reach
the reader, not just the document. With the reader on the chat model that changes
nothing. With a reader at another provider, say a cloud reader behind a local chat
model, treat the conversation as going to that provider too.

**Providers: local or cloud.** This flag is about cost, not sizing: the
Overview's quota hint, the **Where** column in **Usage**, and the **Auto** label. **Auto**
guesses from the provider's address: `localhost`, a private or loopback
address, `100.64.0.0/10` (Tailscale), a single-word name such as `ollama`, or a
name ending `.local`, `.lan`, `.internal` or `.home.arpa` is local; anything else
is cloud. Choose **Local** or **Cloud** if the guess is wrong. The flag never
changes sizing: an Ollama you host is sized even when you mark it **Cloud** (a
rented GPU box whose usage should count as cloud, say), because its Ollama still
loads at 4,096 tokens unless told otherwise.

**Chat models offered.** The **Model** picker in Chat shows only the ticked
models, and a request for another is refused ("That model isn't
available on this server."). The console can only narrow: the list is
intersected with what the server allows, never widened. If you tick models and
they later disappear from the providers, people are offered no model until you
untick or choose others (the Overview warns).

**Embeddings: the model search uses.** Every passage of every document is turned
into a list of 768 numbers by one model, and a question is turned into one the same
way; search finds the passages whose numbers point the same way as the question's.
The box shows the model in use (**In use: nomic-embed-text on ollama**). To change it:

1. Choose a provider and a model. The list is the provider's own, embedding models
   first. **Type a name** takes one the list doesn't have (OpenRouter's list, for
   one, shows only chat models); a provider that lists none always takes a typed name.
2. Press **Check**. The server asks the model for one sentence and says what came
   back: "gives 768 numbers, the size the library holds", "is trained to be shortened:
   it will be asked for 768", or why it can't be used (a model giving 1024 numbers
   that isn't trained to be shortened would search worse, with no error, so it is
   refused).
3. **Use this model** turns on only after a check of exactly what is picked passed.
   The same model on another provider switches at once. Another model re-embeds the
   library in the background: the box (and the Overview) shows "Re-embedding for
   embeddinggemma-2:740m: 1,234 of 5,000 passages (24%), about 7 minutes left.", with
   a bar under it. The time left appears after the first batch. Search and chat keep
   working on the current model the whole time, then switch in one step when every
   passage is done, and a message says so ("Re-embed done: search now uses …") if
   the page is open.
4. **Cancel the re-embed** before then keeps the current model. If the new model
   stops answering, the line says the re-embed is paused, and why, and it retries;
   a message says that too.

If the box says the model in use gives the wrong number of numbers (a model set in
`.env` that was never checked), documents can't be indexed or searched until another
model is chosen here. Embedding models aren't offered as chat models.

**Back to the server's setting** appears when the model was chosen here; it returns
to `EMBEDDING_MODEL`. How long a re-embed takes depends on the machine: on a laptop
CPU with no GPU, about 2.5 minutes per 1,000 passages with `nomic-embed-text` and
about 4 to 6 with `embeddinggemma-2:740m`.

**Not here.** Adding or changing a provider requires [applying a server configuration change](MAINTENANCE.md#after-changing-env).

### Usage: who spent tokens on which model

**Usage** counts every token the server spent for chat replies, for the
reader's calls (the sub-agent that reads documents and web pages) and for the
helper model's (titles, tags, descriptions and memory notes). It opens on
**By model**, and the **Usage days** select above the table (last 1, 7, 14, 30
or 90 days) applies to all three views. The three buttons switch the view:

- **By model** has one row per model: **Model**, **Where** (**Local**, **Cloud**
  or **Unknown**), **Chat**, **Reader** and **Helper** tokens, **Requests**,
  **Total** and **Estimated**.
- **By person** has one row per person with the same token figures (**Chat**,
  **Reader**, **Helper**, **Requests**, **Total**, **Estimated**), without **Model** and
  **Where**. The arrow at the
  end of a row (its label is **Models for** that person's address) opens that
  person's own per-model rows beneath it; click it again to close.
- **By day** has one row per day, newest first, in the deployment's timezone
  (see **Deployment** below).

On **By person** and **By day** the **Model** select next to the buttons narrows
the list to one model (**All models** is the default; **Unknown** picks usage
with no model, below). An opened person's rows follow it, so they add up to the
filtered row above them. Changing **Usage days** puts the **Model** select back
to **All models**, because the new range may not contain that model.

Read it with these in mind:

- **Reader tokens sit on the reader model's own row.** If the reader is a
  different model from the one people chat with, the chat model's row shows
  **Reader** 0 and the reader model's row carries them. A chat request and a
  reader batch each count as one request: **Requests** counts model calls, so
  a reply that uses tools makes several chat requests.
- **Usage from before the upgrade shows as Unknown and can't be split.** It was
  recorded with no model and no split, so its row shows 0 for **Chat**,
  **Reader** and **Helper** while **Total** holds the tokens: the three
  together can be less than **Total**. A note under the table appears whenever the range
  contains such usage. It still counts toward each person's daily budget.
- **Where** follows the provider's mark **today**. It uses the **Providers**
  setting in **Models** (Auto, Local or Cloud), so changing a mark re-labels
  the whole history, not only new usage. A model whose provider is no longer
  configured is **Unknown**, as is a reader model the server couldn't place
  (it is recorded under its bare name).
- **Estimated** is the share of that row's tokens counted from text length
  (characters divided by 4) because the provider sent no token counts. It reads
  a whole percent, **<1%** for a small share, or a dash for none. Ollama always
  sends counts, so with Ollama it is normally a dash.

The old table's Prompt and Eval columns and its person-by-day rows are no
longer on screen. A script can still read them: `GET /v1/admin/inference/usage`
with no `group` returns them, and `group=day&user_id=<id>` gives one person's
days. [ARCHITECTURE.md](ARCHITECTURE.md#routers) lists the parameters.

### Documents: what a conversion may use

Docling turns a PDF into Markdown (the reader offers **Convert** for PDFs). It is
the heaviest job the server does, so **Documents** lets you narrow it. It
appears only as a limit: the server's `DOCLING_ENABLED` (see the Deployment
list) still decides whether conversion exists at all.

| Setting | Choices | Server setting (default) |
|---|---|---|
| **Who may convert** | **Everyone with the reader capability**, or **Only people with the Docling role** (admins always can) | `DOCLING_CONVERT_BY` (`readers`) |
| **Presets** | Fast, Standard, Accurate; at least one | `DOCLING_PRESETS` (`fast,standard,accurate`) |
| **Allow OCR** | on / off | `DOCLING_ALLOW_OCR` (`true`) |
| **Allow picture descriptions** | on / off | `DOCLING_ALLOW_PICTURE_DESCRIPTION` (`true`) |
| **Largest conversion** | Pages one conversion may cover; 0 = no limit (an empty box is refused, and Save stays disabled until it holds a whole number) | `DOCLING_MAX_PAGES` (`0`) |

- **Accurate runs OCR, so it's off whenever OCR is off.** The section says so
  and the stored choice of presets is kept: allow OCR again and Accurate comes
  back.
- **The Docling role** is the `docling` capability. Give it to someone with
  the `docling` button and **Confirm permissions** under **People**, or as a realm role in
  Keycloak (it applies at their next login). On a Keycloak set up before this
  release, create the `docling` realm role once first; until then the error says
  "Keycloak has no “docling” role yet" and changes nothing. See
  [IDENTITY_AND_ROLES.md](IDENTITY_AND_ROLES.md#the-docling-capability).
- Under the settings, the section lists the server's upload limits
  (`PDF_UPLOAD_MAX_MB`, `TEXT_UPLOAD_MAX_MB`); those are read-only.
- **What people see.** In the reader's **Convert** dialog, an option that is
  off is greyed out with **Turned off by your admin**. With a page limit, Convert
  stays disabled with "This server converts at most N pages at a time. Choose a
  page range of N pages or fewer." until the range fits. A person who isn't
  allowed to convert at all sees "Only people your admin has given the Docling
  role can convert documents on this server." instead.
- **The server enforces it, not just the dialog.** A request that breaks a rule
  (a script, an old tab) is refused with 403 `convert_not_allowed` and a reason
  naming the rule; nothing starts converting.
- A PDF whose page count isn't known yet is counted from the stored file, so
  neither a 600-page file slips past a limit nor a 3-page one is refused.

### Deployment: the timezone and the server's own values

**Timezone** decides where a day starts and ends for three things: the daily
token budget (it resets at the next **local** midnight, including the night
the clocks change), the days in **Usage**, and the "Today is …" line a chat
falls back to when the browser sent no zone (and the time the assistant gives
when asked "what time is it?"). It also sets the day shown beside
each account in **People**. Pick a zone by its name (`Asia/Colombo`). Its source
line reads **Set here.**, **From the server setting** `TZ`, or **The default.**
(UTC; before this setting existed these days were always UTC). It applies from
the next request.

**Diagram labels as HTML** is a tick box under the timezone. Off (the default), diagrams in chat replies and documents draw their labels as plain SVG text, which works in every browser. On, they use HTML labels, which can wrap long text better but may show blank or cut-off labels on iPhone and in Safari, so its help line turns amber while it is on. Its source line reads **Set here.**, **From the server setting** `DIAGRAM_HTML_LABELS`, or **The default.**, and **Use the server setting** goes back to the variable. People get the new style the next time they load the page.

**Log step timings** is a tick box under it, off by default; its help line turns amber while it is on, so a forgotten switch stands out. Turn it on when a chat or a phone call feels slow. A chat follows it from the next message: the server log gets a short line per step saying how long it took (the setup, the search, the model's first output, each tool, the whole turn), in milliseconds and without any message text. A phone call reads it once, when the call hangs up, and then logs every turn of that call, so keep it on until the call has hung up. Turn it off when you are done; it has no server setting, so there is no **Use the server setting** link. Lines start with `timing`; DEPLOYMENT.md, "Step timings", says how to read them.

Under **Server settings (read-only)** the section lists what the server runs
with and which variable sets each: model providers, allowed models, chat
timeout, daily token budget, embedding model and server,
document storage, Docling, web search server, the voice input engine, model,
server and key, and server workers. These can
only be changed by [applying a new server environment](MAINTENANCE.md#after-changing-env). **Nothing secret
shows:** the session secret, sign-in client secret and Keycloak admin client
secret read only **set** or **not set**, and a URL never shows a password or
query.

### Phone lines: calls answered from a project

A **phone line** lets someone ring a number and talk to an assistant that answers from
one project's documents. Setup, the settings and troubleshooting for whoever runs the
server are in [PHONE_LINES.md](PHONE_LINES.md). Four people each do a part, each in a
different place:

| Who | What they do | Where |
|---|---|---|
| Admin | Makes the line: name, extension, model, daily tokens, managers | **Admin → Phone lines** (below) |
| Line manager | Welcome, voice, limits, on/off, reads the line's calls | the profile menu → **Phone lines** ([below](#as-a-line-manager-the-phone-lines-page)) |
| Project maintainer or owner (to put a project on a line, also a manager of that free line) | Puts the project on a line; changes who may call and which profile answers; takes the project off | the project's **Phone** tab ([below](#on-a-project-the-phone-tab)) |
| Anyone who will call a members-only line | Sees their phone id, sets a PIN | **Settings → Phone** ([below](#setting-your-phone-pin)) |

**The admin's part: Admin → Phone lines.**

**What you need first.** The server's listener has to be on (the section says
"The phone listener is off. Set PHONE_AUDIOSOCKET_LISTEN and PHONE_AUDIOSOCKET_ALLOW, then
restart." until it is). The app doesn't change your phone system: you paste three lines into
it yourself. The app only speaks English. A new line has **no project**: someone who manages
it puts one on from the project's page ([below](#on-a-project-the-phone-tab)), and until
then the line can't be switched on.

**The list.** Above it a line reads "Listening for your phone system at … · N calls now".
Each line shows its name and what a caller would get now: **On**, **Off**, or, in amber,
why a line that is switched on turns callers away: **Closed: no project**, **Closed: no
access**, **Closed: token budget used up**, **Closed: model withdrawn** or, for a members-only line
whose keypad phrases haven't been recorded yet, **Closed: sign-in prompts not recorded** (a project maintainer or owner records them by saving **Who may call** on the project's **Phone** tab, or a line manager or admin by changing the line's welcome or voice; saving the line here with neither changed records nothing). While the
server's listener is off, a line that would answer reads **On · the listener is off**. (One
cause the list can't see is a model its provider no longer has: that line reads **On** and
callers hear "closed"; [why](PHONE_LINES.md#troubleshooting).) Below that: the line's profile and
project, how many calls it has had today and when the last one was. **Edit** opens the line, and shows who may
call it (**Anyone may call** or **Verified users only**). **New line** makes one.

**Making or editing a line.**

| Control | What it does |
|---|---|
| **Name** | What you call the line (up to 60 characters). |
| **Extension** | The number callers ring on your phone system, digits only. It is a record and a duplicate check: the console doesn't change your PBX. Empty ("none yet") until you choose one. |
| **Managers** | The people who run the line day to day. **Find a manager** searches everyone; each manager shows as a chip with a remove button. Managers edit the welcome, voice and limits, and read the line's calls (the words of an anyone call only when they are also a member of its project); you keep the model, extension and daily tokens. Admins can always do everything a manager can. |
| **Project** | Read-only here. Shows the project and who may call, or "No project yet". A project is put on, changed or taken off from the project's **Phone** tab, not from here. |
| **Model** | The chat model that writes the answers. |
| **Voice** | The voice engine, the voice and (for Google's voices) the English accent. |
| **Welcome message** | The first thing a caller hears. Introduce the automated assistant. For verified lines, select **Use introduction only** and save. After phone ID and PIN verification, the assistant greets the caller by first name when available and asks “How can I help?” |
| **Hear the welcome** | Plays the saved welcome as callers hear it. Save first to hear a change. |
| **Longest call (minutes)** | 1 to 60 (a fraction such as 1.5 is fine). The call ends at the limit. Default 10. |
| **Calls at once** | 1 to 20 callers on this line together; the next hears "busy". Default 2. |
| **Tokens a day** | The most model tokens the line may spend a day. As the hint beside it says, "Empty: the server's default. 0: no limit." (the server's default is its daily budget, or none). A spent budget closes the line until the next day. On a members-only line each caller's own budget applies instead. |
| **Line is on** | Switches the line on. It starts off, and can't be on without a project. |
| **Save line** | Saves, and renders the line's recorded phrases in its voice (this takes a few seconds). |
| **Cancel** / **Back to the lines** | Leaves the editor. With unsaved changes you are asked first. |
| **Delete line** | Deletes the line and its call records, after you confirm. A members-only caller's chat survives it (it is theirs); a line with a call in progress can't be deleted. |

If the project's maintainers remove the line from its members the editor says "No access
to <project>", and callers hear that the line is closed. **Give it access again** puts the
line back (it works only for a maintainer or owner of that project; anyone else is told so).

**Connect your phone system (Asterisk).** On a saved line, the editor shows the
three lines to paste into Asterisk's dialplan, already holding this line's id and your
server's address, and **Copy** puts them on the clipboard. Pick any free extension: the one
shown is an example. If the listener is off, or the server has no address a phone
system could dial, this area says what to set instead of showing lines that wouldn't work.

**Calls.** Under the lines, **Calls** lists the line's calls, newest first: the time,
how long, why it ended (caller hung up, reached the time limit, no one spoke, token budget
used up, line was busy or closed, something went wrong, app was restarted), the number of
turns and the slowest first sound. **Transcript** opens what was said ("Caller" and "Line") for a call on an **anyone** line, to an admin, a maintainer or owner of its project, or a manager who is a member of that project (a manager who isn't sees the row only). A call on a
**verified** line has no Transcript button: the row says who called (their name, "verified"), and that the
words are in the caller's own chat, which only they can read.
Each turn's timing sits beside its own messages: the caller's line says when they stopped
speaking (minutes and seconds since the call began), and the line's reply says "first sound
X.X s · heard after Y.Y s", both counted in seconds from when the caller stopped speaking, plus
what went wrong, if anything (a sentence was skipped, said nothing, the answer failed).
Something the caller said that couldn't be made out has a line of its own, "Not heard at 0:30".
(A call recorded before this keeps a separate list of timings under its transcript.)
**Delete call** removes the call and its transcript after you confirm. **Refresh** reloads
the list and an open transcript: it reads "Refreshing…" while it works, then "Updated hh:mm:ss".
Calls turned away as busy or closed are listed too, with no transcript. No audio is kept, and
no caller's number.

**Admin → Calls** lists the calls of every line in one place, newest first, 25 at a time
(**More** loads the next 25, up to the newest 200 calls), with the line's name on each row and the same transcripts. A call
in progress updates itself about every 2 seconds while the tab is open and visible (new calls
appear by themselves, within about 10 seconds), and its transcript grows as the line writes its reply (within a few seconds); its
turn count and timings appear when the call ends.

#### As a line manager, the Phone lines page

If an admin named you a manager of a line, **Phone
lines** appears in the profile menu (your name at the top right). It lists the lines you manage;
each shows **Welcome message**, **Voice** (and **English accent** for Google's voices), **Longest call
(minutes)**, **Calls at once** and **Line is on**, with **Hear the welcome**, **Save line** and the line's **Calls**.
You can't change the model, the extension, the daily tokens or the managers: those stay with an admin.
If you manage no line the page says "You manage no phone line."

#### On a project, the Phone tab

Any maintainer or owner of a project sees a **Phone** tab on its page (beside Documents, Members and Activity).
To **put the project on a line** they must also manage a line that has no project yet (an admin who maintains
the project sees every free line); someone who doesn't gets "You don't manage a free line. An admin can make you a
line's manager." **Put this project on a line** asks for:

- **Line**: one of the free lines you manage (an admin who maintains the project sees every free line);
- **Answers as**: the assistant profile, or **Default profile**;
- **Who may call**: **Verified users only** (preselected) or **Anyone**, which shows "Anyone who calls this
  line hears answers drawn from this project.";
- **Put on the line**.

Once on, the tab shows the line, **Who may call** and **Answers as**, with **Save** to change them, and **Take off the
line** (after a confirmation), which closes the line to callers until a project is put back. A project on
several lines lists each. Taking a project off is refused while a call is in progress on that line. **Give access again** appears if the line's account was removed from the project's members.

#### Setting your phone PIN

Open Settings (the gear) and choose **Phone**. It shows **Your
phone id** (six digits, kept as text so a leading zero stays) and lets you set, **Change PIN** or **Remove PIN**.
A PIN is 4 to 8 digits, not one digit repeated and not a straight run like 1234; you type it twice. It
needs your browser sign-in. On a members-only line you key the id and `#`, then the PIN and `#`; with no PIN set
you can't get in. You also need chat access, to be a member of the line's project and to have budget left: if the
PIN is right but one of these stops the call, the caller hears only "That didn't match", and the real reason
appears under the bell (notifications): "A call to <line> couldn't start: …". Five wrong PINs on your id pause phone
sign-in for 15 minutes, and the bell tells you.

**After a members-only call.** It appears in your chat list with a phone icon, titled "Phone call · <line name>".
Open it to read it or to keep typing as in any chat; delete it like any chat. Removing a line or its call record
never deletes it.


### Projects: every project on the server

Every project, with its owners and counts. **Ownerless only**
shows projects whose last Owner was deleted; **Add me as Owner** takes one
over (recorded as "added by admin" and logged). **Open** shows the project
page; as an admin you can manage members, rename and delete any project, but
you see its documents only if you're a member. Each user row has a
**Project limit** (empty = the deployment default, 0 = unlimited). If the list
can't be loaded, the section shows the error and a **Retry** button rather
than an empty list.

## Library: documents on the server

**Library** opens on **Projects**. Choose **Documents** to browse your
uploads, files shared with you and current documents from your projects.
Select **Open** to read a file. If the server only has an old index and no
file, upload the original file again.

| What you want to do | Where to go |
|---|---|
| Reopen a file on this device | Reader home → **Recently opened** |
| Find a saved file by name | Reader home → **From Library** (since v2.17.1) |
| Search names, descriptions or tags and filter by project | **Library → Documents** |
| Filter one project by name, tag or description | **Library → Projects** → select a project → **Documents** |
| Search across projects, uploads and shares with AI | Chat → scope menu → **All library documents**. Select this again after reopening the chat. |
| Ask AI about content across files | Open the project and choose [Ask about this project](#asking-a-whole-project) |

**From Library** works even when **Recently opened** is empty. Choose a project first, then a file. Use **Projects** to switch folders.
**My uploads and shared files** contains personal entries, including shares. With more than eight documents, use **Find a
document** to narrow the list by filename. Choose a result to open it directly
in Reader. Opening a server file saves a local copy for this account on this
device. Removing that local copy leaves the server file in place.

**Converting a PDF.** **Convert** in the PDF toolbar turns a PDF into Markdown with
Docling, and the toolbar's **PDF | Both | MD** switch shows the result. **Both** puts
the PDF page on the left and its Markdown on the right, to check one against the
other: each side scrolls on its own, and they stay on the same page (turn the PDF
page and the Markdown follows; scroll the Markdown and the PDF page turns). If the
PDF page is wider than its half, zoom out or scroll that half sideways. On a phone
the switch is **PDF | MD**. **Images** in its
dialog decides what happens to the document's pictures:

- **Drop** (the default): no pictures, the smallest result.
- **Keep**: each picture is saved beside the document and shows in **MD** view, for
  anyone who can read the document. A tiny one (a logo, a rule) isn't kept, and the
  same picture repeated on every page is saved once.
- **Describe**: the same, plus a short caption from a small built-in model. The
  caption is text, so a search can find it.

Pictures show on the page but aren't part of the text the assistant reads, apart
from a caption. **Download** gives you the Markdown only: it still names the
pictures, but they aren't in the file. A document converted before this existed has
no pictures; convert it again with **Keep**.

## Projects and people

A project is a shared shelf of documents for a team. Open **Library →
Projects** to see the projects you belong to; **New project** creates one,
and you become its Owner.

### Personal project groups

In **Library → Projects**, each project appears once. Choose **New group**,
name it and save. Open **Groups** on a card, search for groups and select
as many as you want. **Confirm groups** saves the changes. **Cancel** discards
them. Clear all selections and confirm to return a project to **Ungrouped**.

Use the **All projects** menu to filter by group. Select a group to reorder
it with the arrows or choose **Edit group** to rename or delete it.
Deleting a group keeps every project and document. Each member has their
own arrangement. Losing membership removes that filing.

In Reader, **From Library** shows groups once you file a project. Select a
group, a project and then a document. Personal uploads stay available at
the top level. In chat, open the document menu and choose
**Choose projects or groups…**. A group ticks its current projects. Adjust
the individual choices and press **Use 3 projects** (it counts them). Overlapping
groups include each project once. Only current files in those projects are
searched. Earlier chat messages remain in context. Start a new chat for
a separate discussion. Choose the group again to include projects added to it
later.

### Drafting descriptions

Use **Generate description** in **Edit group** or **Edit project**.
Project drafting requires a Maintainer or Owner membership. The configured
helper receives current filenames and saved document descriptions, with
manual descriptions taking precedence. Group drafts also use project names
and descriptions. Large collections may be sampled. The helper can be
remote and the request counts toward your model budget. File contents
are excluded. Review the suggestion, choose **Use draft**, edit it and
save. Group descriptions are personal. Saved project descriptions are
visible to project members.

**Roles.** Each member has one role:

| Role | Can |
|---|---|
| Reader | see the project, its members, activity and documents |
| Contributor | also file documents they uploaded into the project, upload new versions and restore old ones |
| Maintainer | also remove any document, delete old versions, merge documents, rename the project, and add, remove or change members up to Maintainer |
| Owner | everything, including Owners and deleting the project |

A project always keeps at least one Owner, so the last Owner can't leave until
someone else is made Owner. You can't change your own role; another Owner (or a
Maintainer, for roles up to Maintainer) can change it for you.

**Adding people.** On a project page, open **Members → + Add people**, type a
name or their full email address, pick the person, choose a role and press
**Add**. Whether typing a name finds people depends on your organisation's
setting; a full email address always works. An admin always finds people by
two letters of a first name, last name, username or email (or "First Last"),
and sees their email addresses. "Awaiting approval" means the
account exists but an admin hasn't activated it yet. A person whose account an
admin has disabled shows "disabled": their role can't be changed, but a
Maintainer or Owner can still remove them.

**Filing an existing upload.** Open the project’s **Documents** tab.
Contributors and above see **File a document…** when they have uploads
available to add. If the filename matches a current document (ignoring case
and surrounding spaces), choose **Add as new version**, **Keep both** or
**Cancel**. If the file matches an older version, the first choice becomes
**Restore vN as current**. Filing an exact copy of the current file leaves
it unchanged.

**Organizing a course.** Put one project per course in a personal project
group. In each project's **Documents** tab, start at **Project root** and
choose **Upload folder**. Pick the individual course directory. The selected
folder name is included, so `course/labs/starter/README.md` and
`course/labs/solution/README.md` keep their own histories even if their
contents match. Paths are case-sensitive.

- Check the upload destination and the paths before pressing **Upload**.
  Skip private files, keys and answer sheets that members should not see.
  Everyone with project read access can read the files in all its folders.
- Browse with the folder tree and breadcrumbs, or choose **List all files**.
  The filter matches paths. **Include indexed text** also searches document
  contents. Open a nested Markdown file from the project to follow relative
  links to other text files and view supported local images.
- **New folder** sets the destination for uploads. Empty folders disappear.
  Maintainers and owners can use **Rename** and enter a full project path
  to move a document with its history. Keep the extension unchanged.
- To update, pick the same directory from the same destination. Review new,
  changed and absent paths. Missing files are never deleted automatically.
  For a unique match with identical bytes and the same extension, maintainers
  and owners can choose **Move existing document and history**. This also
  works for earlier flat uploads. The default is **Keep both paths**.
  If the file changed as well as moving, use **Rename** before re-importing.
- In Chat, open **Choose projects or groups…** and press **Files** beside
  a course. Select just the starter files for hints. Folder selections
  capture the current file list. Reselect after adding files.
  Start a fresh chat if earlier messages already contain solutions.

**Uploading many files.** Contributors and above can use **Upload files**,
**Upload folder**, or drop files or folders on **Documents**.

**Choose the file types.** When you pick more than one type of file, the app
first asks **Which file types should go up?** Each type has a switch and a
count, for example Markdown 40, PDF 12, Python 230. Turn off what you don't
want and press **Continue with 52 files**.

- Files of a type you turn off stay on your computer. Not even their names are
  sent.
- The types you turned off start off next time, in this browser.
- One upload takes at most 200 files unless your admin changed it. If the app
  says there are too many, turn off a type and continue. You don't have to pick
  the folder again.
- The next list says what was left out by type. **Change** takes you back.
- Hidden files, `node_modules` and unsupported types are always left out.

The list then shows what will happen. For individual files at the project root, the
following filename rules apply.

| The file | Becomes | Its other choices |
|---|---|---|
| A name the project doesn't have | a new document | |
| The name of one document here | its next version: "New version (v3) of setup.pdf" | Separate document, Skip |
| Exactly the current version of a document | "Unchanged: not sent" | |
| Exactly an older version | "Same as v2 of setup.pdf: left alone" | Restore as current |
| A name two documents here share | skipped, since the app won't guess which one | each of the two, by version and who added it; Separate document |
| A second file with the same name in what you picked | skipped | Separate document |
| Empty, too large (by default 50 MB for a PDF, 10 MB for text and Markdown), or not really a PDF | "can't be sent", with the reason | |

Project uploads accept PDFs, Markdown, plain text and supported UTF-8
source and configuration files, including Python, C/C++, JavaScript,
shell scripts, JSON, YAML and Makefiles. Opening a source preview never runs code. PNG, JPEG, WebP, `.csv`, `.raw` and `.bin` files are downloadable
attachments excluded from indexing and chat. Raster images also have a
preview. The default non-PDF limit is 10 MB per file. Unsupported files
are counted separately. Hidden files, hidden directories and `node_modules`
are skipped silently.

Files are sent two at a time, each with its progress. **Stop** finishes the two
in flight and sends no more; a file that fails keeps the server's reason and a
**Try again**. Afterwards one line sums it up ("12 sent: 9 new, 3 new
versions. 1 failed.") until you **Dismiss** it. You can switch tabs or open a
document meanwhile: the upload carries on, and the tab shows it when you come
back. Closing or reloading the page stops it (the browser asks first); what was
sent is safe, and picking the same folder again sends only the rest.

Uploading the same folder again is how you bring a project up to date: only
changed files are sent, and they become new versions. Files you upload here
go into the project only, not into your own library. On a server reached over
plain `http://`, the browser can't fingerprint files, so it can't tell an
unchanged file before sending it: every matching file is sent, and the server
answers "Unchanged" and stores nothing.

**Tags and descriptions.** When an admin has set up a helper model (**Admin →
Models → Helper model**), each document gets up to five tags and a one-line
description of what it is, written by that model once the document is indexed.
They show under the document's name on the **Documents** tab:

- A tag filters the list to the documents carrying it; press it again, or the
  tag beside the filter box, to show all. The filter box above the list matches
  names, tags and descriptions.
- Contributors and above have the pencil, to type the project's own tags and
  description in place (at most ten tags, a description of at most 300
  characters). The project's own words replace the helper's, stay across new
  versions, and show only in this project; **Use the helper's** brings the
  generated ones back. The pencil works without a helper model too.
- **Generate** asks the helper again for the current version. If the project
  has its own words, you're asked first, since they are replaced.
- **Write tags for N documents** asks for every indexed document here that has
  none, such as documents uploaded before the helper was set up.
- An upload's plan has a **Write tags and descriptions** tick, on by default.
  Clear it and that batch is indexed without tags; you can still write them
  later.

The helper writes after indexing, one document at a time, and only while
nothing is waiting to be indexed, so it never slows indexing down. A row says
"Writing tags…" until its tags arrive (about half a minute per document on a
machine without a GPU). It reads the file name, the headings and a sample of
the text of at most 6,000 characters, whatever the document's size, and is
shown the tags already used in the project so it reuses them. The project
chat's list of documents carries the descriptions too, which helps the
assistant pick where to look.

What the helper writes belongs to this project. If another project holds the
same file, it gets its own tags, written with its own tags in use, and never
sees yours: a code name you typed here can't turn up there. Filing a file from
your library into a project, or adding a version, asks the helper too.
Restoring an old version brings back the tags it had here.

In **Library → Documents**, a file you uploaded shows the description written
for your copy, and its tags you don't have yet as dashed chips: **+** keeps
one as your own tag. A file you see through a project shows that project's
description. The search box also matches descriptions and tags. **Generate tags** asks once for a file in your
library that has none, such as one shared with you.

**Versions.** Each document keeps its history. **v3 · 3 versions** opens it:
every version can be opened; Contributors can **Restore** an old one (it comes
back as a new version on top, nothing is lost) and use **⋯ → Upload new
version** (a file, or one from your library, with an optional note);
Maintainers can **Delete** an old version for good, and use **⋯ → Mark as
newer version of…** to merge two documents that are really one (this can't be
undone, but every file stays in the history). When two files have the same
name, check the version number and uploader in the merge list before confirming.
The project lists each document once, under its current filename. If you open an old
version, chat answers from that version and says it's an old one. A citation
in an old chat opens the version it quoted, with a banner saying it's an old
version and a link to the current one.
If you keep your own copy of a document a project has since moved past, your
Library row says so and offers **Open current**.

A Maintainer removes a document with × (with all its versions; a file nobody
else has in their library is deleted with it, so you're asked first).

**Indexing.** Each document shows where its indexing is: **Waiting to index (3
ahead)** while other documents go first (the server indexes one at a time per
worker), **Reading**, **Indexing**, **Indexed**, or **Failed**: point at it to
see why. The list follows along by itself while anything is moving. A document
that failed, or that nothing is working on (**Not indexed**), has **Retry index**
for Contributors and above. A file the server stopped on 3 times says "The file
may be damaged": try **Convert**, or upload a fresh copy.

**Activity** lists who changed what, newest first. If the history can't be loaded, the tab says so instead of showing an empty list.

**Sharing one document with one person.** In the Library, press **Share** on a
document you uploaded, find the person, and pick them. They can read it but
can't share it on. The same panel lists who you've shared with; × stops
sharing. If the list of people can't be loaded, the panel shows the error and a
**Retry** button.

**Leaving.** **Leave** in the project header. Documents you had in your own
library stay there.

**Asking the project.** The **Ask about this project** button in the project
header (shown to members who have the chat permission) starts a chat about all
of its documents at once; see [Asking a whole project](#asking-a-whole-project).

### Python playground

**Learn and Code.** In Library, open a project and choose **Open** on a
Markdown, text or PDF lesson in Documents. Choose **Learn and Code** on the
Reader toolbar. Use **Python script** to pick an exercise from that project.
Opening an ordinary local lesson gives you a temporary example instead.

On wide screens the lesson and editor scroll independently. When there is
less room, switch between **Lesson** and **Code**. The reading controls
still work and changing panes keeps your edits. Switching to another
document, leaving Reader or closing the workspace discards unsaved work.
Save a project draft or use **Download copy** first.


- **Start without a file.** Choose **Python playground** on the Reader welcome
  screen or **Library → Playground**. Edit the example in the temporary script.
- **Open a project script.** Choose **Playground** beside a Python file in
  **Documents**, or open the project's **Playground** tab and choose a script
  by its path. The existing **Preview → Open Python playground** path also works.
- **From the Reader.** Open a project Python file, or choose or drop a local
  `.py` file. Select **Run Python** in the toolbar to review an editable copy.
  In a local folder, you can also follow a Markdown link to a Python exercise.
  Files opened with **Choose file** follow the Reader's usual recent-file storage rules.

Opening an editor never executes code. Choose **Run Python** inside the editor
to start. Use `print()` to see a result. **Stop** ends a run. **Reset copy**
restores the initial text and clears selected helpers. Closing the editor
or leaving the Playground view discards unsaved edits. The original stays unchanged.

**Coding workspace.** In Library or a project, choose **Playground** for a
syntax-highlighted editor. From the welcome playground or Library, the new
tab link opens a fresh example. It does not copy your project or current edits.
In a project, choose a path in the file list or the phone picker. Switching
open scripts keeps each temporary copy in memory. A running script continues
when you switch scripts. Return to it to stop it. Imported helpers always use
the selected project versions, even when you edited a helper in another tab.

Use **Download copy** to keep your changes before leaving. **Format code**
loads Ruff on demand (about 11 MB uncompressed) and formats locally. It may
need a connection even if Python was saved offline. Undo with Ctrl+Z or
Command+Z in the editor. Press Escape then Tab to leave the editor by keyboard.
After a Python error, use **Go to line** when the reported location is in
the open script.

**Replay a Python run.** In the coding workspace, choose **Run with trace**
to execute the open script once. When it finishes, use **Next step**,
**Previous step** or the slider to explore the recording. Moving through
a recording does not execute the code again. Try the following example.

```python
total = 0
for value in [2, 3, 5]:
    total += value
print(total)
```

The highlighted line is about to run. **Local variables** shows short
previews of the values at that point. Step past the addition to see the new
total. Arrows show changes since the preceding step in the same scope.
When a line repeats, the timeline marks its visits. **Next visit** jumps
to the next time execution reaches that line. The loop header runs once
more to check for the end of the sequence. The recording also marks
exceptions and exits from functions.

Recording covers the open script only. It keeps up to 200 events or 128 KiB
of trace data, whichever comes first, with previews of up to 12 variables
per event. The program continues after recording fills up. The usual run
timeout still applies. A stopped or timed-out run has no replay.
Tracing can slow a program down and expose values on screen. **Clear trace**
removes the replay and binary view while keeping the printed output.
Editing or starting another run also clears the recording. Traces stay in
memory and are excluded from drafts and chat suggestions.

**Inspect binary data.** Select a project `.bin` or `.raw` file before
choosing **Run with trace**. Expand **Inspect binary data** to see the
original input bytes in hexadecimal and printable text. Choose a byte to
see its decimal and eight-bit binary values. The first byte has offset
zero. Page through 64 bytes at a time or enter a decimal offset and choose
**Jump to byte**. The inspector uses the input already loaded for the run.

**Save an exercise and resume it later.** Open a project script in the
project Playground or in Learn and Code. Choose **Save and autosave draft**
to keep the current working copy and later edits on this browser. Saving
is off by default for each script. Scratch scripts and quick previews stay
temporary. Use **Pause autosave** to experiment without changing the saved
copy. Resetting the editor while autosave is on also resets the saved copy.

Open **My progress** to find saved scripts in this project. Choose a script,
then **Resume draft** to load your saved code and restart autosave. Opening a
script first shows the project original. Resuming clears file selections
and output and never runs code. Select the needed tests and data again.
**Mark complete** records your own assessment. A later edit moves that
script back to **In progress**. These markers are personal, not grades.

Drafts are tied to this account, project, file and version. If the file
changes, **Download previous draft** lets you recover your edits as plain
text. Review them against the new original. **Clear draft** deletes the
saved copy and progress without changing the open editor. **Clear project
drafts and progress** removes this project's saved work for your account on
this browser, including unavailable files.

Use a private browser profile. Drafts remain on this device after sign-out
and are stored as plain text. They do not sync to another browser. Each
saved record contains code, file identity, a timestamp and completion status.
Test output, helpers, selected data and the solution comparison are excluded.
Use one tab per exercise. If a conflicting save is detected, storage fills
up or the copy exceeds 100,000 characters, download your edits before leaving.
Keep a download of important work in case browser storage is cleared.

This experimental feature is for small scripts you trust. The first run
loads about 13 MB from the app. Each run starts a fresh Python interpreter
in your browser with the working copy and any helpers you explicitly select.
Use the bundled standard library. Interactive input and installing packages
are unsupported.
Each tab runs one script at a time. Stop the active script before starting
one in another preview. Runs have a 10-second timer after startup. The editor accepts up to 100,000
characters and displays up to 65,536 characters of output after completion.
There is no hard memory limit. Large programs can freeze the tab.
If the browser cannot confirm isolation, execution stays unavailable.

**Run a single script offline.** While connected, choose **Save Python for
offline use** and wait for **Python saved**. Keep this tab and preview open.
Clear any selected project files, disconnect and run the working copy. You can
continue editing and running it without a connection. Reloading the app,
opening project files, fetching supporting files and sending chat messages need a
connection.

This option saves only the five public Python runtime files (about 13 MB)
in browser storage. It does not save your script, helpers, edits or output.
The runtime is shared by users of the same site and browser profile. Choose
**Remove offline Python** to clear it. Storage requires a secure browser
context such as HTTPS. If the browser clears storage or the runtime changes,
save Python again while connected.

To import a helper, select it under **Include project files** before running.
For example, if `main.py` uses `from parts.math_ops import double`, select
`parts/math_ops.py`. Select any other modules that helper imports too,
including package initialization files where needed. Importing a module
can execute its code. Check the selection before running.

Choose up to eight extra files totaling 512 KiB, including data files.
Select modules from the script’s folder or its subfolders. Use unique paths
with simple Python names such as
`math_ops.py` (letters A–Z, digits and underscores, starting with a letter
or underscore). Each multi-file run needs a connection to recheck the
project and download the selected versions. If a file changes or access
is denied, refresh the project and review your selection. **Clear selection**
keeps your edits and removes the supporting files from the next run.

For a small Python exercise, open the test script and select its helper
modules from the same exercise folder. Keep starter and solution files
separate. A successful `unittest.main()` run shows **Finished**.

**Use lab data.** Select the required `.json`, `.csv`, `.bin` or `.raw`
files under **Include project files**. Each run reads fresh copies. A script
can read all selected data and print it, so only select files it needs.
Use simple filenames such as `board-v2.json` or `pixels.raw`. Avoid spaces,
hidden paths and duplicate names in the same folder.

For example, open `lab/starter/check.py`. Select `numbers.csv` from
`starter` and `../fixtures/board.json` from the adjacent `fixtures` folder.
A script directly in `starter` or `solution` can use this shared data folder.
Python modules from the sibling folder stay out of the selection.

```python
from pathlib import Path
import csv
import json

board = Path(__file__).parent.parent / "fixtures" / "board.json"
print(json.loads(board.read_text()))
with open("numbers.csv", newline="") as rows:
    print(next(csv.reader(rows)))
```

If CSV files were skipped on a previous upload, add them to the project
after updating both the app and server.

**Test your working copy.** Open the module you are editing, for example
`starter/calc.py`. Under **Include project files and tests** in Learn and Code
or **Include project files** in the project Playground, select a trusted
test script from the same folder, such as `test_calc.py`. Select any other
modules and data it needs. Choose **Run tests** for that script. It runs as
a Python program and can import your edited `calc.py`. The selected test
and other helpers come from the project. Changes in their tabs are ignored.

Tests must have names starting with `test` or ending in `_test` before the
`.py` extension. Use ordinary Python module names for the exercise.
The runner executes one script at a time. It does not discover tests or
install packages. **Finished** means the script exited normally. Check
**Output** to confirm that the expected tests actually ran.

Choose **Give me a hint** for a local debugging suggestion. This uses the
error type when available and sends nothing to chat. If there is exactly
one matching `solution/calc.py` beside the `starter` folder, choose
**Reveal solution for comparison** to fetch and display it alongside your
working copy. The comparison is read-only and limited to 100,000 bytes.
**Hide solution** closes it. The comparison never runs or applies the answer.

If you have Chat access and Python reports an error, choose **Review error
for chat**. The suggested question includes the exception type and, when
available, a line number. Review the text and add only the details you want
to share. Leave out private data. **Cancel** returns to the working copy.

**Open draft in Chat** closes the editor, discards unsaved playground edits and
stores the reviewed draft on this device. It opens a new chat with no
documents selected. Existing drafts and pending attachments must be cleared
or sent separately first. Check the model and message, then choose **Send**
when ready. You can use **Read aloud** on the reply.

### Reviewing changes and managing storage

- Open a file’s version count, choose **From** and **To**, then **Compare text**. This compares extracted text. For formatting or images, open each version. Maintainers and owners can choose **More actions → Rename** to change the current project filename while keeping its extension.
- Choose **Upload new version** and select one of your library uploads. **Submit for review** lets maintainers see the text changes and publish the file. Upload local files to your personal library first. When review is optional, **Upload** publishes immediately.
- Open **Reviews, snapshots and storage** to withdraw a proposal or review changes. Another maintainer or owner must approve. If the current version changes, withdraw the old proposal and submit again.
- Maintainers and owners can name a snapshot. It keeps the list of filenames and versions visible to project members after files are removed. Opening a file still requires a retained copy in this project.
- Owners can require review for contributor updates to existing files. They can also limit storage in MiB or versions per file. Reaching a limit blocks additions. By default, older versions stay available until explicitly removed.

**Recovery controls in v2.19.0.** Maintainers and owners can choose **Restore snapshot**. Verify the snapshot list before confirming. The action restores retained files and names together, leaves later additions alone and stops if a required file is missing. Owners can enable **Automatically remove the oldest eligible version** with a version limit of at least two. Each update at the limit can permanently remove one earlier version. Current files and content in snapshots are skipped. Keep independent backups.

## Chat: models and streaming

### How long chats fit the model

Chat and Talk keep the saved conversation intact. When the model has a known
window of at least 32,768 tokens, the server aims to use up to 80% for the
initial input. For 128,000 tokens that is about 102,400. It estimates size
from characters and attachments. Tokenization varies and later tool results
can consume the remaining space.

When needed, the server replaces older attachments with markers, shortens
older tool results, then omits older exchanges from the model input. The
latest exchange is protected during early trimming. The usual reply reserve
still applies. Pins and the new request stay in the input. Pin details you
need throughout a long chat. A model may forget omitted details or give
incorrect answers even with room to spare.

Operators can set `CHAT_AUTO_COMPACT_PERCENT` from 50 to 100. At 100 only
the usual hard-limit trimming applies. This setting does not change the
loaded model size or make an extra summarization call.

Every chat message runs on the server — your browser never talks to a model
provider directly, and there's no per-device setup to do.

**When you send a message**, the server prepares context from your selected
scope. It may fetch passages before the first model call or let the assistant
search as needed. It streams the reply and saves progress. Once a text reply starts, you can switch
chats, close the tab or lose your connection. The server keeps working and usage
still counts. Reopen the chat to see saved progress under **Still generating…**.
Only one reply can run in a chat at a time. **Stop** ends generation and keeps
the partial reply. Talk goes on in the Reader and the Library, and ends when you open another
chat or close the tab.

**Check a citation.** If several folders contain the same filename, use
the full path in your question, for example `labs/starter/README.md`.
A short filename in a citation can link to a nested file when the name is
unique in that reply's scope. A bare page number needs a single source.

When you follow a page link immediately after a direct quotation, supported
browsers highlight the quote if it matches once in a single text segment on
that page (12–400 characters). For a paraphrase, repeated text or text split
by formatting, check the page manually. A highlight locates the wording.
Read the surrounding sentences to check the claim.

**Follow the reply.** Expand a tool line to inspect the request and result.
A search marked **Running in background** can stay open while the assistant
does something else. With thinking enabled, models that share thinking can
show a separate expandable section for each round. Older chats may group
tools below the answer.

See [Redirecting a reply](#redirecting-a-reply) and [Images, audio and video](#images-audio-and-video-in-chat).

If the latest reply fails, stops or reaches a limit, **Try again** replaces it
using the original message and files with your current model and chat settings.
Download any media you want to keep before replacing the reply.
For a partial answer, **Continue** keeps the text and sends a follow-up asking
the model to pick up where it left off. Either action starts a new model request.

**The message box** is one line, and grows as you write. The **Chat settings** button (the
sliders beside the paperclip) says who answers and what the chat is about; on a phone the empty
line says it. Press it for a row with everything a message goes with: who answers, what the chat
may read, the language you speak, how much the model thinks and how much of its context is used.
The row stays open or closed as you left it. What needs you shows
even while it is closed: files you attached, pinned passages, and a context that is nearly full.

**Who the assistant is.** A chip in the chat settings says who answers,
for example **Talking to: The Librarian**. It is there in the chat, in the chat
beside the page and, always in sight, during Talk. When an admin offers more than one profile,
tap the chip to choose another (the default is marked), or, in a new chat,
tap one of the cards under **Who would you like to talk to?**; each card shows
the profile's description. A pick applies from your next message in the open
chat, and new chats start with it in this browser. Typing without picking uses
the default. The list is read again when you open or start a chat, so a
profile an admin just added appears without reloading.
Each chat keeps its own profile: opening an older chat shows the one it used.
If an admin removed it, the chip says *The profile this chat used, Tutor,
was removed.* and the chat uses the default from your next message. You see a
profile's name and description, never its text.

**What the chat is about.** A chip in the chat settings says what the assistant
may look at. Click it for the menu:

- **No document**: the assistant doesn't search or read any document in this
  chat, so a general question isn't answered from a document, and messages are
  lighter.
- **This document: *name***, listed while a document is open in the reader: the
  assistant can search and read that document. A new chat starts with this
  when a document is open. For an old version the chip adds *v2 (old
  version)*.
- One entry per project that holds the open document, shown as the project's name. Picking it makes the chip read **Project: *name***.
- **All library documents**: the assistant can search every document you can
  open, whatever project it is in.
- **Choose projects or groups…** opens a window with the projects you belong to
  (or says *You're not in any project yet.*). Type to find one by its name or
  its group, and tick one, several or a whole group. **Files** beside a project
  narrows it to some of its folders or files. **Use 3 projects** at the bottom
  applies the choice. **Cancel** and Escape leave the chat as it was, and
  a press outside the window does nothing. Without permission to search
  documents the entry is **Choose a project…**, and pressing a project picks it.

**All library documents** isn't saved with the chat: it lasts while you stay in
that chat, and a page reload clears it. Several projects, or some of a project's
files, are remembered for that chat in this browser. On another device, choose
them again.

A single whole project you pick is saved with the chat, so it is the same on every device
and the chat list shows its name under the chat. Choosing **No document** or
**This document** takes the chat out of the project. Whether the open document
is used is remembered per chat, in this browser. Pins you added still go with
each message, and citations in earlier replies still open their documents, even
after you change what the chat is about. See [Asking a whole
project](#asking-a-whole-project) for what a project chat does.

**Check the sources under an answer.** Select a page number to open it.
For a project, the filename beside the page identifies the document.
Each displayed page appears under one label, in this order of priority.

- **Cited** means the answer links to the page. If the same page has two
  different quotations, select the inline link beside the one you want.
- **Read** means the page reader or extraction tool returned evidence from
  the page without an inline citation.
- **Matched** means the saved answer matched a source page, for example
  through shared wording, without a linked citation.
- **Searched** means a search returned a passage without a recorded read,
  match or linked citation.

These labels describe the saved evidence. A citation alone cannot confirm
that the claim is correct. Expand the tool lines to inspect more search
results. Older chats can lack tool details. Web links remain under **Web sources**.

**Citations:** when a reply used your document, the page numbers it cites
("page 4", "(page 4)") are links. Clicking one opens that document in the
reader at that page, opening it from the server first if it isn't the one
you have open. If you can no longer read the document, a notice says so
and you stay in chat. A reply still streaming when you click a citation
keeps going, and is there when you come back to Chat. In a project chat a
citation names its document, "(Guide.md, page 7)", and opens that document.

**Chat titles.** A new chat is named after your first message, cut to 60
characters. If your deployment has a helper model (an admin chooses one in
**Admin → Models**), it gives the chat a short title from your first message
and the first reply, a few seconds after the reply ends. The sidebar updates
by itself.
- A title you typed with **Rename** is never replaced by the helper.
- **✦ Generate title**, beside Rename, asks the helper again from the
  conversation so far, and replaces any title.
- A chat on a local model isn't sent to a helper running in the cloud. It
  keeps the first message as its title, and Generate title says why.
- When you sent a file's real values to one model, the helper never reads
  that model's reply. The title comes from your words alone.
- A chat that starts with a file and no words is titled from the file's name
  and the reply.
- On a phone or tablet, **Rename**, **✦ Generate title** and **Delete** always
  show beside each chat. With a mouse they show when you point at the chat.

**Picking a model:** the model picker in the chat sidebar is grouped by
**provider**, each group labelled with the provider's name as your deployment
configured it (for example `ollama` or `local`, plus any other server your
deployment has) and shows what each model can do — whether it supports thinking,
tools, images, and so on. You can choose among the models your admin offers.
The server sets the context size. The provider controls
reply length and how long the model stays loaded.

**How much the model thinks:** press **Thinking** in the chat settings and pick a
level (on a phone it shows a brain and the level). More
thinking can help with hard questions and makes you wait longer. Your pick
applies to all your chats in this browser, from the next message on. The level
marked *(default)* follows whatever your admin sets. The list stops at the
highest level your admin allows. The switch is hidden when only one level is
allowed, or when the model you picked can't think. Some models only turn
thinking on or off: they treat every level as on. Talk always keeps thinking off.

**Pausing a reply that is being read aloud:** a floating button stays above the
message box while a reply is read, wherever you have scrolled. It pauses,
resumes from the same place, and stops. If you go to the Reader or the Library
while the reply plays, the button goes with you. It moves with the voice; choose
its look under **Settings → Appearance**.

**The chat follows the voice.** While a reply is read aloud, here or in Talk, the line
being said stays in view. Scroll away to read something else and the page leaves you
alone; press **Back to the voice**, or scroll back to that line, and it goes along again.

**Drawings.** Ask for a drawing or an icon and the reply can hold an SVG, which shows as
a picture, animations included. **Show source** shows its code, and **Open full size**
opens it larger than a narrow column allows. Scripts, links and anything it would load from elsewhere are taken out
first. A drawing that has no background gets a white one in the dark theme. In a
Markdown document, a code block marked `svg` shows the same way. An SVG in your own
message stays as you typed it. Small models draw simple things, not always well.

**When a reply fails at the provider:** the message says why. "This model is
busy or rate-limited" (common with free models) means try again shortly or
pick another model. "The provider refused this request" comes with the
provider's reason (some providers refuse input their moderation flags).
"The provider rejected this server's credentials" and "The provider account
is out of credit" are for whoever runs your deployment. A request the
provider refuses outright doesn't count against your daily token budget.

**Adding or changing model providers is not something you can do from the
app.** There's no provider-management screen yet — an administrator adds,
removes, or reconfigures providers in the server's `.env` file and
[applies the new environment](MAINTENANCE.md#after-changing-env). If you want a model that isn't in the picker, ask whoever runs your
deployment to add it.

## What the assistant remembers about you

Some assistant profiles keep short notes about you between chats, such as
"Prefers plain English and step-by-step examples" or "Working through the
lab 3 exercises". New chats start with those notes, so you don't have to
repeat yourself.

**Two switches must both be on.**

| Switch | Who sets it | Where | Default |
|---|---|---|---|
| **Learn and adapt to each person** | An admin, per assistant profile | **Admin → Chat → Assistant**, in the profile editor | Off |
| **Learn from my conversations** | You | **Settings → Chat → Personalization & learning memory** | On |

The built-in **The Librarian** profile can't be made adaptive. On a new
installation nothing is remembered until an admin creates another profile
with **Learn and adapt to each person** ticked and you chat with it. Notes you
type yourself follow the same rule: they reach only chats that use an adaptive
profile. Phone calls and chats where you sent a text file's
[real values](#attaching-a-text-file) never read or write notes.

Turning **Learn from my conversations** off stops new notes and stops sending
saved ones. It doesn't delete them. **Clear all saved memory** asks
first, then deletes every card, including pinned and inactive notes.

**How notes get written.** In a chat with an adaptive profile, the assistant
can save a note itself. Every few messages (four by default), a background
step also reviews the recent conversation and updates the notes. In a chat on
a cloud model this happens only if your administrator set up a helper model.
Messages
shorter than 40 characters are skipped. Messages with a text file's real
values, and replies the assistant held back, are never reviewed. A chat on a
model that runs on your own server is reviewed only by a model on your own
server, and so is a chat you switched to a cloud model while its last eight
messages still include one from your own server. If no such model is
available, the review is skipped. Other chats on a cloud model are reviewed
without their **Local** notes: the review never sees them and leaves them as
they are.

**Where the notes go.** A note learned in a chat on a model that runs on your
own server is marked **Local**. Chats on a cloud model never receive Local
notes, whether in the prompt, in the assistant's report of what it saved, or
in a background review or **Compact**. Notes you type in Settings, and notes
learned in chats on cloud models, go to whatever model the chat uses. To let
cloud models use a Local note, choose **Allow in cloud chats** on it. Editing
a Local note keeps the mark. When the assistant in a chat on your own server,
or that chat's background review, rewords a note cloud models can already
see, the note stays visible to them only if the new wording differs in case,
ordinary sentence punctuation or spacing alone. Changing "5 degrees" to
"-5 degrees" or "50" to "50%" makes the note Local. "Prefers metric units."
stays. "Prefers metric units except in exams", "Is vegetarian" written over
"Is not vegetarian", and the same words in another order all become Local.
Symbols count like words, so "Budget is €500" written over "Budget is $500"
becomes Local too. A card's title shows how many of its active notes are
Local, for example **Global preferences (5/8) · 2 Local**.

One thing the mark can't cover: switching a chat from a model on your own
server to a cloud model sends the chat's earlier messages to the cloud model,
as any model switch does. An earlier reply that mentioned a Local note goes
with them, and so does a note the assistant saved in that chat. When it changed
a note there, only the new wording goes, not the old. Start a new chat for the
cloud model if that matters to you.

**Cards.** Notes are grouped on cards. A chat receives at most two of them:

- **Global preferences**: in every chat with an adaptive profile.
- **Project progress**: only in chats about that one project.
- **Profile progress**: only in chats with that profile and no single project.
  A chat about one project uses the project card instead. A chat over several
  projects, groups or **All library documents** uses the profile card.

Project and profile cards are titled with the project's or profile's name,
for example **Project: Thesis**. A card for a project you're no longer in is
titled **A project you're no longer in**, without the project's current name.
A card for a deleted profile is titled **A deleted profile**, and one for a
profile that was turned off shows **(turned off)** after its name. The counter
beside each title, such as (3/8),
shows active notes against the limit. By default a card holds 8 notes of up to
150 characters each. Your administrator can change both.

| Control | What it does |
|---|---|
| **Add** | Saves the typed note on **Global preferences**. |
| **Pin** / **Unpin** | A pinned note stays when the card is full, and the assistant can't overwrite it. |
| **Edit**, **Save**, **Cancel** | Changes the wording of a note and pins it, so your wording stays. |
| **Remove** | Deletes an active note. |
| **Local** badge, **Allow in cloud chats** | **Local** marks a note learned in a chat on a model on your own server; cloud models never see it. **Allow in cloud chats** removes the mark from that one note. |
| **Compact** | Shown when a card has notes it can merge. Merges repeated notes into fewer, using the server's helper model. Pinned notes are never merged. Local notes and other notes are compacted separately, never into one note, and Local notes only by a helper on your own server. |
| **Inactive notes (N) — not sent to AI** | Notes pushed out when a card was full, or dropped by **Compact**. They are never sent to a model. **Restore** returns one when the card has room. **Replace…** then **Swap with:** trades it for an active note. **Delete** removes one. **Clear inactive** removes them all. |

**Compact** is missing when the server has no helper model.
**Local-only (cloud compact off)** means every note Compact could merge on the
card is Local, and the server has no helper model of its own, so the notes are
never sent out to be compacted. When a cloud helper compacts a card's other
notes but there is no helper on your own server for its Local notes, Settings
says **Local notes were left as they are: no local helper model is set up.**
If your notes change while Compact is working, it stops without saving and
asks you to try again.

**A full card of Local notes.** A full card usually pushes out its oldest
unpinned note. A review that can't see the Local notes (a cloud chat's
review) is the exception: it keeps them and puts them after its own notes, so
its own notes are pushed out first. On a full card whose active notes are all
Local, every note that review writes goes straight to **Inactive**.

**No assistant learns yet.** At the top of the panel, Settings names the
assistants that use your notes ("Used in chats with: …"). If none does, it
says so: notes you add are kept, but no chat uses them until an administrator
turns on **Learn and adapt to each person** for a profile.

**When a change takes effect.** Edits you make in Settings reach every chat
from its next message. A note the assistant saves during a chat is used from
your next chat, or by an open chat after it has been idle for 30 minutes.

## Attaching a text file

Some things are easiest to ask with the file in front of the assistant: "how
should I change this `.env` to move the port?" You can attach small text files to
a message, and the app **hides secret values before the file leaves your browser**.

**Attach one.** Three ways, in the Chat view's message box:

- the **paperclip** (**Attach an image or a text file**), which also takes
  images, as before;
- drag the file onto the chat;
- paste a file from the clipboard into the box.

Text files are recognised by their ending (`.txt .md .env .json .yaml .yml .toml
.ini .conf .cfg .csv .tsv .log .xml .html .css .js .ts .jsx .tsx .py .sh .sql
.properties`, and any name starting `.env`) or by the browser calling them text.
Anything else is turned away with "Only images and text files can be attached
here. PDFs go in the Library." (A PDF, or a Word file, goes through the Library
and indexing instead; an audio file is still refused.) A file must be UTF-8 text:
otherwise the toast says "*name* isn't a text file".

**The limits:** 64 KB per file ("*name* is over 64 KB"), 128 KB of text per message
("The attached text is over 128 KB"). Past either, that file is left out and the
others stay. A message can carry at most 10 attachments, images included; the
box doesn't count them, the server refuses an eleventh when you press Send. An empty
file is refused when you attach it ("*name* is empty"). A file can be under 64 KB
and still bigger than the server’s configured context window. In that case,
the message is never shortened, so you get "*name*
is larger than this model's context: it may read only part of it." (it may: the
model's provider may keep only the end of a prompt that is too long), and the
context meter in the chat settings counts a file you've attached before you press Send.

**The chip.** The file appears above the box as a chip: its name, its size, and,
when something was hidden, **N values masked**. **The chip's text view shows exactly
what will be sent**, so look at it before you press Send: click the chip. The
**×** on the chip removes the file.

**What gets masked.** This is a safety net, not a guarantee: it catches the common
shapes, not everything.

- In an **env file** (a `.env`, `.env.production`, `prod.env`, or any file where
  most lines read `KEY=value`), **every value is masked** except ones that only
  describe the shape: nothing, `true`/`false`/`yes`/`no`/`on`/`off`, and a whole
  number of up to 6 digits (a port, a count). So `PORT=8000` stays and
  `DATABASE_URL=...` becomes `<masked URL, 55 chars>`. Keys, comments and line
  order stay, so "which line do I change?" still has an answer. A masked value
  drops its quotes (the mark replaces them), and a secret written inside a comment
  is masked like any other.
  **A short all-digit password is not masked**: `DB_PASSWORD=123456` looks exactly
  like a port to a program, and masking every small number would hide the ports
  the assistant needs. If a value like that is secret, change it before attaching,
  or edit the text in your message instead.
- In **any other text file**, only what **looks like a secret** is masked: a
  private key block, a token with a well-known start (`sk-`, `ghp_`, `AKIA...` and
  similar), something shaped like a JWT, the value on a `password:`, `secret=`,
  `token:`, `api_key=` or similar line, and the password in `user:password@host`.
  A secret in some shape that isn't on that list goes through.

**Sending the real values.** Open the chip. When values are masked the view says
"N values are masked." and offers **Send real values**. It asks first, naming the
model: "The real values will be sent to *model* and saved in this chat.", and,
when that model runs on a provider an admin marked **Cloud** (**Admin → Models**),
"...which runs on a cloud service...". **Yes, send real values** agrees;
**Keep masked** backs out. Saved in this chat means what it says: the real values
are kept in the chat's history on the server. The agreement is for the model you
were looking at: **change the model and masking comes back on** for every file,
with the notice "Masking is back on: you changed the model."

The agreement also stays with that model after you send, and so do its replies.
If you pick another model later in the same chat and ask a follow-up, the real
values are **not** sent to it, and neither is any reply from the model you agreed
for (it may have quoted them): the assistant sees only a short note in their place.
**You are told before you send.** As soon as you pick the other model, a line above
the message box says, for example, ".env was sent with its real values to
*model A*. *model B* won't be sent it, or the 2 replies that read it. Switch back to
*model A* to keep them in the conversation." It goes away when you switch back.
After you send, under the reply you read "*name* wasn't sent to this model: its real values were
agreed for another one. Earlier replies that read it weren't sent either." The note
is saved with the reply, so it is still there after a reload. Switch back to the
model you agreed for and the file and its replies are sent again. To use the file
with another model, attach it again (masked, or with real values agreed for that
model). A file you sent masked is unaffected and follows the chat to any model, as
do replies from before the file and replies from a model that was never given the
values. **What this does not hold back:** anything you typed or pinned yourself (it
is yours), and anything a model passes to a reader model as a written request. While
a file with real values is part of the conversation, a web search set to **Auto**
asks you first, as **Ask** does, so you see the query before it leaves.

**After you send.** Your message shows the file as a chip (name, size, "masked"),
not its text. The assistant reads the file as part of your message, whichever
model or provider it is, and is told that a `<masked, N chars>` mark is a value
you hid, so it shouldn't ask for it. A reload keeps the chip, but the text is shown
only in the session that attached it. In a long chat an old file is among the first
things dropped when the history has to be shortened.

## Speaking a message

The **microphone** button beside the paperclip turns what you say into text in the
message box. **It is off until an admin turns it on**, so if you can't see it,
that is the first thing to check: **Admin → Chat options → Voice input → On**. You
also need chat access.

**Using it.**

1. Press the **microphone** (**Speak a message**). The browser asks for the
   microphone the first time. The button becomes a red **Stop** with a running
   timer, and a **Cancel** (**×**) appears. **Esc** also cancels.
2. Speak, then press **Stop** (**Stop and transcribe**). The box shows
   "Transcribing…" with the timer frozen; **Cancel** still works and throws the
   recording away. A recording stops by itself at **2 minutes**.
3. The words appear in the message box **where your cursor was**, with a space
   put in if one was needed, and the cursor goes back to the box. **Nothing is
   sent.** Fix any mistakes, then press Send.

On a phone the word "Transcribing…" is hidden to leave room for the box; the
spinner, the timer and **Cancel** stay.

**When it can't.** The button shows, greyed, with its reason when you hover or
focus it: "Voice input needs a secure (https) connection" (browsers allow the
microphone only on https, or on `localhost`), or "This browser can't record
audio". If you blocked the microphone, pressing the button says "Microphone
blocked: allow it in the browser's site settings"; allow it there and press again.
A failed transcription leaves the box as it was and says why: "Voice input is
still getting ready, try again in a minute" (the first download, or a restart),
"Voice input isn't working right now. Ask your admin." (the model failed to load, or
voice is set up wrong; waiting won't help),
"Voice input is busy. Try again in a moment.", "The transcription server didn't
answer", or "No speech was heard". If an admin turns Voice input off while you are
recording, the recording can't be transcribed and you get "Voice input was turned
off."; the button disappears. If you leave the chat (to the Reader, say) while
recording or transcribing, the recording is thrown away and a message says so: "Your
recording was discarded: you left the chat."

**Your language.** The **Speaking** chip in the chat settings says what you speak, and one tap
changes it: it lists **Auto**, English, and each language your admin offers its own model for, with the model that hears it,
and **All languages…** opens **Settings → Chat → Speech language**, the same setting,
which is **Auto (detect the language)** or one language by name. Auto is right when you speak more than one
language; choose one when the same sentences keep being mistaken for another
language. The row only shows when Voice input is on and you have chat access. Your
admin sets what it starts as under **Admin → Defaults for users → Speech language**.
How good the result is depends on the language and the speech model: the default
model is much better at English and Spanish than at many others, and an admin can
choose another one (below). When the server's model is made for one language, the
row says so, and Auto listens for that language. Other languages may come out wrong.
When Google hears speech, the list holds only the languages its recognizer knows, and
a recognizer that can't tell them apart says so: **Auto (Sinhala on this server)**, with
"Auto hears only Sinhala: pick the language you speak" under it. Then pick yours, or
English and Tamil come out as Sinhala.

**What it does with your recording.** The server turns it into text and forgets it:
it isn't saved by the app to disk, the database or a log. With the default engine it never
leaves the server; if your admin set up a remote engine, the recording goes to that
service. A cloud model's reply isn't slowed by it. A model running on the same
machine as the server is: in one walk, on a CPU-only machine, a local model's
reply took about 1.5 to 2 times as long while a transcription ran, and read-aloud
narration slowed about 1.6 to 2.4 times (one machine, not a promise). The app keeps
the recording in memory only, and a reverse proxy in front of it may buffer an
upload to disk ([DEPLOYMENT.md](DEPLOYMENT.md#recordings-and-your-reverse-proxy)).

**For admins.** **Admin → Chat options → Voice input** is **On** or **Off**
(off to start with), saved the moment you choose, and it applies from the next
recording. Turning it on the first time starts a model download (about 464 MB for
the default), so the **Overview**'s **Voice input** line reads **Warning**
"Getting ready…" for about a minute on a CPU-only machine, then **OK**. The line
under the choice says where the value comes from (**Set here.**, **From the server
setting CHAT_VOICE_INPUT.** or **The default.**), and **Use the server setting**
hands control back. If the Overview says **Problem**, its line says why; fix it,
then switch Voice input Off and On to try again. The engine, model and costs are in
[DEPLOYMENT.md](DEPLOYMENT.md#voice-input).

**Choosing the speech model (admins).** **Speech model**, under the switch, lists the
models this server can run, with the languages each is for. Picking one saves at once;
under it you see how it runs, any note, and its licence. The first time, it downloads
(about 1 GB for a fine-tuned model), so the **Overview** reads **Warning** for a couple
of minutes. People get "still getting ready" until then. One model runs for everyone,
so choose a fine-tuned one only if the server serves that language: stock models stay
the right choice for English. **Use the server setting** goes back to the default.

**Offered to people (admins).** Under the list, **Offered to people** has a tick for each
model made for particular languages, such as the Sinhala and Tamil fine-tunes. A ticked
model hears its language whenever someone picks it on their **Speaking** chip; the model
above hears everything else. Ticking one downloads it, and it says **Downloading: people
see it once it's here** until it is on the server; tick it again if a download failed.
Each worker keeps up to three models loaded (`SPEECH_MODELS_LOADED`), so offer only
what people need: each `small`-sized model took about 0.7–0.8 GB of memory in a walk. Details in
[DEPLOYMENT.md](DEPLOYMENT.md#offering-models-to-people).

To add a model, open **Add a model from Hugging Face**, enter its repo as `owner/name`
and press **Add model**. It's checked straight away, and you're told if it can't be
used. Then choose it from the list. **Added here** lists the models you added, each
with a **Remove**, whether it's in use or not. A model that can't run on this server
shows greyed out, with the reason below.
Details are in [DEPLOYMENT.md](DEPLOYMENT.md#choosing-a-model).

**Who hears and who speaks (admins).** Two more choices sit in **Chat options**, for a
server that has Google Cloud set up ([DEPLOYMENT.md](DEPLOYMENT.md#google-cloud-speech)):
- **Speech recognition**: **Whisper on this server**, **An OpenAI-compatible server** or
  **Google Cloud**. One that isn't set up is greyed out and says what it needs. With
  Google, recordings go to Google, stop at 55 seconds, and the model list goes, since
  Google's recognizers have their own.
- **Google recognizers**, once Google is set up: every recognizer in the server's
  Google project, read from Google when the section opens (a few seconds), each with
  its model, languages and location. Tick the ones to use. Each language goes to the
  first ticked recognizer that lists it, so a Sinhala recognizer and a Tamil-and-English
  one each hear their own; Auto, and any language none lists, goes to the first (marked
  **Auto**), and **Move up** changes the order. People see each language on the
  **Speaking** chip with the recognizer that hears it. Recognizers are made in Google's
  console; check their languages here (a slip like `sl-SI` reads "Slovenian"). With
  nothing ticked, the server setting `GOOGLE_SPEECH_RECOGNIZER` is the one.
- **Voice for the chat and Talk**: **Kokoro on this server**, which reads with each
  person's own voice, or **Google Gemini-TTS**, with the voice you pick below it as the
  default. Each person can pick another of Google's voices under **Settings → Chat →
  Reply voice**, after hearing a sample. Google can speak Sinhala and Tamil. A third
  choice, Google's **Chirp 3 HD**, speaks Tamil but has no Sinhala voice: Gemini-TTS reads
  Sinhala sentences if the server has it set up, otherwise they aren't spoken. With either
  Google voice, each sentence of a reply is sent to Google Cloud. Documents and audiobooks
  keep Kokoro whatever you choose here.

Both save at once and apply from the next recording or sentence. Google bills per use,
and **Admin → Overview** says on its **Voice input** and **Chat voice** lines whether
Google accepts this server's key, and when the recognizer's Auto hears only one
language. Google's voice is slower to start than Kokoro: in one live check Talk's
first sound took about 7 s with Google speaking English, against about 3 s with Google
hearing and Kokoro speaking. Kokoro can also read Sinhala and Tamil through eSpeak. Try a short sentence
with the intended voice before choosing a provider.

## Talking with the assistant

**Talk** turns the chat into a spoken conversation: you speak, it answers aloud, and you
can cut in. It's the button with the sound-wave icon beside **Send**, in **Chat** and in
the chat beside a page. You see it when an admin has turned voice input on and given you
the `talk` role, on top of chat and read-aloud access; an admin always has it. It
listens for English unless you pick another language on its **Speaking** chip, and it
hears Sinhala or Tamil well when your admin offers a model for them or has Google
hearing you.

1. Choose a chat model and press **Talk**. The browser asks for the microphone the first
   time. Talk says **Starting** until the microphone is open, then **Listening**. Press
   **Mute** while it is starting and the microphone stays closed until you unmute.
2. The typing box makes way for the conversation: an animation of both voices, with
   **Mute** and **End** under it. What you say and what it answers appear in the chat
   above, as ordinary messages.
3. Speak, with no buttons. Your voice flows inward, in one colour. The reply's voice flows
   outward, in another. While it works something out, a light goes round. The words under
   it say the same: **Listening**, **Hearing you**, **Checking**, **Preparing reply** or
   **Speaking**. To change how it looks, see **Settings → Appearance → Voice animation**.
4. **To cut in, just speak, or tap the animation.** Speaking pauses the reply at once. If you
   were really talking, it stops, and your words join the conversation; if it was a cough
   or a knock, the reply carries on from the same word. Tapping the animation stops the reply
   there and then, and it listens for what you say next.
5. **Mute** closes the microphone, and the animation turns grey; you can still tap it
   while a reply is coming. **End**, or **Esc**, stops the reply, closes the microphone
   and gives you the typing box back. A page or an older reply being read aloud meanwhile
   goes on. Opening another chat ends Talk too, and so does signing out.
6. **Open the Reader or the Library and keep talking.** Talk comes along as a small
   floating control with the same animation, a word for what it is doing, **Mute** and
   **End**. The word is always there, so you can see that the microphone is open. What
   you both say still goes into the chat you started in; choose **Chat** to read it.

**On a phone** the text gets the whole screen. The controls stand open when you start and
fold away with your first words. What stays is a small button group in the corner: **Mute**,
a word for what it is doing, and **Interrupt** or **Send now** while there is something to
interrupt or send. The disc behind the microphone grows with your voice, so you can see that it
hears you. Tap the word to bring back the rest: **End**, the **Speaking** chip, **Talk
settings**, who answers, what the chat is about and **What it heard**. They fold away when you
talk, tap the text, or leave them alone for eight seconds.

There you also choose where the voices show. **Behind the text** draws both voices large and
faint behind the messages; while you scroll back to read, they disappear. **In a slim row** keeps
the text plain and puts a small animation in one row under it, with **Mute** and **End** always in
view. The choice is saved in this browser. A phone held sideways works the same way.

**Talking about what you read.** If the chat is about the open document, it follows the
document you open next. To hear the page itself, press **Read**: Talk is muted, so it
doesn't take the page's voice for yours, and a reply still on its way is written in the
chat but not spoken. **Unmute** stops the reading and goes on with the conversation.

**The web while you talk.** A spoken question is searched on the web only when your admin
lets the assistant search without asking first. Where it has to ask, it doesn't search
while you talk: type the question instead.

**Another language.** The **Speaking** chip in the Talk panel switches the language you
speak in one tap, mid-conversation: the next thing you say is heard in it, by the model
your admin offers for it. On **Auto**, the recognizer chooses unless the server sets a language.
Choose **Speaking → Sinhala** or **Speaking → Tamil** if Auto mishears you.
Talk asks each profile to follow your latest language unless you request another.
When the transcript is mostly Sinhala or Tamil script, Talk reinforces that request in the same script.
Kokoro can read Sinhala and Tamil through eSpeak. Pronunciation varies by voice. Google Gemini-TTS is a paid alternative. **What it heard** says which language and model heard each clip.
How well it speaks back depends on the voice your admin chose. When Google reads the
replies, **Settings → Chat → Reply voice** picks your own Google voice: press the play
button to hear a short sample in English, Sinhala and Tamil first. When Google hears you, the
panel says **Heard by Google Cloud**; when Google reads replies, **Settings → Chat**
says so, and your own voice in **Voice & reading** still reads documents.

The assistant only remembers the part of a reply you actually heard, so if you stop it
halfway it won't assume you heard the rest. Page numbers and web sources are left out of what
is spoken; the written reply in the chat keeps them. The conversation stays in the chat, with a
reply you cut short kept up to where you stopped it. On a phone, the screen stays on
while you talk.

**Your voice stays in your browser until you speak.** The listening happens on your
own device, and only the moments it takes for speech go to the server (and on to
Google, if your admin chose Google). The first
**Talk** downloads about 17 MB, once.

**What it heard** lists every clip: what it thought it heard, whether that counted as
speech, and how long each step took. **Copy numbers** copies them, which is useful when
reporting how it behaved.

**Use headphones if it interrupts itself.** On speakers the microphone can hear the
reply. It tries to recognise its own words and ignore them, but this hasn't been tested
on real speakers yet.

**Talk settings.** The sliders button in the Talk panel, or **Settings → Talk**, holds
how Talk listens on this device: the microphone's own processing (automatic gain, noise
suppression, echo cancellation), ignoring quieter voices, the pause that ends your turn,
how much speech counts as a turn, and how sure it must be that it's speech. Each shows
its default, this server's tested value, beside yours, and **Reset to defaults** puts
them all back. Changes apply the next time you start Talk. A phone and a laptop keep
their own.

**In a busy room.** Switch on **Settings → Talk → Ignore quieter voices**, and turn
**Automatic gain** off. Talk then ignores voices much quieter than yours, such as a
colleague a few desks away, so your turn ends when you stop; the panel says *Ignoring
voices 9 dB quieter than yours* while it's on. It compares with your recent turns: if
it cuts you off, raise **How much quieter**, or sit closer. It goes by loudness, so it
can't keep out a colleague who talks nonstop close by: if their sentences start getting
answered, use a headset microphone, which works best of all. If **Hearing you** stays on
after you've finished, **tap the animation to send** what you said. Some phones keep their
own volume control whatever the app asks; **What it heard** says so when yours does.

## Asking a whole project

A project is a shelf of documents for a team. A project chat lets you ask the
shelf instead of one file: "What are the features?", "How do I deploy and test
this, step by step?", "Which document says what the default is?". The assistant
searches the indexed current versions in that project. To ask about a
previous version, open it from history and choose **This document** in Chat.
To ask across every document you can open, choose **All library documents**. To
ask a few projects at once, choose **Choose projects or groups…**.

**Listen to a project briefing**

1. Start an empty chat and select a project or a group of projects. Leave
   the message box empty and remove any pins or attachments.
2. Select **Draft a project briefing**. This fills the message box with an
   editable request for a short summary with file and page citations.
   Add a topic if you want to narrow the briefing, then press **Send**.
3. Choose **Read aloud** on the answer. The floating button pauses, resumes
   and stops it. Open a cited page to check a finding.

The request asks for up to 120 words and for gaps or disagreements to be
mentioned. The model may miss details. Check the linked evidence before
using the summary.

**Start one**

1. Open **Library** and its **Projects** tab, and click a project.
2. Click **Ask about this project** in the project header.
3. The Chat view opens with a new chat that asks about the project: its chip in the
   chat settings reads **Project: *name***.
   Type your question.

You can also change an existing chat: open the chat settings, click the chip, then the project (listed
when the document you have open is in it) or **Choose projects or groups…**.

You need the chat permission and to be a member of the project. The button
shows only for members who have the chat permission. A site admin who is not a
member can open and manage the project but doesn't see the button, because the
assistant answers about a project's documents only for its members; add the
admin to the project first.

**What the assistant sees.** It is given a list of the project's documents (each
one's name, page count and headings) and can search them together, read exact
pages, and go through many pages for one goal, such as collecting every command
in order. A second, small model call does the bulk reading and hands back only
the facts, each with a quote the app has checked against the page, so the
assistant is not working from a paraphrase. Only each document's **current
version** is used. A document that is still being indexed, or failed to index,
is listed but can't be searched yet, and the assistant says so if your question
needs it. Reading many pages takes longer than a one-document question, most of
all on a slow model.

**Reading the answer**

- Each fact from a document is followed by its document and page, such as
  **(Guide.md, page 7)**. Click it and that document opens at that page in the
  reader. A document name that isn't in the project is plain text, not a link.
- Under the answer, select a page beside a document name to open it.
  **Cited**, **Read**, **Matched** and **Searched** distinguish the evidence
  for each displayed page.
- When the project's documents don't cover part of your question, the
  assistant says so. It may add what it knows in general, introduced as not
  from the documents and never with a page. If it needs current or outside
  facts, it may offer a web search; see the next section, which also says what
  to do when it doesn't.

**Chats in the sidebar.** A project chat shows the project's name in blue under
its title in the chat list, and opens with the same project on any device.

**If you lose access to the project.** The chip and the list show **Project
unavailable**. Send a message anyway and you get the notice "This project
doesn't exist or you don't have access."; that message isn't sent (it goes back
into the box), and the chat is no longer about the project, so send it again as
a general chat or pick another scope.

**What isn't possible.** Older versions of a project's documents aren't
searched. Open one from the history and choose **This document** to ask about it.

## Links in a reply

A link in a reply names its site after the words, like *report (example.com)*, because
the model picks the words. If the address itself carries text, the app shows you the
whole address and asks before opening it, or before loading a preview from it. Look
for anything private in it: a document or web page the assistant read can talk it into
putting your information there. If you didn't expect the link, choose **Cancel**.
Opening a link from the right-click menu skips the question.

## When the assistant offers a web search

By default the assistant **asks before it searches the web**. It sends the
displayed query to the search engine only after approval. A cloud chat model
may already have received your message and selected document context. When it needs facts that its documents and its own
knowledge can't give (news, prices, a version number, a system the documents
don't mention), it writes what it can say without the web and then shows a card
under its reply:

> **Search the web?**  
> *the assistant's reason*  
> [ the search it proposes ]  
> **Search the web** · **Not now**

**The card doesn't always come, most of all in a project chat.** The assistant
may answer from the documents and what it knows in general, say what the
documents don't cover, and stop there without offering. If you want the web
then, type **search the web for** and what you want, such as "search the web
for RHEL 9 packages for Python 3.13". The card comes back with a query; the
assistant may word it differently from what you typed, and you can edit it
before you press **Search the web**.

- **The search box is yours to edit.** Change the words, up to 300 characters,
  and what you see is exactly what is searched. Press **Search the web** or
  Enter in the box.
- **Search the web** sends the message "Search the web for: ..." and runs that
  one search for the next answer. The assistant then reads up to three of the
  results and answers. Each fact from a web page is followed by its site,
  **(example.com)**, and the pages it read show as links under **Web sources**.
- **While a search runs**, text chat can check a document, use the clock or
  explain background. The web search line stays visible. The assistant gets
  the results before its final answer. A slow search can use one extra model
  step per reply, which counts toward the normal token budget.
- **Approval is for one search.** If the assistant wants a different search, it
  shows a new card. Only the newest reply's card can be answered; an older one
  reads *Offered a web search*.
- **If you press Stop** while the assistant is writing the answer above the
  card, you keep the text so far but get no card for that reply. Ask again, or
  type "search the web for ..." with what you want, to bring the card back.
- **Not now** closes the card and sends nothing; the chat carries on. If you
  reload the chat while that reply is still the newest, the card is back.
- The card only shows what is searched, so read it: the query is the only text
  that leaves the server. The app stops the assistant from copying passages of
  your documents into a query, but it can't judge meaning, and a short sensitive
  phrase could still slip into one.

Your admin can change this under **Admin → Chat options → Web search**. With
**Search without asking**, there is no card: the assistant searches and reads on
its own and cites sites the same way. With **Off**, the assistant says it can't
look things up here. If the server has no search engine set up, no card appears.

## The daily token budget

Your deployment may cap how many tokens each user may spend per day (a day in
the deployment's timezone, UTC unless an admin set another under **Deployment**
— it resets at that zone's midnight). The chat sidebar shows **"N tokens left today"**
while you chat.

A reply you stop partway through, or one that fails, still counts against
this budget — using the token count the provider reported, or an estimate
based on how much text was generated if it didn't report one. Stopping early
doesn't refund the tokens already spent. The reading the assistant hands to
its separate reader, going through many pages of a project or reading web
pages, counts too.

When you run out:

- The send button disables while your budget is at zero.
- A request that slips through returns an error and you'll see a toast:
  **"Daily inference budget exhausted — resets at …"** with the reset time.
- Nothing is lost: your message stays, the document is fine, and everything
  comes back at the reset time.

An admin sets each person's budget under **Admin → People** (the **Budget** box
on their row). If you legitimately need more, ask yours.

## FAQ

**Where do I create a personal access token?**
In **Settings → Access tokens** (open Settings from the header gear or the
profile menu). The Admin console has no token features at all.

**Do I need a personal access token to use the app or the extension?**
App: no. Extension: yes — it's the only way it can authenticate.

**Can a token be shown to me a second time?**
No. The server stores only a fingerprint. Lost token = revoke + create.

**My colleague can't log in and sees "waiting for approval".**
That's the `pending` state every brand-new account starts in. An admin must
click **Activate** in the Admin section.

**I created a user in Keycloak but they don't show in the list.**
Expected. The app first hears about a user you created directly in Keycloak when
they **log in for the first time** (then they show up as pending, waiting for
activation). To list someone before that, use **Admin → People → Enroll a
person** instead.

**I deleted a user in Keycloak but they're still in the list — and a re-hire
with the same email can't log in.**
Deleting in the login system removes their ability to *log in*, but their app
account — documents, tokens, and all — remains, and their email stays locked
to it. To properly offboard: **Disable** them in the Admin section first
(kills their sessions and tokens), then **Delete** them there, which also frees
the email. If they were deleted in Keycloak first, **Delete** in the Admin section
still removes the app account.

**The assistant asked me before searching the web. Can I turn that off?**
That is the default on purpose. An admin can change it under **Admin → Chat
options** (**Search without asking**), but only an admin: it applies to
everyone on the server.

**The chip says "Project unavailable".**
The chat is about a project you can no longer see (you were removed, or it was
deleted). Pick another scope from the chip; sending a message in that state
shows "This project doesn't exist or you don't have access." and unlinks the
project from the chat.

**I was made admin but don't see the Admin button.**
Reload the page — the app refreshes your role when it re-checks your account.

**Budget says "0 tokens left" but I haven't chatted today.**
The day is measured in the **deployment's** timezone (UTC unless an admin set
another), not yours — "today" can end (or not have started) at what feels like
an odd hour. The reset time is always shown
in the toast and the sidebar.

## Redirecting a reply

While a text reply is running, type an update. Press **Enter** or **Queue**
to send it after the answer finishes. Choose **Steer now** to stop the
current reply, keep the partial answer and send your instruction as the next
message. The stop can take a few seconds.

Each chat can hold one queued text message in the current tab. You can edit
or remove it before it sends. If you switch chats, return to that conversation
to send the queued message. Reloading or closing the tab clears unsent items.
If the model or document changes, review the held message before resending.

A tool-capable assistant can ask for missing details while completing
independent calls it has already requested. Answer in the same conversation.
The question stays in the chat even if you come back later.

## Images, audio and video in chat

Paste a direct HTTPS media link, such as a public PNG, MP3 or MP4, or ask for one. Click the preview control to
load it in a sandbox. The hosting site can see your IP address when you load
the file. Pages that need scripts or an embedded player may only work as links.

For example, ask “Create an illustration of the lighthouse at dusk.”
If a proposal does not appear, check the [profile settings](#profile-setup-checklist).
For narration you also need read-aloud access.

With generation enabled, ask for an image, narration or video. Review the
prompt and provider in the reply, then click **Generate** for that media type.
You can keep chatting, change pages or close the tab. Reopen the conversation
to view, play or download the result. **Cancel** discards the result, though
the provider may continue running and charging. **Try again** starts another
request and counts toward your daily limit.

Admins can also enable pictures saved during document conversion and media
search. Media search requires SearXNG and automatic web search. Ask for a
figure from the current document, such as "show me Figure 3", or a media link
from the web. A figure is found by its caption. The assistant can't see saved
pictures, so for one without a caption it goes by the text beside it and can
pick the wrong one. Open the page to check.

---

*UI references: `src/components/settings/SettingsDialog.jsx`, `src/components/ProfileMenu.jsx`, `src/components/account/ProfilePanel.jsx`, `src/components/account/AccountPanel.jsx`, `src/components/chat/ChatSidePanel.jsx`, `src/components/chat/ScopeChip.jsx`, `src/components/chat/WebOfferCard.jsx`, `src/components/projects/ProjectPage.jsx`, `src/components/admin/ChatOptionsSection.jsx`, `src/components/NarrationMiniPlayer.jsx`, `src/components/admin/AdminConsole.jsx`, `src/components/admin/ConsoleShell.jsx`, `src/components/admin/OverviewSection.jsx`, `src/components/admin/DocumentsSection.jsx`, `src/components/admin/DeploymentSection.jsx`, `src/components/DoclingConvertDialog.jsx`, `src/components/Header.jsx`, `src/components/ViewSwitcher.jsx`, `src/components/chat/InferenceRow.jsx`, `src/components/ChatSidebar.jsx`.*

## Extension downloads

Open **Settings → Downloads**. The app serves the packages from your own
deployment. Expand **SHA-256 checksum** to compare a downloaded file with the
build. Extensions send the text you choose to read to your speech server.

- **Chrome** — Extract the ZIP into a permanent folder. Open
  `chrome://extensions`, enable Developer mode, click **Load unpacked** and
  select the folder containing `manifest.json`. Set the server URL in Options.
  For updates, replace the files there and click **Reload**.
- **VS Code** — When the operator includes a VSIX, download it and use
  **Extensions → … → Install from VSIX** in VS Code 1.90 or later. Set
  `naturalReader.serverUrl` in user settings. Open a Markdown file, run
  **Natural Reader: Read File** and click Play in the sidebar. Install newer
  packages the same way.

If sign-in is enabled, use a separate **Read aloud** token per extension.
Save it in Chrome's extension options or run **Natural Reader: Set Access Token**
in VS Code. Use HTTPS for remote servers.
