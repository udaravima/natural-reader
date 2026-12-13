# v2.19.0 — Snapshot recovery and playback across tabs

In **Library → Projects → Documents → Reviews, snapshots and storage**, maintainers and owners can restore a snapshot. Changed files get new versions. Names revert to those recorded in the snapshot. Files added later stay in place. If a required file is missing or a limit blocks the restore, the whole operation rolls back.

**Snapshots store a list of files and versions.** They cannot recover deleted content or replace an independent backup.

## Optional version retention

Automatic removal starts **off** in every project. Owners can enable it with a limit of at least two versions. At the limit, adding a version can permanently remove one older version. Current and snapshotted content are protected from automatic removal. When no version is eligible, the update stops. Reducing the limit alone never removes versions.

## Library and extension

- Library and project chat now spend less time numbering duplicate filenames. In a local test with 1,000 identically named files, median time to prepare the Library document list for chat fell from 84 ms to 15 ms. This measures document selection and naming before search and generation.
- Chrome Read Aloud 0.3.1 closes the previous player when you start reading in another tab. Stop and Close cancel pending speech requests. A sentence already running on the server can finish.
- [Try the two-project demo](https://github.com/udaravima/natural-reader/blob/v2.19.0/docs/demo/README.md) with fictional documents.

## Upgrade from v2.18.0

1. Back up PostgreSQL, document storage and configuration together. Verify that your backups can be restored.
2. Deploy the matching frontend and backend. Startup runs migration 039. Existing project limits and review settings are preserved.
3. Check sign-in, open a project and verify its settings. Try recovery on a disposable project before enabling automatic removal.
4. To update the extension, extract the extension ZIP into the existing unpacked folder, reload it at `chrome://extensions` and refresh open pages. No additional permissions are required. The optional Keycloak theme is unchanged from v2.18.0.

[Recovery and retention details](https://github.com/udaravima/natural-reader/blob/v2.19.0/docs/LIBRARY.md#snapshot-recovery-and-retention-v2190) · [Deployment guide](https://github.com/udaravima/natural-reader/blob/v2.19.0/docs/DEPLOYMENT.md)
