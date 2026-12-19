# v2.23.0 — Multi-project chat and personal groups

In **Library → Projects**, open **Groups** on a project card and check as many personal groups as you need. Removing a check leaves the other filings intact. Groups remain private and grant no permissions.

In the chat document menu, choose **Select projects or groups…**. Pick groups or individual projects, adjust the checkmarks and choose **Use selected projects**. Overlapping groups select each project once. Chat searches current files in those projects and checks your membership on each turn. If access changes, select the projects again.

The choice lasts while that chat is open. Select again after reopening or to include newly grouped projects. Changing the search scope keeps earlier messages in the conversation. Start a new chat to keep discussions separate.

## Retrieval and long chats

- The first unrestricted project search can prioritize a matching passage from a uniquely named file. Explicit document filters still take precedence.
- Page links recognize more Markdown filename formats.
- For known context windows of at least 32,768 tokens, chat starts trimming older input at an estimated 80% of the available input window. Stored messages remain intact. Set CHAT_AUTO_COMPACT_PERCENT to 100 to disable early trimming. The reply reserve still applies.
- The document evaluation reports which expected pages and terms reached the model router. No extra model calls are required. Accuracy gains have not been established.

## Upgrade and migration

1. Follow the [backup guide](../MAINTENANCE.md#backup-and-restore) before upgrading. Keep a restorable copy of the pre-upgrade database.
2. Stop older backend instances and follow the [upgrade guide](../MAINTENANCE.md#upgrading-to-a-new-release). Migration 042 changes the filing key to include the group. It preserves existing assignments. Avoid running mixed backend versions.
3. Reload the browser. Verify an existing filing, add a second group, remove just one filing and check that the other remains. Test a chat with two projects.

## Rollback

Stop the new backend and [restore the matching pre-upgrade backup](../MAINTENANCE.md#rolling-back) before starting the old version. The previous filing operation requires the old unique key. Switching application versions alone will leave filing broken. Restoring a backup loses later writes.

The optional extension remains at 0.3.1. Verify both downloads against SHA256SUMS.
