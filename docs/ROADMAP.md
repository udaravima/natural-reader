# Natural Reader roadmap

[Track progress in issue #13](https://github.com/udaravima/natural-reader/issues/13) · [Release notes](Release_notes/) · [Testing](TESTING.md)

Start from [v2.23.0](Release_notes/RELEASE_NOTES_v2.23.0.md), which includes migration 042. Unreleased work on development adds migrations 043–046 ([changelog](../CHANGELOG.md#unreleased)). Assign release numbers when scope is ready. Fix regressions and data loss risks first.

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

## Done

P0.1 to P1.3 are finished: branch protection, the dependency baseline, the [restore drill](MAINTENANCE.md#backup-and-restore), release packaging, `./startup.sh doctor`, the timed first run, and [browser checks in CI](TESTING.md#chromium-journeys-and-accessibility). Details and pull requests are in [issue #13](https://github.com/udaravima/natural-reader/issues/13).

## P2 · Make sources easy to follow

- **P2.1 Document intelligence.** Run the existing document and project QA evaluations first. Check exact passage navigation, unsupported questions and access boundaries. Prototype a spoken briefing with linked evidence and pause/resume. Compare retained versions only when both sources are available.
- **P2.2 Mobile.** Test lock-screen controls, interruptions, sleep timer and synchronized progress on a low-memory phone and a tall display. Document platform limits. Prototype opt-in audio downloads with storage limits, deletion and sign-out tests before expanding offline access.

## P3 · Community and sustainability

- **P3.1 Showcase.** Prepare a static walkthrough using sample data, captions, reduced motion, measured hardware guidance and links to setup, Discussions and Sponsors. Check mobile load size and links before publication.
- **P3.2 Support pilot.** Follow the [sustainability guide](SUSTAINABILITY.md). Keep the core free. Trial one scoped installation session on a customer-controlled system only after agreeing terms. Track preparation, support time and costs privately. Review demand before expanding.
