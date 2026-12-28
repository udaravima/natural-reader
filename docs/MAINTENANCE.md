# Maintenance

The routine jobs for a Natural Reader server run with `./startup.sh start`: the
backend in a container, with Postgres, Keycloak and SearXNG beside it. Setting
the server up the first time is [DEPLOYMENT.md](DEPLOYMENT.md).

Run the commands from the checkout. They use `podman`; with Docker, write
`docker`. From a terminal installed as a snap (VS Code's, for one), put
`env -u XDG_DATA_HOME` in front of `podman` and `./startup.sh`.

## At a glance

| Job | When | How |
| --- | --- | --- |
| [Check it's healthy](#is-it-running) | after any change, or when something seems off | `curl -s http://127.0.0.1:8000/v1/health` |
| [Survive reboots](#surviving-reboots) | once per machine | `./startup.sh enable-autostart` |
| [Apply a `.env` change](#after-changing-env) | every time you edit `.env` | `./startup.sh rebuild` |
| [Back up](#backup-and-restore) | before every upgrade, and regularly | one script, run by hand or nightly |
| [Upgrade](#upgrading-to-a-new-release) | a new release | back up, check out, rebuild both halves |
| [Upgrade Keycloak](#upgrading-to-a-new-release) | the release notes say so | back up, then `./startup.sh upgrade-keycloak` |
| [Roll back](#rolling-back) | an upgrade went wrong | restore the backup under the old release |
| [Rotate secrets](#rotating-the-keycloak-secrets) | a realm created by v2.11.0 or earlier; a secret that may have leaked | Keycloak console, `.env`, `./startup.sh rebuild` |
| [Free disk space](#freeing-disk-space) | the disk fills up; after many rebuilds | `podman image prune` |

## Installation diagnostics

From the Linux checkout associated with your installation, run
`./startup.sh doctor` before quickstart. This optional command uses host
Python 3.8+ and the standard library. Quickstart itself needs no host Python.

- The default checks the selected engine, Compose configuration, Node, npm,
  curl or wget, common local ports, document storage and host resources.
  An idle backend port is normal before installation. An occupied backend
  port must answer the health check. Other occupied service ports are warnings.
- After startup use `./startup.sh doctor --running`. This skips frontend and
  port preflight checks and requires a database-ready backend with Kokoro
  loaded. A failure returns exit code 1. Warnings alone return 0.
- The probe uses IPv4 loopback and the configured PORT. A matching server
  may belong to another checkout. Check the deployment directly for a
  service bound exclusively to a different address. The check does not
  exercise sign-in, synthesis or external providers.
- Use simple one-line KEY=value assignments. The diagnostic reads literal
  settings without executing .env, and suppresses command output and file
  values. Shell expansions can differ at startup. A configured optional
  file must be readable. An unset one is informational.

### Two simultaneous readers

To size speech rendering independently of chat, run these commands one at a
time from a Linux checkout with backend dependencies and local Kokoro assets.
This optional benchmark loads real models. Doctor itself does not load them.

```bash
TTS_CPU_THREADS=1 TTS_LANES=1 .venv/bin/python -m scripts.bench_readers
TTS_CPU_THREADS=1 TTS_LANES=2 .venv/bin/python -m scripts.bench_readers
```

An isolated CPU run capped at two CPUs and 2 GiB measured three pairs of
requests after warm-up. The second reader's median queue time fell from
1.62 seconds to under 1 ms with two lanes. Median completion fell from 3.23
to 1.76 seconds. Peak process memory rose from 572 to 1,007 MiB. These are
local synthesis measurements, excluding HTTP, chat and transcription.
Keep one lane on memory-constrained machines. Measure under your own workload
before adding a lane. Available host memory can exceed container limits.

## Is it running?

```bash
podman ps --format '{{.Names}}\t{{.Status}}'   # natural-reader-postgres (healthy), -searxng, -keycloak, -backend
curl -s http://127.0.0.1:8000/v1/health          # {"status":"ok","model_loaded":true,"database":"ok"}
./startup.sh logs                                # follow the backend; Ctrl-C stops following, not the backend
```

- **`database: unavailable`** means the backend can't reach Postgres. It keeps
  trying in the background, so it recovers by itself once Postgres is back.
- **`status`** is read-aloud's own state (the Kokoro model), not the whole app's.
- The port is the backend's `PORT` (8000 unless you changed it).
- The log files are under `LOG_DIR` (`./logs` by default) and rotate by
  themselves: `server.log`, and `audit.log` for every change to who holds what.
- In the app, **Admin → Overview** and **Admin → Deployment** show the same
  picture, and flag a setting that needs attention.

## Surviving reboots

**On podman, a reboot leaves the containers stopped** until you run this once on
the machine:

```bash
./startup.sh enable-autostart
```

It turns on lingering for your user (your services run without anyone logged
in) and `podman-restart.service`, which starts every container whose restart
policy is `always` (all four are) when the machine boots.

- Check: `loginctl show-user "$USER" -p Linger` says `Linger=yes`, and
  `systemctl --user is-enabled podman-restart.service` says `enabled`.
- **Docker** restarts them itself once its daemon starts at boot
  (`systemctl enable docker`).
- `./startup.sh stop` removes the containers, so a deliberate stop stays stopped
  through a reboot. `./startup.sh start` brings it back.

## After changing `.env`

**Run `./startup.sh rebuild`.** The backend container reads `.env` once, when the
container is created. `podman restart` keeps the old values, and so does
`./startup.sh start` when the code hasn't changed: it makes a new container only
for a new image. `rebuild` always makes a new one. (Checked with podman-compose
1.5.0: a value changed in `.env` reached the container only when it was
recreated.)

Two exceptions:

- **Keycloak's own settings** (`KC_HOSTNAME`, `KC_PROXY_HEADERS`)
  belong to the Keycloak container, so recreate that one:
  `podman rm -f natural-reader-keycloak`, then `./startup.sh start`. Its realm
  and accounts live in Postgres, so nothing is lost.
- **Values Keycloak reads only once:** the two client secrets,
  `KC_BOOTSTRAP_ADMIN_PASSWORD` and `KC_SEED_USER_PASSWORD` fill the realm when
  it is first created. Changing them in `.env` later changes nothing in Keycloak;
  see [Rotating the Keycloak secrets](#rotating-the-keycloak-secrets).

## Backup and restore

**The trap: Keycloak lives in the app's database.** Its realm (accounts,
passwords, clients) is the `keycloak` schema of the `natural_reader` database,
so one dump holds both, and restoring an older dump rolls Keycloak back too.
Losing that schema without a backup is worse than it looks: a new realm gives
every person a new identity id, and the app then refuses each existing person
at sign-in with HTTP 409 "email already linked to another identity" until
their old link is cleared by hand.

What to keep, and what losing it costs:

| What | Where | Without it |
| --- | --- | --- |
| The database `natural_reader` | volume `pgdata`, container `natural-reader-postgres` | People, chats, generated files, media usage, projects, settings, document text and passages, and Keycloak's realm |
| Uploaded files and their pictures | `DOC_STORAGE_DIR` on the host (default `./data/pdfs`; pictures in `figures/`) | A document can't be opened in the reader, re-indexed or converted ("Upload the file again first"); its passages still answer chat questions |
| `.env` | the checkout | The secrets. A new `SESSION_SECRET` only signs everyone out; a new `OIDC_CLIENT_SECRET` must then match the one the restored realm holds, or sign-in fails |
| `CHAT_ASSISTANT_PROFILE_FILE`, `SPEECH_MODELS_FILE` | wherever `.env` points, if set | Those settings |
| Volume `cache` | models (Hugging Face, converted speech models) | Nothing: downloaded again, slowly |

The database and the files belong together: a document uploaded or deleted
between the dump and the copy leaves a row without its file, or a file nothing
points to. Stopping the backend for the minute it takes gives a matching pair.
The dump alone is consistent either way (`pg_dump` reads one snapshot).

**Back up manually or nightly**

Since v2.25.0, the database backup includes the last synchronized Library
position for each reader and document (migration 047). A restore brings
those positions back to the time of the dump. Positions for local files
and recent copies stay in browser storage. The server backup cannot recover
those positions or offline audio held in an open tab.

Save the following as `~/bin/nr-backup.sh`, edit the paths and run
`chmod 700 ~/bin/nr-backup.sh`. Requires Bash, Python 3.11+, rsync and Podman.
Use the host directory from `DOC_STORAGE_DIR` (or legacy `PDF_STORAGE_DIR`).
For a direct Compose deployment check the actual `NR_DATA_DIR` mount.
List any configured external files using the paths visible on the host.
Keep the backup destination outside all source directories.

```bash
#!/usr/bin/env bash
set -euo pipefail
umask 077
cd /path/to/natural-reader
documents=./data/pdfs
profile=       # CHAT_ASSISTANT_PROFILE_FILE
speech=        # SPEECH_MODELS_FILE
google=        # GOOGLE_APPLICATION_CREDENTIALS, or reprovision separately
mkdir -p "$HOME/nr-backup"
B=$(mktemp -d "$HOME/nr-backup/$(date +%F)-XXXXXXXX")
install -m 600 .env "$B/env"
if [[ -n "$profile" ]]; then install -m 600 "$profile" "$B/profile"; fi
if [[ -n "$speech" ]]; then install -m 600 "$speech" "$B/speech"; fi
if [[ -n "$google" ]]; then install -m 600 "$google" "$B/google"; fi
test -d "$documents"
test "$(podman inspect -f '{{.State.Running}}' natural-reader-backend)" = true
podman stop natural-reader-backend >/dev/null
trap 'podman start natural-reader-backend >/dev/null' EXIT
podman exec natural-reader-postgres pg_dump -U natural_reader -Fc natural_reader > "$B/natural_reader.dump"
rsync -a "$documents/" "$B/pdfs/"
podman start natural-reader-backend >/dev/null
trap - EXIT
python3 scripts/backup_checksums.py record "$B"
echo "Backup complete at $B"
```

Keep an encrypted off-machine copy and retain known-good generations. The
checksums detect accidental changes after capture. They cannot authenticate
an untrusted archive or detect files omitted from the original selection.
Keep any custom SearXNG settings and deployment overrides separately.

For nightly backups run the script once by hand, then use `crontab -e`.

```text
30 3 * * * $HOME/bin/nr-backup.sh >> $HOME/nr-backup/backup.log 2>&1
```

Rootless Podman needs lingering for unattended jobs. Check the next morning's
log and available disk space. Each run creates a new full copy.

**Restore preflight**

Only restore a trusted backup. Set `B` to its directory and `documents` to
the exact host destination. Verify both paths and make a separate backup of
the current installation before proceeding. Run these checks from the checkout
and **stop on any error**. The checksum step requires a backup recorded by
the updated script. For older backups validate a disposable restore first.

```bash
python3 scripts/backup_checksums.py verify "$B" &&
  podman exec -i natural-reader-postgres pg_restore --list < "$B/natural_reader.dump" >/dev/null
```

Review `env` and restore the required settings and optional files to their
configured paths with restrictive permissions. Reconcile rotated secrets and
database credentials. Recreate containers if environment or mount settings
changed. The database commands assume the target containers already exist,
Postgres is running and the target document directory is dedicated to this app.
The following **replaces the database and deletes extra destination files**.

```bash
(
set -eu
test -d "${documents:?Set the document directory}"
test "$(realpath "$documents")" != /
python3 scripts/backup_checksums.py verify "${B:?Set the backup directory}"
podman exec -i natural-reader-postgres pg_restore --list < "$B/natural_reader.dump" >/dev/null
podman stop natural-reader-backend natural-reader-keycloak
podman exec natural-reader-postgres dropdb -U natural_reader --force natural_reader
podman exec natural-reader-postgres createdb -U natural_reader natural_reader
podman exec -i natural-reader-postgres pg_restore --exit-on-error -U natural_reader -d natural_reader --no-owner < "$B/natural_reader.dump"
rsync -a --delete "$B/pdfs/" "$documents/"
podman start natural-reader-keycloak natural-reader-backend
)
```

On failure keep the app stopped while investigating. Restore under the matching
release before upgrading. Afterward check health, sign in and open a private
document as its owner.

### Disposable recovery drill

From the repository root use a Python 3.11+ environment with backend and test
dependencies installed. Have the two images in the local Podman cache first.

```bash
podman pull docker.io/pgvector/pgvector:pg16
podman pull quay.io/keycloak/keycloak:26.8.4
python -m scripts.restore_drill
```

The drill uses loopback ports, new containers and a temporary directory.
It tests migrations, a synthetic Keycloak realm, two password logins,
identity mapping, project membership, private document access, file hashes
and rejection of missing or changed files. It removes its containers and
temporary data on normal exit. It does not exercise a production backup,
the browser OIDC redirect, cron, external credentials or a production upgrade.

## Upgrading to a new release

1. **Read the release notes,** `docs/Release_notes/RELEASE_NOTES_vX.Y.Z.md`,
   section **Upgrading**: the migrations it runs, new settings, anything to do
   by hand. Skipping releases, read each one's.
2. **Back up** ([above](#backup-and-restore)).
3. **Get the code:**

   ```bash
   git fetch --tags
   git checkout vX.Y.Z
   ```

4. **Rebuild both halves:**

   ```bash
   ./startup.sh rebuild        # the backend; new migrations run when it starts
   npm ci && npm run build     # the web app, into dist/ (Node 22.13 or newer)
   ```

   If your web server serves a copy of `dist/` rather than the checkout's own,
   copy it there, for example
   `sudo rsync -a --delete dist/ /var/www/chat.example.com/`. When the notes say
   Keycloak changed, also run `./startup.sh upgrade-keycloak`: `rebuild` only
   makes a new backend. It replaces Keycloak alone, then updates its realm.
5. **Check:** `./startup.sh logs` shows `Applying migration …` for each new
   migration, then `Application startup complete`; the health check says `ok`;
   after a reload, **Settings** ends with the new release number.

## Rolling back

**The simple way back is the backup you took before upgrading,** restored under
the release you came from. Start only the old backend on the restored database,
never the new one: a new backend would migrate it forward again.

```bash
(
set -eu
test -d "${documents:?Set the exact host document directory}"
test "$(realpath "$documents")" != /
python3 scripts/backup_checksums.py verify "${B:?Set the pre-upgrade backup directory}"
podman exec -i natural-reader-postgres pg_restore --list < "$B/natural_reader.dump" >/dev/null
git checkout vOLD                          # the release you came from
podman stop natural-reader-backend
podman rm -f natural-reader-keycloak       # start makes it again, as the old release has it
podman exec natural-reader-postgres dropdb -U natural_reader --force natural_reader
podman exec natural-reader-postgres createdb -U natural_reader natural_reader
podman exec -i natural-reader-postgres pg_restore --exit-on-error -U natural_reader -d natural_reader --no-owner < "$B/natural_reader.dump"
rsync -a --delete "$B/pdfs/" "$documents/"
./startup.sh start                         # Keycloak, then the old backend, rebuilt, on the old database
npm ci && npm run build
)
```

- Removing Keycloak's container loses nothing (its realm is in the database you
  just restored). It matters when the release changed Keycloak's version: a
  newer Keycloak would upgrade the restored realm, and that can't be undone.
- Anything written since the backup is lost.
- Check each migration before considering a downgrade. Migrations 040–044 have no Down block. For 042 and 044 the older unique keys can't be rebuilt without choosing which rows to drop: after 042 a person can file one project in several groups, and after 044 the same file can be current at two folder paths. Migration 045's manual Down fails if any memory card is longer than 1,200 characters, which happens only after raising `USER_MEMORY_SCOPE_MAX_CHARS`. Migration 046's manual Down drops the per-note local marks. Any build from before 046 sends every memory note, Local ones included, to cloud models, with or without the Down: the migration runner doesn't refuse a newer database, so an older image starts against it. Don't run one against this database where people use cloud models; restore the pre-upgrade backup instead. If one ran anyway, after the re-upgrade a card it flagged local that has no Local marks is treated as all Local, and people can release notes with **Allow in cloud chats**. On a card that already had Local marks, notes the old build learned in local chats stay unmarked. Without the Down, a chat the old build served can also keep reusing the memory snapshot it built, Local notes included, in cloud turns until the chat sits idle for `USER_MEMORY_SESSION_TTL_S` (30 minutes by default); `UPDATE chat_sessions SET user_context_snapshot = NULL, user_context_at = NULL;` clears every snapshot at once. Restore the coordinated pre-upgrade backup on a separate system and verify it before switching traffic. A restored queue can still contain approved jobs. Isolate renderers during a recovery drill to prevent duplicate charges.
- **Not checked:** a rollback end to end on a real deployment.

## Rotating the Keycloak secrets

**Do this if your realm was created by v2.11.0 or earlier.** Until then
`deploy/keycloak/realm-export.json` contained working values: the secret of the
sign-in client, the secret of `natural-reader-admin` (a service account that can
create users and reset anyone's password), the password of the seeded
`admin-user` (an app admin), and compose set Keycloak's master admin to
`admin`/`admin`. They are public. Keycloak's token endpoint has to be reachable
for sign-in to work, so anyone who can reach it can use them.

The backend tells you about the two client secrets only: at start it logs an
error naming each one that still holds a published value, and **Admin →
Deployment** shows "set, but to a published default: rotate it". It can't see
the `admin-user` password or the master admin's, so a clean log says nothing
about those two. Check them yourself in steps 2 and 3.

1. **The two client secrets.** In the Keycloak admin console: realm
   `natural-reader` → Clients → `natural-reader` → Credentials → **Regenerate**;
   the same for `natural-reader-admin`. Put the new values in `.env` as
   `OIDC_CLIENT_SECRET` and `KC_ADMIN_CLIENT_SECRET`, then `./startup.sh rebuild`.
   A restart is not enough ([After changing `.env`](#after-changing-env)).
   Sign-in fails between the two steps, so do them together.
2. **`admin-user`.** Once your own account is an admin, delete it (Users →
   `admin-user` → Delete), or give it a new password under Credentials.
3. **The master admin.** Sign in to the admin console as `admin`, then change the
   password (top right → Manage account), or create a new admin in the `master`
   realm and delete `admin`.
4. **Check:** `./startup.sh logs` shows no error naming a published client
   secret, **Admin → People** loads (it uses the second secret), and neither
   `admin-user` nor the master `admin` signs in with its old password.

A fresh install needs none of this: `./startup.sh` generates all four values into
`.env`, and the realm file only holds `${PLACEHOLDERS}` that Keycloak fills from
them when it first creates the realm. They are read once. Changing them in `.env`
later does not change an existing realm; use the steps above.

**Rotate the same way whenever a secret may have leaked** (a copy of `.env` sent
somewhere, a backup left on a shared disk). The app's own `SESSION_SECRET` signs
its session cookies: a new value (`openssl rand -hex 32`, then
`./startup.sh rebuild`) signs everyone out and changes nothing else.

## Monitoring media jobs

Use a read-only database session after migration 040. This query avoids prompts, credentials and user identifiers.

```sql
SELECT state, kind, count(*) AS jobs,
       pg_size_pretty(coalesce(sum(octet_length(data)), 0)::bigint) AS file_bytes,
       min(queued_at) AS earliest_request
FROM chat_media
GROUP BY state, kind
ORDER BY state, kind;
```

File bytes exclude database overhead and backups. Check the actual database size before planning a restore. A completed file remains with its reply. Removing that reply deletes its files. Save anything needed before deleting chats or replacing answers.

A queued request can outlive a backend restart. When a running job loses its heartbeat for more than two minutes, the next worker claim marks it failed. Check the provider's job history before retrying. If a render is still active upstream, cancelling the app job may leave the provider running. See [media configuration](DEPLOYMENT.md#background-media-in-chat).

## Freeing disk space

**Each `rebuild` leaves the previous backend image behind,** untagged
("dangling"): about 3 GB each with Docling in the image. To see and delete them:

```bash
podman system df                     # how much images, containers and volumes take
podman images -f dangling=true       # the leftover backend images
podman image prune                   # deletes dangling images; asks first
```

- **Never `podman volume prune` or `podman system prune --volumes` after
  `./startup.sh stop`.** `stop` removes the containers, so the `pgdata` volume
  counts as unused and is deleted with the rest: that is your database.
- **`podman image prune -a`** deletes every image no container uses. After a
  `stop` that is all of them, including the backend's; they come back, slowly,
  by pulling and rebuilding. Plain `prune` is enough.
- Log files rotate by themselves. Chat models live in Ollama, outside this app
  (`ollama list`, `ollama rm <model>`).
