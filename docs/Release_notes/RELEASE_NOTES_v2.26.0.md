# Natural Reader v2.26.0 — Reader themes and reading progress recovery

## Choose a look

Open **Settings → Appearance** to try Black Forest, Polar Bear or a combination. Classic remains the default. The optional forest appears only on the welcome screen. Try the [two-project walkthrough](https://udaravima.github.io/natural-reader/) without an account or a model.

## Pick up where you paused

- Pausing narration now sends pending Library progress immediately. Allow time for the save to reach the server before switching devices.
- If a save cannot be confirmed, keep the document open. Reconnect and select **Retry save** to send your current page and sentence. If another device saved a newer position, reopen from **From Library** to resume there. Closing or reloading before a successful retry can lose unsaved progress.
- A frozen tab now checks for an expired sleep timer when it resumes, even while hidden. A suspended browser can still pause late.

## Before upgrading

**Note your current page in local files before updating.** Older bookmarks identify only a filename, so the reader leaves them untouched and starts a fresh position. Library positions saved on the server carry over.

Local progress now depends on the account, filename and file contents. Different files called `README.md` can resume separately in the same browser. Editing or renaming a file can start a new position. Recent files still keep one copy per name, so keep the originals.

## Upgrade from v2.25.0

1. Follow the [backup and restore guide](../MAINTENANCE.md#backup-and-restore) and verify the backup.
2. Follow the [upgrade guide](../MAINTENANCE.md#upgrading-to-a-new-release), rebuild and reload open tabs. No new database migration is required. Schema 047, the extension at 0.3.1 and existing configuration remain compatible. No reindex is needed.
3. Check health and the version in Settings. Test appearance switching and [reading positions](../TESTING.md#reading-positions) with sample files.

## Rollback

Redeploy v2.25.0 and reload browser tabs. No schema downgrade is needed. The older reader uses filename-only local positions and cannot read the new local bookmarks. Record your page before rolling back. If a data restore is necessary, [preserve newer writes first](../MAINTENANCE.md#rolling-back).
