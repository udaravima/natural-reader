# Document library

The library turns the single-owner document store into a **shared,
organizable library**: documents can be grouped into projects, shared with
other people, tagged and kept in versions, while every read stays
access-controlled. In the app you create a project (Library → **New
project**), add people with a role (**Members → + Add people**), file your
uploads into it, and share a single document with one person (**Share** in
the Library). How people use it: [USER_GUIDE.md](USER_GUIDE.md#projects-and-people).
This document is the developer's view.

Migrations **009**, **010**, **011** and **012**, **017** for project roles,
**018** for document versions, **038** for project history, **039** for optional retention,
**041** and **042** for personal project groups and **044** for [folder paths](#folder-paths-migration-044).

### Document pictures and chat files

A converted document can have numbered pictures in document storage. When an administrator enables saved pictures, `show_figure` resolves a picture from the current chat scope. Access to the file still depends on the document permissions. The model receives the picture's number, its page and the text around it, not the image.

[Generated media](USER_GUIDE.md#images-audio-and-video-in-chat) belongs to the chat reply. It does not create a Library entry, consume a project version or appear in a snapshot. Sharing a project does not share these replies. Include both PostgreSQL and the document store in [backups](MAINTENANCE.md#backup-and-restore).

## The model: content, library entries, placements

A document's bytes are stored once, as **content**, and belong to nobody.
What belongs to someone is a **library entry** ("I have this") or a
**project placement** ("this project has this"):

| Thing | Table | Belongs to | Holds |
|---|---|---|---|
| **Content** | `documents` | nobody | bytes on disk, canonical `file_name`, type, size, page count, chunks + embeddings, extraction/indexing state, `extracted_by` |
| **Library entry** | `library_entries` | one user | "I have this": optional personal `file_name`/`tags`, `added_at`, `added_via` (`upload` \| `shared`), `shared_by` |
| **Project placement** | `project_documents` | a project | "this project has this content", `added_by`, `added_at`. Since migration 018 each row is one **version** of a project document; see "Versions (V1)". Since migration 044 a row from a folder upload also has a `relative_path`; see "Folder paths" |

The content's id (`doc_id`) is the **SHA-256 of the bytes, computed by the
server** on upload — never trusted from the client. Uploading a file whose
hash already exists just adds you an entry; nothing is re-extracted or
re-embedded (see "Uploading," below).

**Read access** reduces to one predicate: a user can read a document iff
they hold a library entry for it, **or** the content is placed in a project
they belong to — and that entry or placement is **verified**: it
traces back to someone who uploaded the bytes to this server (a holding
from before A1, which only ever claimed a hash, doesn't count until its
holder uploads the file; see "Upgrade notes (migration 012)"). It's resolved entirely in SQL (`readable_docs_where` /
`readable_docs_params` in `server/auth/authz.py`) — never filtered in
Python — so a document nobody gave you can never appear in a result, not
even one that happens to match your search or tag filter.

**Garbage collection.** Content — its row, chunks, pages, the bytes file on
disk and the pictures a conversion kept — is deleted the moment nothing references it any more: no library
entry and no project placement. Removing your own entry, revoking a share,
unlinking from a project, and deleting a project or a user all trigger a
check right after the removal; a startup sweep also removes anything a code
path forgot to check, logged at WARNING with a count.

### 404, not 403 — the indistinguishability posture

A user who can't read a document gets **404**, identical to a document that
doesn't exist. A 403 would confirm the doc exists; 404 leaks nothing. This is
enforced structurally: `assert_can_read_doc()` and the list query's
`readable_docs_where()` filter build the `can_read` predicate into the SQL
`WHERE`, so a stranger's document **can never appear in a result set** — not
even one that happens to match the caller's `q`/`tag`/`project_id` filters.
There is no Python-side post-filter that could be bypassed. A1 keeps this
posture where a refusal would reveal something: sharing or filing a document
you hold no verified upload entry for is a 404, even when you can read it. The
other refusals say what they are: a project member below the needed role gets
`403 insufficient_role`, and changing shared content is `409 content_shared`.

## Uploading

You upload a file the same way whether it's brand new or something someone
else already has — pick it, and the server takes it from there.

- The browser sends the file's bytes to the server (`POST /v1/docs`,
  multipart). The server computes the SHA-256 itself; that hash is the
  document's id, never something the client can assert (a `client_doc_id`
  hint is accepted but only ever advisory).
- **Known bytes** (someone, anyone, already uploaded this exact file): you
  get an entry **instantly**. Nothing is re-extracted, re-embedded, or
  re-indexed — you have the file open, and searching and chatting with it
  work at once because it's already indexed.
