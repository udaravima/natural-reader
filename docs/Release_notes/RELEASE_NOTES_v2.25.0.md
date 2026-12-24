# Natural Reader v2.25.0 — Library sync, offline listening and clearer citations

## Continue reading on another device

Open the same document from **From Library** under the same account. The reader saves your page and sentence about every five seconds while you read. Reopen the document on the other device to pick up that position. Read aloud repeats the saved sentence. If another tab saved a newer position, reopen the document before continuing to sync.

Library positions are private to your account. Local files and recent copies keep their positions in the current browser. Existing local positions are not uploaded. A first Library open without a server position starts on page one.

## Listen through connection drops

- In **Reading preferences**, choose a sleep timer of 15, 30, 45 or 60 minutes. Suspended tabs can pause late.
- With a server voice selected, pause playback and save individual pages while connected. Use **Read aloud** in the same tab. Up to 24 MiB of audio stays in memory. Reloading, signing out or changing document, voice or speed clears it. Use **Delete saved audio** to remove it sooner.
- Supported browsers offer system Play and Pause. Use the app for Stop. Android testing covered silent samples, page transitions and a 15-minute timer while the phone was dozing. Visible lock-screen controls, real calls and browser suspension still need device checks.

## Follow project evidence

Chat distinguishes cited, read, matched and searched pages. Open a source to check the passage. Supported browsers highlight a unique exact quote. Ambiguous page references stay unlinked. In project chat, the briefing shortcut drafts an editable request for a short, cited summary to read aloud.

## Upgrade from v2.24.0

1. Stop writes and [back up the database and document files together](../MAINTENANCE.md#backup-and-restore). Check that the backup restores before upgrading.
2. Follow the [upgrade guide](../MAINTENANCE.md#upgrading-to-a-new-release). Rebuild both the backend and frontend. Migration 047 creates `reading_positions` for each account and document. It runs on backend startup. No configuration change or reindex is needed.
3. Check health and the version in Settings. Reload browser tabs. With a sample document, verify the [two-device checks](../TESTING.md#reading-positions), including stale saves and separate accounts. The browser extension remains at 0.3.1.

## Rollback

Stop the new backend and [restore the coordinated pre-upgrade backup](../MAINTENANCE.md#rolling-back) before starting v2.24.0. A restore discards newer writes, including synchronized positions. Keep a copy of the current data before rolling back.
