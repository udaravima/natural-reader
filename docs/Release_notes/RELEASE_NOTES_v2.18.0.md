# v2.18.0 — Project reviews and Library chat

Choose **All library documents** in Chat to search indexed uploads, shares and current project files you can access. Each turn checks access. Choose this scope again after reopening a chat.

In **Library → Projects → Documents**, search long lists, distinguish files with the same name and compare extracted text between versions. Maintainers can rename the current file. Contributors can submit an upload for review. A different maintainer or owner can approve it while the base version is current.

**Reviews, snapshots and storage** lets owners require review for contributor updates and set storage or version limits. Limits block additions and keep existing history. Snapshots keep filenames and version numbers after removal. Only retained content can be opened. Keep separate backups.

## Upgrade

1. Back up PostgreSQL, the document storage volume and deployment configuration. Verify that you can restore them.
2. Deploy the matching frontend and backend. Startup applies migration 038. Projects start with optional review and unlimited storage and versions.
3. Verify sign-in, open an existing document and check its history before enabling any limits. For a rollback, preserve newer writes and restore the matching application and backup together if needed.

The optional Keycloak theme is unchanged from v2.17.1. Chrome Read Aloud 0.3.0 adds a responsive player, pause during loading, grouped voices and server-specific tokens. Extract the extension ZIP over the existing unpacked folder, reload it in Chrome and refresh open tabs. Check the server address before testing the connection.

[User guide](https://github.com/udaravima/natural-reader/blob/v2.18.0/docs/USER_GUIDE.md#reviewing-changes-and-managing-storage) · [Extension setup](https://github.com/udaravima/natural-reader/blob/v2.18.0/extension/README.md)