- **New bytes**: the server stores them and queues their indexing, then
  extracts and indexes the text in turn ("Waiting to index (n ahead)" →
  "Reading" → "Indexing" → "Indexed"). Each server worker indexes one document
  at a time, from a queue in the database, so many uploads at once wait in line
  instead of all running together, and a restart picks up where it was
  ([DEPLOYMENT.md](DEPLOYMENT.md), "Indexing and conversion run from a queue"). Extraction happens **on the server**, from the
  verified bytes, replicating the reader's own page/section rules exactly —
  so the page numbers in chat citations match the reader's pages. Clicking a
  "(page N)" citation in a reply about a document opens that document at
  that page (through `GET /v1/docs/{id}/file` if it isn't open), or says why
  it can't — for example, when you can no longer read it.
- Caps: PDFs up to `PDF_UPLOAD_MAX_MB` (50 MB by default), text/Markdown up
  to `TEXT_UPLOAD_MAX_MB` (10 MB by default). Over the cap, an unsupported
  type, or an empty file is refused with a clear reason rather than a
  generic error.

## Removing

**Remove from my library** only removes *your* entry. Other people who hold
an entry for the same content, and any project that has it placed, keep
their copies untouched — the content itself is deleted only once the very
last entry and the very last placement are both gone.

## Sharing

In the Library, **Share** on a document you uploaded opens a panel with the
people picker: find the person, pick them, and × stops sharing. Who you can
find depends on `USER_DIRECTORY_MODE` (below); a full email address always
works, and an admin finds anyone.

A script can do the same with a personal access token (see
[USER_GUIDE.md](USER_GUIDE.md#access-tokens)), a `doc_id` from `GET /v1/docs`
and a `user_id` from `GET /v1/users/lookup?q=`:

```bash
# Share a document you uploaded with another user (idempotent, 204 either way):
curl -X PUT https://reader.example.com/v1/docs/<doc_id>/shares/<user_id> \
  -H "Authorization: Bearer nrp_your_token_here"

# Revoke a share you created (204 if one was removed, 404 otherwise):
curl -X DELETE https://reader.example.com/v1/docs/<doc_id>/shares/<user_id> \
  -H "Authorization: Bearer nrp_your_token_here"
```

Once shared, the recipient's Library shows the document with a "shared by"
badge naming you, under the name *you* gave it (never the name some other
uploader chose).

**What a recipient can do with it:** everything a reader of the document
can. Library → **Open** on the row (**Download** for a download-only file) fetches the stored bytes
(`GET /v1/docs/{id}/file`), saves them to the recipient's own local library
and opens them in the reader, exactly as if they had picked the file. Index
and chat then work as for their own uploads, because the bytes hash to the
same `doc_id`. The same holds for a document you only see through a project.
A document nobody has uploaded since A1 (no stored bytes) can't be opened
this way; **Open** then says "Upload the file again first" in a notice.

The rules:

- Only someone holding a verified **upload** entry for the document — i.e.
  someone who has proved possession by uploading the bytes to this server —
  can share it. A
  recipient of a share, or someone who only sees the document through a
  project, **cannot re-share** it.
- Revoking a share removes only the entries **you** created; it never
  touches the recipient's own upload entry, or a share someone else granted.
  Removing your own upload entry does not revoke shares you made earlier —
  revoke them first if that's what you want.

## Projects govern their documents

Filing a document into a project needs a verified **upload** entry for it —
the same proof of possession sharing needs. Members who see it only through
the project see it under the name its filer gave it, and can open it from
their Library (**Open**) like any document they can read. Once it's filed, though, ownership
of the document stops mattering: only **the project** can remove it from
itself again, which means a Maintainer or Owner. The person who filed it has
no special standing over a placement they made — if a Maintainer wants it
gone, it's gone, for everyone who reads that project through that placement.

## Versions (V1)

A project lists each document once under its current filename. Uploading a
revision or restoring a previous version makes a new current version
immediately, unless the project asks for contributors' changes to be reviewed. Personal library entries stay independent, so a user may still
hold a copy of an older version. Opening that version allows single-document
chat about it. Project chat searches indexed current versions only.

[Original versioning design](superpowers/specs/2026-10-12-document-versions-design.md)

### The model

Content stays shared and content-addressed; V1 adds a path and its history on
top, per project:

| Thing | Table | Meaning |
|---|---|---|
| **Content** | `documents` | the bytes, keyed by SHA-256. Unchanged. |
| **Project document** | `project_docs` | "a document in a project": one per document per project, with `last_version`, the highest number ever issued |
| **Version** | `project_documents` | one row per version: `version` (1, 2, 3…, never reused, gaps after deletes), the content (`doc_id`), the `file_name` it was filed under, an optional `note` (up to 500 characters), `origin` (`upload` \| `restore` \| `merge`), `origin_version`, `is_current` |

The history belongs to the project, not to the content. Five projects with
the same README have five independent histories over one stored file, and a
new version in one project changes nothing in the others or in anyone's
library. **A document's name is stored on each version, as filed**, and no
longer follows the filer's own copy: renaming or removing your library entry
doesn't rename the project's document.

### Readable vs. listed

Old versions must be readable (a citation in an old chat opens the exact
version it quoted) but must not be Library rows (that would recreate the
duplicates V1 removes). So the access rule has two forms, both in
`server/auth/authz.py`:

- **Readable** (`readable_docs_where`, unchanged): an entry, or a verified
  placement in a project you belong to. Every version is a placement row, so
  history is readable automatically.
- **Listed** (`listed_docs_where`): an entry, or a verified **current**
  version in a project you belong to. The Library listing and every "how many
  documents does this project have" count use it, so `doc_count` counts
  documents, not versions.

Unverified versions (legacy placements, see "Migration 012") behave as
unverified placements always did: invisible, and left out of every listing,
history and count.

### Name match, in order

Filing from a library (`PUT /v1/projects/{id}/docs/{doc_id}`) decides on the
server, so the reader's upload-into-project, the Documents tab and the
Library's "+ project" chip all get the same behaviour. The first rule that
applies wins:

1. A legacy *unverified* current version of this content in the project is
   verified in place.
2. The content is already current in the project: `200`, nothing changes
   (`409 current_elsewhere` if `as_version_of` names a different document).
3. The request says `as_version_of=<document>`: the file becomes a new
   version of that document under the same-bytes table below (an explicit
   choice wins over the two prompts, even when the bytes are an old version of
   a *different* document).
4. The content is an old version of a document in this project:
   `409 older_version`. The app offers *Restore vN as current*.
5. A current document in this project has the same name (letter case and
   surrounding spaces ignored): `409 name_exists`. The app offers *Add as new
   version*.
6. Otherwise a new document, v1.

`keep_both=true` skips rules 4 and 5. The name match is advice, not a
constraint: two people filing the same name at once can both create
documents, and *Mark as newer version of…* merges them afterwards. Only the
project being filed into is considered.

### Same bytes, for every new version

| The new version's content equals… | Result |
|---|---|
| this document's current version | `409 already_current` |
| one of this document's older versions *k* | accepted **as a restore of *k*** (`origin = restore`), and the response says `restored_from: k` |
| another document's current version in this project | `409 current_elsewhere`: merge them instead. A document with a folder path accepts it, because folder files may share content |

Restore follows the same table: restoring bytes that are already the current
version's (including through a later version that is itself a restore) is
`409 already_current`.

### Actions and roles

| Action | Role | Notes |
|---|---|---|
| See history, open an old version | Reader+ | |
| Upload new version | Contributor+ | Bytes, or a file from your own library; becomes current immediately. With **require review** on, a Contributor gets `409 review_required` and submits it for review instead. Adds **no** library entry for the uploader. New content is indexed in the background |
| Restore | Contributor+ | Appends a copy of an old version on top; nothing is re-indexed |
| Delete an old version | Maintainer+ | Never the current version (`409 is_current`); the content is deleted if nothing else uses it |
| Mark as newer version of… (merge) | Maintainer+ | One-way: all of B's versions move into A, numbered after A's, and B's current becomes A's. The row then shows B's name. Every file stays in the history |
| Remove document | Maintainer+ | Deletes the document with its whole history |

On these document routes an admin acts only through a member role, and a
non-member gets `404` on every one of them. The project itself is different: an
admin who isn't a member can open it, rename it, manage its members and delete
it (see [Projects](#projects-serverroutersprojectspy)).

**Known limit.** Uploading a version's bytes verifies only this project's
legacy unverified row for that content. It does not verify the uploader's
other legacy holdings of the same content (their library entry, their
placements in other projects); those wait for an ordinary upload of the file.

## "Why can't I re-convert?"

Docling conversion, deleting the converted Markdown, and re-indexing an
already-indexed document all **change the content itself** — everyone who
reads that document sees the result. So each is refused unless you're the
**sole holder**: exactly one verified entry for the document, and it's
yours, and it isn't placed (verified) in any project. Unverified pre-A1 rows
don't count; see "Migration 012". An admin who can read the document can always do it.

That includes a project **you filed the document into yourself** — a
placement counts as another reader, even one you created. If you see the
refusal, remove the document from the project first (if you can), or ask an
admin. The server distinguishes two reasons:

- **"Other people also use this document"** — someone else holds an entry
  for it (shared with them, or they uploaded it themselves).
- **"This document is in a project"** — no other *person* holds it, but a
  project does.

## Schema

### Migration 009 (`projects`, `project_members`, `doc_grants`, tags)

```
projects(id, owner_user_id→users, name, description, created_at)
project_members(project_id→projects, user_id→users)          PK(project_id, user_id)
doc_grants(doc_id→documents, grantee_user_id→users)           PK(doc_id, grantee_user_id)
project_documents(project_id→projects ON DELETE CASCADE,
                   doc_id→documents ON DELETE CASCADE, added_at) PK(project_id, doc_id)
documents.tags        TEXT[] NOT NULL DEFAULT '{}'
```

Indexes back the four access paths + the two filters: `project_documents_doc_idx`
on `project_documents(doc_id)` (the PK covers project→docs), GIN on
`documents(tags)`, `doc_grants(grantee_user_id)`, `project_members(user_id)`.

### Migration 010 (many-to-many projects)

Replaced `documents.project_id` with `project_documents(project_id, doc_id,
added_at)`, PK `(project_id, doc_id)`. A document can be in any number of
projects.

### Migration 011 (content vs. entries — A1)

`doc_grants` and per-document ownership are gone, replaced by the
content/entries/placements model described above:

- `documents`: `pdf_path` → `bytes_path` (it now holds any type's bytes, not
  just PDFs); adds `extracted_by` (`'client'` \| `'server'`); `state =
  'chunks_uploaded'` becomes `'extracted'`; `user_id` and `tags` are
  dropped — a document's tags now live per-entry, not on the content.
- New `library_entries(user_id, doc_id, file_name, tags, added_at,
  added_via, shared_by)`, PK `(user_id, doc_id)`.
- `project_documents` gains `added_by`, so different holders filing the
  same content is now visible instead of silently collapsing.
- `doc_grants`, `documents.user_id`, `documents.tags` and their indexes are
  dropped after the backfill below. The old admin "reassign document owner"
  path is gone with them — content no longer has an owner to reassign.

### Upgrade notes (migration 011)

- **Back up first** (`pg_dump`) — this migration drops columns and a table.
- **The SPA and backend must deploy together.** The upload protocol changes
  shape (multipart with server-side hashing, replacing the old
  register-then-upload-client-chunks flow); an old SPA talking to a new
  backend gets a clear 404/405 rather than silently losing data, but there's
  no reason to run the two mismatched.
- **Existing owners become upload entries; grants become shared entries.**
  Every document's current owner gets an `upload` library entry carrying its
  existing tags; every `doc_grants` row becomes a `shared` entry attributed
  to that same owner (grants had no separate grantor column — only owners
  could ever grant, so nothing is lost in the backfill).
- **Documents indexed before A1 are re-extracted once**, the first time
  anyone uploads that content's bytes again after the upgrade. That's the
  *only* exception to "known bytes are never re-processed": the old text was
  extracted client-side and may not match the server's page/section rules,
  so it's redone from the newly-verified bytes and swapped in atomically —
  search keeps serving the old chunks until the swap commits. A conversion
  made from bytes that turn out not to hash to the document's id (a stale or
  tampered local copy) is discarded, and the old index is kept rather than
  overwriting good data with bad.

### Migration 012 (verified holdings)

`library_entries` and `project_documents` each gain `verified BOOLEAN NOT
NULL DEFAULT false`. `verified` means the holding traces back to someone
who uploaded the bytes to this server: an upload entry whose user sent
them, or a share or placement made by such a user. Only a verified entry
or placement grants read, and sharing and filing need a verified upload
entry. An unverified one grants nothing: it doesn't count as another holder
either, so it never blocks the uploader's convert or re-index. Uploading a document's bytes verifies your entry and every share and
placement you made for it.

### Upgrade notes (migration 012)

Before A1 the browser sent only a document's hash, so an "owner" never
proved they had the file — someone could register a hash they never had.
Migration 011 still turned every pre-A1 owner into an upload entry, so 012
marks every existing entry and placement as unverified. What that means
after upgrading:

- **Every document registered before A1 disappears from its old holders'
  libraries, search and chat right after the upgrade** (404, like any
  document they were never given). Nothing is deleted: the entries, shares,
  placements and the text already indexed all stay.
- **Old holders get access back by uploading the file**: open it in the
  reader and press Index, which uploads the local copy. The server checks
  the bytes against the document's ID, and if the old text came from the
  browser it re-extracts it from the file. That upload also re-activates
  the shares the holder made and the project placements they added for it.
- **A recipient of an old share, or a member of a project an old document
  was filed into, gets it back when the person who shared or filed it
  uploads the file**, or by uploading their own copy.
- Why so strict: a pre-A1 holding proves only that someone once knew the
  document's ID, and IDs show up in shares, project lists and URLs.
  Trusting those holdings "until the real file arrives" was tried and
  leaked: when the author's upload produced no text, the content still
  looked legacy and a squatter kept reading it.

### Migration 018 (document versions)

Every placement becomes version 1 of its own project document:

- New `project_docs(id, project_id, created_at, created_by, last_version)`,
  `UNIQUE (id, project_id)`.
- `project_documents` gains `project_doc_id`, `version`, `file_name`, `note`
  (up to 500 characters), `origin` (`upload` \| `restore` \| `merge`),
  `origin_version` and `is_current`. Its primary key changes from
  `(project_id, doc_id)` to `(project_doc_id, version)`, with a composite
  foreign key `(project_doc_id, project_id)` so a version's project always
  matches its document's.
- Two partial unique indexes: one current version per document, and
  (`project_id`, `doc_id`) current in at most one document per project. The
  second is the duplicate guard.
- **Backfill.** Each existing row gets its own `project_docs` row
  (`last_version = 1`) and becomes version 1, current, `origin = upload`.
  `file_name` is the name the project showed before: the filer's entry name,
  else the content's canonical name, so nothing visibly renames. `verified`
  is unchanged.

The whole file runs in one transaction. No data is dropped.

### Upgrade notes (migration 018)

- **Take a `pg_dump` first.** The primary key of `project_documents` changes
  and there is no down step, so the dump is the only way back.
- **Existing duplicates are not merged.** The same name doesn't mean the same
  document, and only a person can tell. Spot them in a project's Documents tab
  and merge them with **⋯ → Mark as newer version of…**.
- **API breaks** (also in the CHANGELOG): `PUT /v1/projects/{id}/docs/{doc_id}`
  now answers with a body and can answer `409`; `DELETE
  /v1/projects/{id}/docs/{doc_id}` is gone. Nothing outside the app calls
  them (checked in `extension/`, `scripts/`, `deploy/`), but custom scripts
  would break.

### Migration 028 (the helper model)

Adds `gen_tags`, `gen_description` (≤ 300 characters), `gen_model`, `gen_at`
to `project_documents` and to `library_entries` (never to `documents`: see
"Where they live" below); `project_docs.tags`, `description` (≤ 300
characters); the `doc_describe_jobs` queue; and `helper` to
`inference_usage.kind`. Nothing is backfilled: existing documents get tags when
a Contributor presses **Write tags for N documents**. The Down steps are in the
migration's header.

### Folder paths (migration 044)

A project used to be one flat list named by file name. Migration 044 adds
`project_documents.relative_path`, the path a folder upload gave the file,
such as `course/labs/starter/README.md`. Flat uploads leave it `NULL`.

- **Uniqueness.** A current placement without a path is unique by content
  within the project, as before. A current placement with a path is unique
  by path. So the same bytes can be current at `labs/starter/README.md` and
  `labs/solution/README.md`, each with its own history. Project chat searches
  identical bytes once.
- **Matching.** A folder upload matches by path only: an existing path gets a
  new version, an unknown path is `new`. A flat upload's name match
  ignores placements that have a path, so it never versions a folder file by
  its file name. Paths are case-sensitive.
- **Validation** (`server/services/project_paths.py`). At most 1,024 bytes
  and 64 parts, each part at most 255 characters with no leading dot and no
  leading or trailing spaces. No `node_modules` part, no `\` or `:`, no
  control characters. The last part must equal the file name. Otherwise
  `422 bad_path`. A path is a display name only, never a host filename or
  storage key.
- **Moving.** Renaming a current document to a full project path moves it
  with its history (`PATCH /v1/projects/{id}/history/{document_id}/name`,
  Maintainer+). The extension must stay the same (`422 extension`). A path
  already in use is `409 path_taken`. The body's `version` must be the
  current version, and an optional `previous_name`, when sent, must be the
  current name. Otherwise the move is `409 stale_version`.
- **Download-only files.** Project uploads also accept supported UTF-8 source
  and configuration files, filed as text. PNG, JPEG, WebP, `.raw` and `.bin`
  files are stored as `attachment`: downloadable, never extracted, indexed,
  described by the helper or searched by chat.
- **Which names are accepted.** In a project: `.pdf`, `.md`, `.markdown`, `.txt`;
  as text also `.py .c .h .cpp .hpp .sh .json .yaml .yml .template .js .jsx .ts
  .tsx .css .sql .rs .go .java .toml`, `Makefile` and `pre-commit`; download-only
  `.bin .raw .jpg .jpeg .png .webp`. Any other name is treated as a PDF and must
  be one. Your own library takes only PDF, Markdown and `.txt`. A PDF may be
  `PDF_UPLOAD_MAX_MB` (50 MB) and everything else `TEXT_UPLOAD_MAX_MB` (10 MB).
- **The same bytes under two kinds of name.** The server keeps one copy of
  identical bytes, with one type, and **the document type wins**, whoever stored
  the bytes first. Say one project holds `data.bin` and someone uploads the same
  bytes as `notes.md` to another: the content becomes Markdown and is indexed.
  `data.bin` keeps its name, place and history, but now it opens in the reader
  and its project's chat can search it. The other way round, a download-only
  upload of a known document takes the document as it is.

Downgrading past 044 needs the pre-upgrade backup. See
[MAINTENANCE.md](MAINTENANCE.md#backup-and-restore).

## API surface

### Documents (`server/routers/docs.py`)

| Route | Guard | Notes |
|-------|-------|-------|
| `POST /v1/docs` | any signed-in user (`reader`) | Multipart: `file` + optional `file_name`, `tags`, `client_doc_id` (hint only — the server's own SHA-256 always wins, with a logged WARNING on mismatch). Answers `{doc_id, dedup, state, queued}`: `202` when an indexing job was queued, else `200`. `dedup` is true when the server already had the bytes; a new file starts as `stored`. `413`/`415`/`422` for oversized, unsupported, or empty files, `503 busy` (try again). |
| `GET /v1/docs?q=&project_id=&tag=` | any signed-in user | Lists documents you hold an entry for, plus documents whose **current** version is in a project you can see (old versions are readable but never listed). Returns `{doc_id, file_name, state, tags, projects: [{id, name, document_id, version, versions_count}], newer_in: [{project: {id, name}, document_id, version, current_version, current_doc_id, current_name, is_current}], in_library, added_via, shared_by: {id, name} \| null}`. The `projects` chips name only projects where this content is current; `newer_in` names visible project documents where it is an older version. `?project_id=` keeps content that is current in that project. `file_name`/`tags` come from **your** entry when you have one; a row you see only through a project shows the file name of a visible version (the current one first) and no tags. |
| `GET /v1/docs/{id}` | reader (`can_read`) | The document's status (type, size, pages, state, conversion, chunk counts), your name and tags for it, `projects`, and `versions_in: [{project: {id, name}, document_id, version, current_version, current_doc_id, current_name, is_current}]`: every project you belong to whose history holds this content (`version` is its highest number there). The reader's old-version banner is built from it. Only your own projects are ever named. |
| `POST /v1/docs/{id}/search` · `GET /v1/docs/{id}/markdown` | reader (`can_read`) | Unchanged read gate, resolved by the entries-or-placement predicate above. |
| `GET /v1/docs/{id}/figures/{n}.png` | reader (`can_read`) | A picture a conversion kept. Never cached; `404` to anyone who can't read the document, and for a picture that isn't there. |
| `GET /v1/docs/{id}/file` | reader (`can_read`) | The stored bytes, `inline`, with the stored type (`application/pdf`, `text/plain`, `text/markdown`; a download-only file is sent as an `application/octet-stream` download) and **your** name for the document (your entry's, else the name of a visible project version). `404` to anyone who can't read it, including an unverified pre-A1 holder; `409 bytes_missing` when the server has no bytes for it. What the Library's **Open** button uses. |
| `PATCH /v1/docs/{id}` | your own entry, on a doc you can read | Sets **your** `file_name`/`tags` only — there's no more `owner_user_id` to reassign. |
| `DELETE /v1/docs/{id}` | your own entry | Removes your entry (204), then garbage-collects the content if nothing else holds it. Never touches other people's entries or any project. |
| `GET /v1/docs/{id}/shares` · `PUT` / `DELETE /v1/docs/{id}/shares/{user_id}` | a verified upload-entry holder (PUT) · the sharer (DELETE) | The people you shared it with; share; stop sharing. Replaces the old `/grants/{user_id}`. See "Sharing," above. |
| `POST /v1/docs/{id}/index` | an entry holder, a Contributor+ of a project holding it, or an admin, who can read it (resume) · sole holder or admin (re-index) | Resumes a document that isn't `indexed` yet from wherever it stopped; re-runs extraction and embedding on one that already is `indexed`. `409 bytes_missing` when there are no stored bytes to rebuild from — upload the file (the app's Index button does). `409 attachment` for a download-only file. |
| `POST /v1/docs/{id}/convert` · `DELETE /v1/docs/{id}/markdown` | sole holder or admin who can read it | `409 content_shared` otherwise (see "Why can't I re-convert?"). `403 convert_not_allowed` without permission to convert; `409 busy_document` while a job is working on it. |
| ~~`POST /v1/docs/{id}/chunks`~~ · ~~`POST`/`DELETE /v1/docs/{id}/pdf`~~ | — | **Removed.** Bytes arrive at registration; chunks are always server-derived, never client-supplied. |

### Projects (`server/routers/projects.py`)

| Route | Guard | Notes |
|-------|-------|-------|
| `POST /v1/projects` | any signed-in user (`reader`), within `PROJECT_LIMIT_PER_USER` (else `429 project_limit`); only admins when `PROJECT_CREATION=admins` (`403 project_creation_restricted`) | Creates a project; you become its Owner (an admin may name another Owner with `owner_user_id`). In the app: Library → **New project**. |
| `GET /v1/projects` | any signed-in user | Lists projects you **are a member of**, admins included (every project is under `GET /v1/admin/projects`). Each row carries `my_role`, `member_count`, `doc_count` and `can`, what you may do, so the UI never re-derives the rules. |
| `GET /v1/projects/{id}` | Reader+, or an admin | Non-members get 404, here and on every row below. **Admins pass without being members**, on this row and the member, edit and delete rows. |
| `PATCH /v1/projects/{id}` | Maintainer+, or an admin | Rename, or change the description. |
| `DELETE /v1/projects/{id}` | Owner, or an admin | Removes the project and its doc links (garbage-collecting any content that was only reachable through it); the documents themselves survive if anyone else holds them. |
| `GET /v1/projects/{id}/members` · `GET /v1/projects/{id}/events` | Reader+ | The member list; the Activity feed. |
| `PUT /v1/projects/{id}/members/{user_id}` | Maintainer+ | Body `{"role": …}` is required. Adds a person or changes their role. A Maintainer manages roles up to Maintainer; Owner rows need an Owner, or an admin. |
| `DELETE /v1/projects/{id}/members/{user_id}` | Maintainer+, or yourself | Removes a member, or leaves. The last Owner can't be removed. |
| `PUT /v1/projects/{id}/docs/{doc_id}` | Contributor+ holding a verified upload entry (admins only through a member role) | File a document from your library. `201 {document_id, version}` when something was filed, `200` (same body) when that content was already current. Query `as_version_of=<document id>` files it as a new version of that document; `keep_both=true` files it as a separate document anyway. `409 name_exists` / `409 older_version` ask the caller to choose (see "Name match, in order"). Invisible project → 404; a document you don't hold an upload entry for → 404. |
| ~~`DELETE /v1/projects/{id}/docs/{doc_id}`~~ | — | **Removed.** Use `DELETE /v1/projects/{id}/documents/{document_id}` below. |

### Project documents (`server/routers/project_documents.py`)

**Folders on the Documents tab.** Files with a path show as folders. **New
folder** makes one to upload into, **List all files** shows every file in one list and
**Browse folders** goes back. When an uploaded file's bytes are already in the
project at another path, its row asks: **Keep both paths**, **Move existing document
and history**, or **Skip**.

Addressed by the **project document's id** (`document_id`), not by a content
hash, because one hash can appear in several of a project's histories. A
non-member gets `404` before anything else is looked at; a member below the
route's role gets `403 insufficient_role`.

| Route | Role | Notes |
|-------|------|-------|
| `GET /v1/projects/{id}/documents` | Reader+ | Current, verified versions only: `[{id, name, version, versions_count, doc_id, state, error_message, updated_at, updated_by, tags, description, generated, edited, describing, queued, queue_ahead?}]`, sorted by name. |
| `GET /v1/projects/{id}/documents/{document_id}/versions` | Reader+ | Verified versions, newest first: `[{version, doc_id, file_name, note, origin, origin_version, added_by, added_at, is_current, state}]`. |
| `POST /v1/projects/{id}/documents/{document_id}/versions` | Contributor+ | Multipart `file` + optional `file_name`, `note` → `201 {version, doc_id, state, restored_from}`. `restored_from` is `null` unless the bytes matched an older version, which makes it a restore. `413`/`415`/`422` as for `POST /v1/docs`; a note over 500 characters is `422 note_too_long`. |
| `POST /v1/projects/{id}/documents/{document_id}/versions/from-library` | Contributor+ | JSON `{doc_id, note}`, for a file you hold a verified upload entry for → `201`, same shape. |
| `POST /v1/projects/{id}/documents/{document_id}/versions/{n}/restore` | Contributor+ | Appends a copy of version *n* as the new current version → `201`, same shape. |
| `DELETE /v1/projects/{id}/documents/{document_id}/versions/{n}` | Maintainer+ | `204`. The current version is `409 is_current`. |
| `POST /v1/projects/{id}/documents/{document_id}/merge` | Maintainer+ | JSON `{"from": <document id>}`: that document is absorbed into `{document_id}`, which stays. One-way. → `200` with the surviving row. Merging a document into itself is `409 merge_self`. |
| `DELETE /v1/projects/{id}/documents/{document_id}` | Maintainer+ | `204`. Removes the document and its whole history. |
| `POST /v1/projects/{id}/documents/find-text` | Reader+ | JSON `{query}` (1–200 characters) → the ids of current, indexed documents whose passages contain the words. Full-text match only: no embedding model is called. The Documents tab uses it for **Include indexed text**. |

For a folder file, `name` here is its full project path
(`COALESCE(relative_path, file_name)`), and the list sorts by it. In
`GET /v1/docs`, each project chip of such a file also carries `path`.
Download-only files list with state `attachment`.

A version conflict is a `409` that names the document involved as
`{document: {id, name, version}}`: `already_current`, `current_elsewhere`,
`older_version`, `name_exists`, `is_current`, `merge_self`. Other `409` codes name
no document: `review_required`, `version_limit`, `storage_limit`,
`path_taken`, `path_changed`, `stale_version`. Changes are recorded in the
project's Activity feed.

The list includes `queue_ahead` only for queued rows. `describing` covers
pending and running helper jobs. `generated` records whether the helper has
written metadata for this version in this project. `edited` indicates a
project override.

### History and personal groups (`server/routers/project_history.py`, `project_groups.py`)

The history routes start with `/v1/projects/{id}/history`. An admin needs a member
role for all of them.

| Route | Role | Notes |
|-------|------|-------|
| `GET` on the prefix itself | Reader+ | Limits, snapshots, and pending reviews (yours; everyone's for a Maintainer+). |
| `PUT /policy` | Owner | Version and storage limits, whether contributors' changes need review, automatic removal of old versions. |
| `POST /snapshots` · `GET`/`DELETE /snapshots/{id}` · `POST /snapshots/{id}/restore` | Maintainer+ (reading one: Reader+) | Record, read, delete and restore a snapshot. |
| `PATCH /{document_id}/name` | Maintainer+ | Rename, or move to another folder path. |
| `GET /{document_id}/compare` | Reader+ | Two versions' extracted text. |
| `POST /{document_id}/reviews` | Contributor+ | Submit a library file for review. |
| `GET /reviews/{id}/changes` · `POST /reviews/{id}` | Maintainer+ (withdrawing your own: the submitter) | See a review's changes; approve or decline it. Nobody approves their own. |

Personal groups are each person's own way to sort projects: `GET`/`POST
/v1/projects/groups`, `PUT`/`DELETE /v1/projects/groups/{id}`, `POST
/v1/projects/groups/{id}/move/{direction}` and `PUT /v1/projects/{id}/group`. They
give nobody access to anything.

### Uploading many files into a project (`server/routers/project_uploads.py`)

The Documents tab's **Upload files** / **Upload folder** / drop, and scripts,
use two routes. Both need a Contributor role in the project (admins only
through a member role) and accept a session or a personal access token with
the `documents` scope. Both decide through one function
(`server/services/bulk_upload.decide`), so the plan never promises what the
upload won't do. Names are matched **only inside this project**. The server does
keep one copy of identical bytes, so someone who already has a file can tell from
an upload's answer (`state`) that the server had it too. It never says who has it
or where.

**What the browser does first** (`src/lib/bulkUploadStore.js`), before a file is
sent: it leaves out hidden files, `node_modules` and unsupported types; asks which
file types to upload when the pick has more than one; hashes the files of those
types; and sends their names, sizes, hashes and first 5 bytes to the plan route.
Files the plan calls unchanged are never sent. The server checks everything again.

| Route | Notes |
|-------|-------|
| `POST /v1/projects/{id}/uploads/plan` | JSON `{"files": [{name, size, sha256?, head?}]}` → `200 {"files": [{name, action, document, version, candidates, code, message}]}` in the order given. Stores nothing. `head` is the file's first 5 bytes in base64: a name outside the [accepted text and download-only ones](#folder-paths-migration-044) is a PDF and is accepted only if it starts with `%PDF-`. Without `sha256`, only names are matched. More than `BULK_UPLOAD_MAX_FILES` files → `413 too_many_files`; less free disk than what would be sent plus `UPLOAD_MIN_FREE_MB` → `507 not_enough_space`; both refuse the whole plan. |
| `POST /v1/projects/{id}/uploads` | Multipart `file`, `on_match` (`version` \| `separate` \| `skip`, default `version`), `on_older` (`leave` \| `restore`, default `leave`), optional `document_id`, optional `note`, optional `describe` (default `true`: once indexed, the helper model writes its tags and description; see below) → `201` when something was filed, `200` when nothing was: `{result, document: {id, name, version}, doc_id, state, queued, candidates}`. Refusals as for `POST /v1/docs` (`413 too_large`, `415 unsupported_type`, `422 empty_file`), plus `507 not_enough_space` when the storage folder is down to its reserve. |

What the plan's `action` means, and what the upload does with it:

| `action` | Meaning | Upload `result` with the defaults | Other choices |
|---|---|---|---|
| `new` | No document here has this name or content | `created` | |
| `version` | Exactly one document here has this name (`document`; `version` is the number it would become) | `version` | `on_match=separate` → `created`; `skip` → `skipped` |
| `ambiguous` | Several documents here have this name (`candidates`: id, current version, who added it, when) | `ambiguous`, nothing filed | `document_id` → `version` of that one; `separate` → `created`; `skip` → `skipped` |
| `unchanged` | This content is a document's current version here | `unchanged`, nothing stored | |
| `older_version` | This content is an older version here (`version`) | `left_older`, nothing stored | `on_older=restore` → `restored`: a new version on top, under the old version's name |
| `refused` | Can't be sent (`code`: `empty_file`, `too_large`, `unsupported_type`; `message` says why) | the same refusal | |

- **The upload decides again** from the project as it is when the file
  arrives; its `result` is what happened, whatever the plan said. Uploads into
  one project decide one at a time (a transaction-level advisory lock), so two
  identical files sent together give one new version and one `unchanged`, and
  two files with one new name give a document and its version 2.
- **`document_id`** says which document the file is a version of; it overrides
  the name match (and makes `on_match` moot). A document of another project is
  `404 not_found`.
- **No library entry** is added: the file is held by the project, as with
  **Upload new version**. The uploader is recorded on the indexing job and hears
  how it ended. Each filing writes the project's Activity entry.
- **Folder paths.** Each plan file and each upload may carry `relative_path`
  (the folder name included, last part equal to `name`). With a path, the
  match is by [path](#folder-paths-migration-044), not by name. An upload
  whose `document_id` no longer sits at that path is `409 path_changed`, and
  `on_match=separate` on a path in use is `409 path_taken`. Re-plan the
  folder after either.
- **A repeated name inside one batch** is the caller's to handle: each request
  is judged against the project only. The screen skips the later files by
  default; a script asks for the plan first, or passes `document_id`.

**From a script**, the whole feature is one loop, and running it again is
safe (a second run answers `unchanged` for every file):

```bash
shopt -s nullglob              # a pattern that matches nothing is dropped, not sent as a file name
for f in ./handbook/*.pdf ./handbook/*.md; do
  curl -sS --fail-with-body -H "Authorization: Bearer $NR_TOKEN" -F "file=@$f" \
    "https://reader.example.com/v1/projects/$PROJECT_ID/uploads" || echo "refused: $f" >&2
done
```

`--fail-with-body` makes a refusal a non-zero exit with the server's reason
printed; without it a cron job never notices. The loop is right for a folder
whose file names are all different. Where two files share a name, say which
document each belongs to with `-F document_id=…` (the plan's `candidates` list
them), exactly as the screen asks the person.

Every refusal in the tables above carries `{"detail": {"error": <code>, "message": …}}`
in the response body (and, for `content_shared`, a `reason` of
`other_holders` or `in_project`).

### Tags and descriptions (the helper model)

Spec: `docs/superpowers/specs/2026-11-15-helper-model-design.md`. With a helper
model set (**Admin → Models → Helper model**, else `HELPER_MODEL`; unset = off),
each indexed document gets up to 5 tags and a one-line description.

- **Where they live.** On each holding, never on the content: a project's
  version of a document (`project_documents.gen_*`) or a person's library entry
  (`library_entries.gen_*`). The model is shown the holding's tags in use, typed
  ones included, and may copy some into its answer; stored on the content, that
  answer would show in every other project and library holding the same file.
  So a file in two projects is described twice, once for each, and neither sees
  the other's. A project's own words for one of its documents live on
  `project_docs.tags` / `description` (Contributors and above): they replace the
  helper's in that project only, and stay across versions. NULL means "show the
  helper's words for the current version"; an empty tag list is a choice ("no
  tags"). People's personal library tags (`library_entries.tags`) are unchanged.
- **When.** When a file is filed into a project (upload, bulk upload unless it
  sent `describe=false`, filing from the Library, a new version) or uploaded to
  the Library, and the helper is on, the new holding waits in
  `doc_describe_jobs` (`doc_describe.queue_version` / `queue_entry`). Restoring
  an older version brings back what was written for that content in the same
  document, with no call. A third lane per worker
  (`doc_pipeline.run_describe_forever`) claims a job only once its content is
  indexed, only while `doc_index_jobs` is empty, and only one at a time across
  all workers. A project job whose version is no longer current is dropped; a
  merge moves a waiting job with its version. A failed try goes back to the
  queue once; a skip (helper off, the requester over their daily budget, the
  holding gone) drops the job. A failure never touches the document's own state.
- **What the model reads** (`services/doc_describe.py`): the file name as the
  holding shows it (never the content's own name, which is its first uploader's),
  the headings (at most a quarter of the allowance), the tags already in use in
  the project (for a library entry, the person's own library tags), and a
  sample of the indexed passages: the opening, then whole passages at even steps through the rest.
  At most `HELPER_INPUT_CHARS` (default 6000) characters of document text in
  all, whatever the document's size. The reply is data: the app keeps at most 5
  tags (lower case, 1–32 characters, no control characters) and one line of at
  most 300 characters.
- **Cost.** One call per document (`services/helper.py`): no thinking, a low
  temperature, a capped reply; usage is charged to the uploader or the person
  who pressed Generate, as kind `helper` (a **Helper** column on the Usage page).

| Route | Notes |
|-------|-------|
| `GET /v1/projects/{id}/documents` | Rows gain `tags`, `description` (the project's own, else the helper's for the current version here), `generated` (the helper has written for this version here), `edited` (the project's own words replace some of it), `describing` (a job for the current version waits or runs, its content indexed). |
| `PATCH /v1/projects/{id}/documents/{document_id}` | JSON `{tags?, description?}`; a field left out stays, `null` goes back to the helper's. Contributor. Tags are cleaned like the helper's; more than 10 → `422 too_many_tags`; a description over 300 characters → `422 description_too_long` (never cut). Returns the row. |
| `POST /v1/projects/{id}/documents/{document_id}/describe` | Generate: clears the project's own words and queues the helper for the current version → `202` with the row. Contributor. `409 not_indexed`, `409 helper_off`, `429 budget_exhausted`. |
| `POST /v1/projects/{id}/documents/describe-missing` | Queues every current, indexed document here never described → `202 {"queued": n}`. Contributor. `409 helper_off`, `429 budget_exhausted`. |
| `GET /v1/docs` | Rows gain `description` (written for your entry, else what a project you're a member of shows for the file, the first by name), `generated` (written for your entry), `suggested_tags` (the tags written for your entry that aren't among your own, in the helper's order) and `describing`. `q` matches the description shown and the suggested tags too; `tag` matches the suggested tags. |
| `POST /v1/docs/{doc_id}/describe` | Library Generate, for your entry when nothing was written for it → `202 {"doc_id", "describing": true}`. `404` unless you hold it; `409 already_described`, `409 not_indexed`, `409 helper_off`, `429 budget_exhausted`. |
| `POST /v1/docs` (upload) | Also queues the helper for your entry (it waits for indexing) when the helper is on. |
| `GET /v1/settings/helper` | `{"on": bool}` for any signed-in person; the model's name is not given. |

## Frontend

**Reader home** (since v2.17.1) offers **From Library** even
without local history. `WelcomeScreen` mounts `LibraryPicker` on demand.
It lists memberships from `GET /v1/projects`, then loads current files from
`GET /v1/projects/{id}/documents`. The personal folder shows only
`in_library` entries from `GET /v1/docs`. Both steps filter locally above eight rows. Selecting a row passes its document ID and filename to
the same `openServerDoc` path as Library; a project Markdown file with a folder
path opens its project's workspace, so its relative links work. Download-only
files aren't listed. **Recently opened** uses the
account’s browser storage instead.

**Library** (`src/components/library/LibraryPage.jsx`) opens on **Projects**.
**Documents** sends `q` and `project_id` to `GET /v1/docs`. It shows
**shared by …** for shared entries and **via project** for project-only
access. Entries in the user’s library support personal tags and **Remove
from my library**. Removing an entry preserves other holders’ access.

**Open** sends the selected document to Reader. On a document you uploaded,
the project selector offers projects where you have permission to file it.
The **×** on a project chip appears only if you can remove documents from
that project. A chip reads `Project X · v3`: the name opens the project's page, and **×** removes
the project's document with its whole history (with more than one version it
asks *Remove … and its N versions from …?* first). A row whose content a
project has moved past shows a muted line, *Project X has a newer version
(v3)*, with **Open current**; your own copy stays yours. Version actions live
on each project’s **Documents** tab.

`ProjectDocsTab` combines a local text filter over name, description and
tags with an optional exact tag selection. Filing, choosing a version from
the library and choosing a merge target use searchable lists (a search box
appears above 12 items). The document filter does not search those lists. The merge picker includes version and
uploader information to distinguish identical names.

While indexing or helper work is active, the tab refreshes after each
completed poll, initially every three seconds and every 15 seconds after
200 polls. Upload choices refresh when the tab loads or a change completes.
Indexing polls only reload project documents. **Retry index** is available to them for an unqueued current
document that is not indexed.

The **upload/register surface** (`src/components/PdfViewer.jsx` toolbar)
sends the file's bytes directly in the registration request — there's no
separate client chunk-upload step any more, since the server derives chunks
itself from the verified bytes. A 200 response (known bytes) shows "Already
indexed — added to your library" immediately; a 202 response drives the
same progress polling as before, just against the new state names (below).
Re-indexing a document the server holds no bytes for (most documents
indexed before A1) uploads your local copy instead of stopping at "Upload
the file again first." Deleting converted Markdown follows the server's
re-extraction from the file until the document is indexed again.

## States

| State | Meaning |
|---|---|
| `stored` | bytes verified and stored, extraction not started |
| `extracting` | the server is extracting text |
| `extracted` | chunks exist, embeddings not yet |
| `indexing` | embedding in progress |
| `indexed` | searchable |
| `failed` | extraction or embedding failed (error recorded) |
| `attachment` | a download-only project file (image, `.raw`, `.bin`); never extracted or indexed; `POST /v1/docs/{doc_id}/index` (**Retry index**) refuses it with `409 attachment` |

A document whose file has no extractable text (a scanned PDF with no text
layer) ends `failed` with "No text found — try Convert (OCR).", not
`indexed` with nothing to search.

`registered` is legacy only: a pre-A1 row with neither bytes nor chunks,
left as-is until its first verified upload. On startup, any document caught
mid-job by a crash is rewound one step (`extracting` → `stored`, `indexing`
→ `extracted`) so it resumes cleanly instead of getting stuck; a follow-up
sweep then removes any orphaned content (see "Garbage collection," above).

## Configuration

`DOC_STORAGE_DIR` (falling back to the pre-A1 `PDF_STORAGE_DIR`, then
`./data/pdfs`) is where uploaded bytes live on disk, one file per document
id, with a conversion's pictures under `figures/<doc_id>/`. `PDF_UPLOAD_MAX_MB` (50) and `TEXT_UPLOAD_MAX_MB` (10) cap upload size
by type. A bulk upload's plan names at most `BULK_UPLOAD_MAX_FILES` (200)
files, and every upload keeps `UPLOAD_MIN_FREE_MB` (1024) free in the storage
folder. A document past the limits on reading one (pages, characters, memory,
time: `EXTRACT_*`) is marked failed with the reason. All are documented with their defaults in `.env.example`.

## Audit log

Every change to who holds what — an entry added or removed, a share created
or revoked, a placement added or removed, content garbage-collected — is
logged through `server.audit`, one line per event, **IDs only** (never
emails, names, file names or search text). It goes to the normal server log
and to its own rotating file, `LOG_AUDIT_FILE` (default
`<LOG_DIR>/audit.log`).

This log is separate from the admin console's **Activity log** (migration 043,
table `admin_activity`), which keeps admins' account, project-access and
settings changes in the database. See
[USER_GUIDE.md](USER_GUIDE.md#activity-log).

## Capability coordination with the auth track

The read routes here are guarded by **both** `require_capability("reader")`
and `can_read` on the specific document — a user needs the `reader`
capability from their Keycloak realm roles *and* an entry or placement for
that particular document.

## People search

`GET /v1/users/lookup?q=` (`server/services/people.py`) is what the people
picker calls. `USER_DIRECTORY_MODE` decides who a person can find: `exact`
(a full email address only, the default), `domain` (type-ahead within your
email domain, when it's listed in `USER_DIRECTORY_DOMAINS`) or `open`
(type-ahead over everyone). A full email works in every mode, and an admin
always gets type-ahead over everyone.

## Current capabilities and limits

- [Project chat](CHAT_WITH_PDF.md#66-asking-a-whole-project-c21) searches the
  indexed current versions in one project, or in several projects and
  personal groups chosen together, optionally narrowed to chosen folders or
  files. Library search filters metadata.
  The Librarian profile does not extend chat to every accessible project.
- History supports opening, restoring and deleting old versions. Merging
  preserves the versions and has no undo action. **Keep both** during filing
  creates a separate document and does not reconstruct a previous history.
- Choose **All library documents** explicitly in Chat to search indexed files visible in Library. Visibility is checked on each turn.
- Under `/v1/projects/{id}/history`, members can view snapshots and compare two verified versions. Comparison is limited to extracted text with at most 1,000 chunks, 4,096 characters per chunk, 200,000 characters and 2,000 lines per file.
- Maintainers and owners can rename the current version and create or remove snapshots. Each snapshot retains names and version numbers even after removal. It grants no file access and provides no backup.
- Contributors can propose a verified personal upload for an existing document. A different maintainer or owner may approve it while the base version is current and the submitter still has contributor access. Removing the source library entry or membership withdraws the proposal.
- Owners can require review for contributor updates and set optional limits on retained versions and bytes. Distinct content counts once per project across history. By default, limits reject writes without deleting files. Upload size limits are separate.

### Snapshot recovery and retention (v2.19.0)

A maintainer or owner can use **Restore snapshot** to restore the recorded names and content together. A changed file gets a new version. A name-only change updates the current name. Newer files outside the snapshot stay in place. If a required file was removed or merged, its content is missing, or a limit blocks recovery, the entire restore rolls back. Snapshots contain no file bytes and cannot recover a deleted project.

Migration 039 adds an optional owner setting for automatic version removal. It defaults to off for every project. With a limit of at least two versions, an append at the limit can expire one old verified version. The current version and content referenced by any snapshot in that project are protected from automatic removal. If no version qualifies, the write stops. Merges and lowering a limit never trigger removal. Storage limits are checked before removal. The normal startup sweep reclaims orphaned bytes after commit.
