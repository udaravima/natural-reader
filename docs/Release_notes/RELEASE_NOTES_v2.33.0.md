# Natural Reader v2.33.0 — Drawings in the chat, a page that follows the voice, and nothing skipped

A reply read aloud could leave out a whole list without a word. It now says
everything, in the chat and in **Talk**, and the page keeps the line being said
in view. SVG drawings show as pictures instead of code. And in Talk, small models
look up the time instead of saying "Let me check" and stopping there.

**The server changed: rebuild the backend as well as the web app.** The database
stays as it is.

## What changes for people

- **Nothing is skipped when a reply is read aloud.** A long list counted as one sentence, took longer to voice than the browser waits, and was passed over. Lists and tables are now read item by item and very long sentences in parts, so the first sound comes sooner too. Short sentences such as "No." are read as well.
- **When the voice doesn't answer,** the reading pauses and **Resume** goes on from the same place. In Talk, a message says that the rest of the reply is written in the chat, and Talk listens again.
- **The chat follows the voice,** in Talk and when a reply is read aloud. Scroll away and the page leaves you alone. **Back to the voice**, or scrolling back to the line, takes you along again.
- **Drawings.** An SVG in a reply shows as a picture, animations included, with **Show source** and **Open full size**. In a document, a code block marked `svg` does the same. Scripts, links and anything a drawing would load from elsewhere are taken out first, and a drawing that is broken or far too large shows a message and its code.
- **A diagram or drawing at the end of a new reply** comes into view. It used to land partly below the screen.
- **Ask for the time in Talk** and a small model such as `gemma4:e4b` looks it up. Before, it often only said that it would, or made up a time.
- **Code isn't read aloud** in Talk and on phone calls, also when it has empty lines in it.
- **Chat says why it failed:** an expired session, no chat access, or a server error. Before, all of them read "Chat is offline".

## What changes for admins

- **Keycloak's admin side can stay private.** With `KC_ADMIN_BASE_URL` the backend reaches Keycloak at a private address, so your public proxy can close the admin API to everyone. **Admin → Overview** has a **Keycloak administration** check.
- **A permission change that Keycloak refused** says that it wasn't saved.
- **New guide:** [self-hosting checks for a home network](../SELF_HOSTING_CHECKS.md), for certificate warnings on Wi-Fi, a chat that fails while documents open, permissions that won't save, and phone extensions that stop together.

## Upgrade from v2.32.0

1. **Back up** with the [maintenance guide](../MAINTENANCE.md#backup-and-restore). There is no migration this time; it is still the simple way back.
2. **Get the code:** `git fetch --tags && git checkout v2.33.0`.
3. **Keycloak's private address (optional):** if Keycloak runs on the same machine with the bundled setup, add `KC_ADMIN_BASE_URL=http://127.0.0.1:18080` to `.env`. Other setups are in the [deployment guide](../DEPLOYMENT.md#keep-keycloak-administration-private). Without it, everything works as before.
4. **Backend:** `./startup.sh rebuild`. A restart isn't enough: it keeps the old code and the old `.env`.
5. **Web app:** `npm ci && npm run build`, then copy all of `dist/` to your web server if it serves a copy.
6. **Check:** reload open tabs and find v2.33.0 in **Settings**. Ask the chat to "draw a small house as an SVG", then ask for a list of twenty things and press its read-aloud button. If you did step 3, see that **Keycloak administration** under **Admin → Overview** is fine.

No migration, Keycloak upgrade or reindex. Schema 048 and browser extension
0.3.1 are unchanged. Coming from v2.31.2 or earlier, do the
[steps of v2.32.0](RELEASE_NOTES_v2.32.0.md#upgrade-from-v2312) too.

## What remains

- Small models draw simple things, not always well. An SVG in a document is drawn only from a code block marked `svg`.
- With picture generation on, a model may offer a generated picture when you ask for an icon. Say "as an SVG" to get a drawing in the chat.
- In Talk, a vague request such as "Can we test it?" doesn't always reach the clock on a small model.
- In the **Reader**, a very long sentence can still mean about 45 seconds of silence. It is then read in the browser's own voice, with a message that the server can't be reached. This release changes the chat and Talk only.
- Not tested for this release: following the voice on a real phone with a real microphone, and Safari.

## Rollback

Check out v2.32.0, run `./startup.sh rebuild` and build the web app again. The
database is the same. Drawings in saved chats show as code there. v2.32.0
ignores `KC_ADMIN_BASE_URL`: if you closed the admin API at your proxy, let the
backend through again, or **Admin → People** can't change permissions.
