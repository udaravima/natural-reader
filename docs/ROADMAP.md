# Natural Reader roadmap

[Track progress in issue #13](https://github.com/udaravima/natural-reader/issues/13) · [Release notes](Release_notes/) · [Testing](TESTING.md)

Start from [v2.29.0](Release_notes/RELEASE_NOTES_v2.29.0.md), which includes migrations through 047. Assign release numbers when scope is ready. Fix regressions and data loss risks first.

## Resume after a break

1. Read the latest checkpoint in issue #13 and the [handover](../HANDOVER.md). Pick the first open item unless a checkpoint identifies a blocker.
2. Run `git fetch origin`, `git worktree list` and `git status -sb`. Resume the recorded branch in its worktree or branch from current `origin/development` in a separate worktree. Check for existing implementations and open PRs before coding.
3. Run focused tests first. Run memory-heavy builds and model checks one at a time. Use disposable services and synthetic accounts. Leave upgrades to the operator.
4. Before stopping, ask the owner whether to commit, push and post a checkpoint. Each needs its own yes ([operating rules](../HANDOVER.md#current-operating-rules)). A checkpoint goes in #13 and uses the template below. Link the PR and verification results before checking an item. Update this file when scope changes.

```text
Task ID and branch
Commit or PR
Last passing check and remaining failures
Blocker or decision needed
Next action
```

## Done

P0.1 to P1.3 are finished: branch protection, the dependency baseline, the [restore drill](MAINTENANCE.md#backup-and-restore), release packaging, `./startup.sh doctor`, the timed first run, and [browser checks in CI](TESTING.md#chromium-journeys-and-accessibility). Details and pull requests are in [issue #13](https://github.com/udaravima/natural-reader/issues/13).

## P2 · Make sources easy to follow

### P2.1 Document intelligence

- [x] Establish document and project QA baselines. Add course fixtures and trace
  which passages reach the router ([#28](https://github.com/udaravima/natural-reader/pull/28) through [#31](https://github.com/udaravima/natural-reader/pull/31)).
- [x] Test partial answers, conflicting sources and unsupported guesses
  ([#32](https://github.com/udaravima/natural-reader/pull/32), [#33](https://github.com/udaravima/natural-reader/pull/33)). These controlled cases do not
  establish general answer accuracy.
- [x] Verify overlapping group selection, folder filters, duplicate paths,
  follow-up citations and membership removal ([#34](https://github.com/udaravima/natural-reader/pull/34)).
- [x] Verify source labels and exact passage navigation with sample PDF and
  Markdown files, including ambiguous and missing quotes in the
  [Chromium tests](../browser/reader.pw.mjs).
- [x] Prototype a [spoken project briefing](USER_GUIDE.md#asking-a-whole-project)
  with linked evidence and pause/resume. Chromium exercises playback using
  synthetic audio and a scripted reply.
- [x] Verify retained-version comparisons, missing text, removed versions
  and nonmember access in the [route tests](../server/tests/test_project_documents_routes.py).
- [x] Review [context size, latency and memory](TESTING.md#chat-resource-review) on synthetic workloads.

### P2.2 Mobile

- [x] Verify system Play and Pause on a hidden Android tab and document
  [playback limits](TESTING.md#mobile-narration-checks).
- [x] Add a one-time sleep timer in Reading preferences.
- [x] Check visible lock-screen controls, real calls, browser suspension and a tall display.
  Android testing covered sentence and page transitions, lock-screen controls
  and an incoming call. Desktop Chromium covered hidden tab resume. See
  [mobile checks and limitations](TESTING.md#mobile-narration-checks).
- [x] Verify local resume and isolate progress between browser profiles.
- [x] Sync Library reading positions by account and document ID. Check
  access on reads and writes, keep local files private, and verify two
  browser profiles, citation jumps and conflicting updates.
- [x] Prototype opt-in offline listening for selected pages in the open tab
  with a 24 MiB limit, confirmed deletion and sign-out tests.

## P3 · Community and sustainability

- [x] **P3.1 Showcase.** The [static walkthrough](demo/README.md#preview-without-a-server-account)
  uses fictional documents, text captions, measured hardware guidance and links to
  setup, Discussions and Sponsors. CI builds a [standalone preview](demo/README.md#standalone-hosting-preview).
  [Published on GitHub Pages](https://udaravima.github.io/natural-reader/) on 25 December 2026. The [deployment](https://github.com/udaravima/natural-reader/actions/runs/51726647918) matched the verified eight-file preview.
- **P3.2 Support pilot.** Use the [session checklist](INSTALLATION_PILOT.md) and [sustainability guide](SUSTAINABILITY.md). Keep the core free. Trial one scoped installation session on a customer-controlled system only after agreeing terms. Track preparation, support time and costs privately. Review demand before expanding.

## P4 · Reliable reading across sessions

- [x] **P4.1 Save on pause.** Send pending Library progress before the next
  periodic save. Verify the sentence in a second browser profile and keep
  stale tabs from overwriting a newer position.
- [x] **P4.2 Separate local files with matching names.** Open two different
  files named `README.md` and verify each resumes independently after a
  reload. Keep local reading positions on the device.
- [x] **P4.3 Recover from interrupted sync.** Test a dropped connection,
  reopen and a newer save from another device. Make the recovery action
  clear and preserve the newer position.

## P5 · Local Python playground

- [x] **P5.1 Browser isolation prototype.** Use an opaque sandbox and a disposable
  worker. Require a browser-enforced network policy check before execution.
- [x] **P5.2 Single-file execution.** Load the bundled interpreter on demand
  and start each run with a fresh filesystem.
- [x] **P5.3 Editing and controls.** Run an editable copy from project preview,
  display plain text, stop long runs and reset without saving.
- [x] **P5.4 Explain errors.** Review an editable question, preserve existing drafts
  and verify that only an explicit Send submits the message without project files.
- [x] **P5.5 Multiple files.** Select Python helpers explicitly and recheck
  access and versions on each multi-file run. Verify nested imports, omitted
  files, changed versions and denied downloads.
- [x] **P5.6 Offline use.** Save and verify five runtime assets (13.5 MB)
  for single-file execution in an open tab. Test missing, damaged and removed
  caches, unavailable storage and a production build with networking off.
  Keep project files out of this cache and recheck helper access online.
- [x] **P5.7 Release review.** Verified offline behavior on three desktop
  engines and one Android phone. Include runtime notices and generate the
  editor and formatter notices with each build. See the [checks and limits](TESTING.md#python-playground-release-checks).
  Recovery after forced memory pressure remains unverified.
- [x] **P5.8 Server execution decision.** Defer a separate service. Browser
  Python handles small module-based exercises. P6.4 added explicit selection of
  project data files for exercises.
  A separate service adds per-run compute, queue management, patching
  and isolation costs. Revisit if measured demand for native packages or
  device memory limits justifies those costs.

## P6 — Engineering coursework in the Python playground

The [v2.28.0 release](Release_notes/RELEASE_NOTES_v2.28.0.md) includes P6.1–P6.8. Keep the quick editor, explicit runs,
temporary copies and the browser sandbox. Never send code to chat automatically.

- [x] **P6.1 Dedicated workspace.** Load CodeMirror on demand, follow the
  reader theme and support a separate browser tab and narrow screens.
- [x] **P6.2 Files and working copies.** Browse project paths, switch between
  open files without losing edits and download a copy.
- [x] **P6.3 Feedback.** Show output, jump to errors in the current script
  and format Python on demand with undo.
- [x] **P6.4 Supporting data.** Explicitly select JSON, CSV, BIN and RAW
  files within the shared eight-file, 512 KiB limit. Recheck project access
  and versions. Share adjacent fixtures between starter and solution scripts
  while keeping their modules separate.
- [x] **P6.5 Learn and Code.** Read or listen alongside a related exercise.
  Narrow screens switch panes while retaining the working copy.
- [x] **P6.6 Lab feedback.** Run a selected same-folder test script against
  the working copy, request local debugging hints and reveal a matching
  solution comparison only on request.
- [x] **P6.7 Progress and recovery.** Save project scripts on this browser
  by choice. Resume, pause autosave, mark completion, download older drafts
  and clear saved work per learner and project.
- [x] **P6.8 Visual debugging.** Replay recorded lines, compare local
  variables across steps, jump between visits to a loop line and inspect
  selected binary inputs by offset. Recording is optional and bounded.
