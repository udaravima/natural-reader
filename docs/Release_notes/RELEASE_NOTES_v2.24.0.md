# v2.24.0 — Project folders, admin safeguards and Local memory

## Bring a folder into a project

Open **Documents → Upload folder** at the project root. Review the file types and paths before uploading. Skip private configuration files and any answers project members should not see. Folders share the project's permissions.

Pick the same directory from the same destination to update files by path. Two files named `README.md` in different directories have independent histories. Missing files stay in the project. Choose **Move existing document and history** for a suggested move only after checking the source and destination.

Source code can be indexed as text. Images and binary fixtures start as download-only attachments. If identical bytes are also uploaded as a readable document, the shared content becomes readable and searchable wherever it is filed.

In Chat, choose **Select projects or groups…** and then **Choose folders or files**. Reapply the selection after reopening a chat or adding files. Earlier messages remain in the conversation. Start a fresh chat to keep discussions separate.

## Review access and memory

- In **Admin → People**, review permission changes before confirming. Use **Manage** to check memberships and sole ownership before deleting an account. Inspect changes in **Operations → Activity log**.
- In Settings, pin important notes, restore inactive notes or compact repeated entries. If one part of compaction fails, the other can still succeed.
- Notes learned on a self-hosted model are marked **Local**. Choose **Allow in cloud chats** to share an individual note. Changing models within a conversation can still expose information in the conversation history. Start a new chat before switching to a cloud model if the history contains private information.

## Upgrade from v2.23.0

1. Stop writes and follow the [backup guide](../MAINTENANCE.md#backup-and-restore). Verify that both the database and document files can be restored together.
2. Stop older backend instances and follow the [upgrade guide](../MAINTENANCE.md#upgrading-to-a-new-release). Check migrations 043 (admin activity), 044 (project paths), 045 (pinned and inactive notes) and 046 (per-note locality). Previously local-only cards retain all active and inactive notes as Local.
3. Reload all browser tabs before editing memory. Verify existing file histories, a folder re-import, a restricted chat selection and the Local marks in Settings. Check that cancelling a permission change leaves access unchanged.

## Rollback

Stop the new backend and [restore the matching pre-upgrade backup](../MAINTENANCE.md#rolling-back) before starting the previous version. Restoring loses later writes. Older versions cannot represent duplicate content at multiple paths and may send Local notes to cloud models. Do not run mixed backend versions.
