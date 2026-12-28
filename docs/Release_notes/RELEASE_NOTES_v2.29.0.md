# Natural Reader v2.29.0 — Safer shared servers

This release fixes security problems found in a review of v2.28.0. If other
people can reach your server, upgrade soon. Several fixes only take effect after
the manual steps below.

## What changes for people

- One person can have three replies being written at once, over all their chats. A fourth is refused with a message and their text is kept. An administrator can change this with `CHAT_MAX_ACTIVE_TURNS`.
- A link in a chat reply names its site. When its address carries text, the app shows the whole address and asks before opening it. The browser's own right-click menu doesn't ask.
- A document that is too large to read safely is marked failed, with the reason. Every other document carries on.
- A new password needs 12 characters. Ten wrong passwords in a row pause the account, for a minute at first and 15 at most. Nobody is signed out by the upgrade.
- Only an administrator can change an email address. Mark it verified in Keycloak when you change one, or the app keeps the old address.

## What changes on the server

- Sign-in and project roles are checked before an upload is read.
- Each document is read in a separate process with limits on pages, text, memory and time.
- Every upload keeps `UPLOAD_MIN_FREE_MB` free, not only batches into a project.
- Voice input accepts only the recording formats browsers and phones make.
- Compose moves Keycloak from 26.8.3 to 26.8.4, which includes [Keycloak's own security fixes](https://github.com/keycloak/keycloak/releases/tag/26.8.4).
- **Admin → People** works again on Keycloak 26.8.2 and later. Those versions refuse the app's service account until its realm is updated, so nobody can be enrolled and no role can be changed.
- `./startup.sh upgrade-keycloak` is new. It replaces only Keycloak, then updates the realm.

New settings, all optional: `CHAT_MAX_ACTIVE_TURNS`, `EXTRACT_MAX_PAGES`,
`EXTRACT_MAX_CHARS`, `EXTRACT_MEMORY_MB` (Linux only), `EXTRACT_TIMEOUT_S` and
`BACKEND_MEMORY_LIMIT`. See the [limits and their defaults](../DEPLOYMENT.md#limits-on-reading-a-document).

## Upgrade from v2.28.0

1. **Back up** the database and documents with the [maintenance guide](../MAINTENANCE.md#backup-and-restore). Keycloak keeps its accounts in the same database, and a newer Keycloak may change it for good.
2. **Get the code:** `git fetch --tags && git checkout v2.29.0`.
3. **Backend:** `./startup.sh rebuild`. Use `rebuild`, not `start`. The compose file changed, so with Podman `start` would also recreate Postgres.
4. **Keycloak:** `./startup.sh upgrade-keycloak`. It asks for the password of Keycloak's own `admin` account. Nobody can sign in while Keycloak restarts, usually for less than a minute. If your Keycloak runs elsewhere, upgrade it there and apply the [realm settings by hand](../DEPLOYMENT.md#bring-an-older-realm-up-to-date).
5. **Web app:** `npm ci && npm run build`, then copy `dist/` to your web server if it serves a copy.
6. **nginx:** compare both of your sites with the samples for the [app](../sample_configs/chat.example.com.sample) and [Keycloak](../sample_configs/auth.example.com.sample). The app's site now takes large requests only on the routes that need them. Keycloak's site opens its admin console and admin API only to the addresses you list. **Your backend's address must be on that list**, or **Admin → People** stops working.
7. **Check:** `./startup.sh doctor --running`, then sign in, reload open tabs and find v2.29.0 in **Settings**. Upload a document. In **Admin → People**, add a role to a test account and take it away again.

No database migration or reindex is required from v2.28.0. Schema 047 and
browser extension 0.3.1 are unchanged. An environment of your own in `.venv` needs
`./startup.sh init` again, because the backend now requires FastAPI 0.166.

## What remains

- Converting a PDF with Docling still runs inside the backend. Set `BACKEND_MEMORY_LIMIT` if the machine runs other things.
- Someone who knows an account's name can keep it paused by typing wrong passwords. Each pause lasts 15 minutes at most.

## Rollback

Check out v2.28.0, then run `./startup.sh rebuild` and build the web app again.
Don't run `start` there: it would put Keycloak 26.8.3 back on a database that
26.8.4 has already used, which hasn't been tested. Keep the realm settings and the
nginx sites; v2.28.0 uploads work with them. The new settings are ignored.
