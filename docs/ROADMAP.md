# Natural Reader roadmap

[Track progress in issue #13](https://github.com/udaravima/natural-reader/issues/13) · [Release notes](Release_notes/) · [Testing](TESTING.md)

Start from [v2.23.0](Release_notes/RELEASE_NOTES_v2.23.0.md), which includes migration 042. Unreleased work on development adds migrations 043–045 ([changelog](../CHANGELOG.md#unreleased)). Assign release numbers when scope is ready. Fix regressions and data loss risks first.

## Resume after a break

1. Read the latest checkpoint in issue #13 and the [handover](../HANDOVER.md). Pick the first open item unless a checkpoint identifies a blocker.
2. Run `git fetch origin`, `git worktree list` and `git status -sb`. Resume the recorded branch in its worktree or branch from current `origin/development` in a separate worktree. Check for existing implementations and open PRs before coding.
3. Run focused tests first. Run memory-heavy builds and model checks one at a time. Use disposable services and synthetic accounts. Leave upgrades to the operator.
4. Before stopping, commit and push work in progress to the task branch. Add a checkpoint to #13 using the template below. Link the PR and verification results before checking an item. Update this file when scope changes.

```text
Task ID and branch
Commit or PR
Last passing check and remaining failures
Blocker or decision needed
Next action
```

## P0 · Protect data and releases

- **P0.1 Branches.** Verify deletion and force-push prevention on development. Keep ordinary pushes available for a solo maintainer. Check master and development still exist after release merges.
- **P0.2 Dependencies.** Reconcile [frontend #9](https://github.com/udaravima/natural-reader/pull/9) and [backend #10](https://github.com/udaravima/natural-reader/pull/10) with the release history. For future groups, review lockfile changes and CI before merging. Keep experimental call benchmarks separate until they have a tested use case.
- **P0.3 Restore drill.** Start with the [maintenance procedure](MAINTENANCE.md#backup-and-restore). Inventory every persistent store and secret required for recovery. Seed two users, a private project and a known file. Back up, restore into a fresh isolated stack, then verify sign-in, project permissions, file hash and reading progress. Reject missing or corrupt inputs before writing. Record recovery time and cleanup steps. Never print secrets or target a running installation.
- **P0.4 Release automation.** Build extension and Keycloak theme ZIPs from a clean tag, test extraction and version metadata, and verify SHA256SUMS. Rehearse without publishing. Require explicit release approval and include migration and rollback notes.

## P1 · Make installation predictable

- **P1.1 Diagnostics.** Add a read-only `./startup.sh doctor`. Check runtime, ports, disk, memory, database, model availability and optional providers. Distinguish disabled features from failures. Test missing dependencies and redaction. Measure queue delays and memory under two simultaneous users before recommending limits.
- **P1.2 First run.** Follow the quickstart on a clean machine. Time the path from installation through login, local speech and a question about the [sample projects](demo/README.md). Record failures and simplify the hardest steps. Verify the reader works without a cloud account.
- **P1.3 Browser CI.** Begin with upload, play, pause mid-sentence and resume. Add project selection with duplicate filenames, citations, Talk interruption, session recovery and extension cancellation. Use deterministic fixtures and one worker. Check keyboard focus, accessible names, contrast and narrow-screen overflow. Keep a physical Android microphone and screen-reader pass in the release checklist.

## P2 · Make sources easy to follow

- **P2.1 Document intelligence.** Run the existing document and project QA evaluations first. Check exact passage navigation, unsupported questions and access boundaries. Prototype a spoken briefing with linked evidence and pause/resume. Compare retained versions only when both sources are available.
- **P2.2 Mobile.** Test lock-screen controls, interruptions, sleep timer and synchronized progress on a low-memory phone and a tall display. Document platform limits. Prototype opt-in audio downloads with storage limits, deletion and sign-out tests before expanding offline access.

## P3 · Community and sustainability

- **P3.1 Showcase.** Prepare a static walkthrough using sample data, captions, reduced motion, measured hardware guidance and links to setup, Discussions and Sponsors. Check mobile load size and links before publication.
- **P3.2 Support pilot.** Follow the [sustainability guide](SUSTAINABILITY.md). Keep the core free. Trial one scoped installation session on a customer-controlled system only after agreeing terms. Track preparation, support time and costs privately. Review demand before expanding.
