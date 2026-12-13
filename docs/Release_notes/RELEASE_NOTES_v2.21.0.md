# v2.21.0 — Reliable reading and easier setup

Pause a document while Kokoro is speaking, then press Read. Playback resumes at the same point in the sentence and continues to the next one. Stopping or opening a different document discards the paused clip.

## First use

- Try **Open sample story** on Reader home. Local Kokoro playback works without chat.
- Follow the [two-project tour](../demo/README.md) to ask about a file and check the cited passage. Model discovery waits for sign-in.
- Quickstart explains the sign-in mode configured in an existing .env. On a Linux host with exhausted file watches, start the frontend with `NR_NO_WATCH=1 npm run dev`. Restart it after code changes.

## Operations

- Run `./startup.sh doctor` before quickstart or `./startup.sh doctor --running` to check database and Kokoro readiness. See [diagnostics](../MAINTENANCE.md#installation-diagnostics) for prerequisites and scope.
- Follow the updated [backup procedure](../MAINTENANCE.md#backup-and-restore) to record SHA-256 checksums and account for custom storage and optional configuration files. Check an older backup in a disposable environment before relying on it.
- The [automated browser tests](../TESTING.md#chromium-journeys-and-accessibility) cover keyboard navigation, accessibility, playback and citations. Playwright is a development dependency. Running the app does not require a browser installation on the server.

## Upgrade and rollback

1. Back up the current installation. From v2.20.0 there is **no new database migration**. Migration 040 remains the latest. For earlier versions read the [v2.20.0 notes](RELEASE_NOTES_v2.20.0.md) too.
2. Follow the [upgrade guide](../MAINTENANCE.md#upgrading-to-a-new-release). Rebuild the frontend and refresh the page. Verify playback, including pause and resume, and check database readiness.
3. For rollback to v2.20.0, redeploy the previous matching frontend and backend. There is no schema downgrade for this step. If data recovery is necessary, verify the coordinated backup before following the [rollback guide](../MAINTENANCE.md#rolling-back).

The optional Keycloak theme and extension 0.3.1 are unchanged. Verify both ZIPs against the SHA256SUMS file supplied with this release.
