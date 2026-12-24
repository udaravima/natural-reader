# Upload type switches, one format per file, media settings in the activity log

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. The owner approved the design and asked for
> the build on 2026-12-22; it runs inline in one session, with one review at the end.

**Goal:** Choose which file types of a mixed pick go up; stop refusing bytes first stored as the other kind of file; log
media settings changes.

**Spec:** [the switches design](../specs/2026-12-22-upload-file-type-switches-design.md). Tasks 1 and 2 were approved in
the same message and are specified here.

## Global constraints

- No migration. No commit without the owner's yes. Tests run on the scratch database only.
- Controls at least 40 px tall on a phone; plain words on screen.

## Review focus

- Two people storing the same bytes at the same moment, one as each kind: no deadlock, one row, a document.
- A stored `.bin` renamed to its document extension leaves no second copy that cleanup would miss.
- Every remembered-off type and nothing else in the pick: all switches start on.
- Going back to the switches after a refused plan, or from the list, keeps the pick and re-plans.
- Files of an off type never reach the hash or the plan, and aren't reported as missing from the folder.

## Task 1: the document type wins (`server/routers/docs.py`)

- `_store_and_hold`: when the content exists as `attachment` and this upload is a document, set `file_type` to the
  upload's, `state = 'stored'`, `error_message = NULL` before the shared lock. When it exists as a document and this
  upload is download-only, change nothing. Either way `staged.file_type` becomes the row's type.
- `_after_upload`: when the stored file's extension isn't the row's, place the upload under the right one, point
  `bytes_path` at it and delete the old file.
- `409 type_conflict` is gone. Tests in `server/tests/test_project_upload.py`.

## Task 2: media settings in the activity log (`server/services/chat_media.py`, `server/routers/media.py`)

- `save_settings(conn, new, by)` saves and writes one `Settings · media` line holding only the fields that changed,
  plus one audit line per field. Provider names are never stored: `off` or `configured`. `profiles` is `everyone` or a
  count. Saving with nothing changed writes nothing. Tests in `server/tests/test_chat_media.py`.

## Task 3: the rules (`src/lib/uploadBatch.js`)

- `typeGroups(files) -> [{ id, label, exts, count }]`, documents first; `typeOf(name) -> id`.
- `startingTypes(groups, off) -> groups with on`, all on when nothing would be left.

## Task 4: the phase (`src/lib/bulkUploadStore.js`, `src/hooks/useBulkUpload.js`)

- `idle -> types -> reading -> planned`. State adds `types` and `offTypes` (`[{ label, count }]`).
- Actions: `setType(id, on)`, `setAllTypes(on)`, `continueTypes()`, `changeTypes()`.
- Off types live in localStorage under `neural-pdf-uploadTypesOff`.

## Task 5: the screen (`src/components/projects/BulkUploadPanel.jsx`)

- The step as drawn in the spec, and "230 files left out by type: Python · Change" above the list.

## Task 6: docs, whole suites, a walk in the running app with more than 200 mixed files.
