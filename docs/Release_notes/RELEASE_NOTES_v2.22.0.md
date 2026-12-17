# v2.22.0 — Personal project groups and description drafts

In **Library → Projects**, select **New group** and use the selector on a project card to file it. In Reader, **From Library** now lets you choose the group, project and file. People who have no filed projects keep the existing project list. Deleting a group preserves the projects and their documents.

**Generate description** offers an editable draft in **Edit group** and **Edit project**. Review the wording, choose **Use draft**, edit and save. A group description is private. Project descriptions are shared with members and drafting requires a Maintainer or Owner membership.

The configured helper receives names and saved descriptions, which may go to a remote provider. Requests count toward the model budget. Large collections may be sampled. The draft uses metadata only. Chat stays scoped to one project. See the [user guide](../USER_GUIDE.md#personal-project-groups).

Citations now warn when the requested page is unavailable and identify the fallback page. An unavailable source leaves the answer visible.

## Upgrade and migration

1. Follow the [backup procedure](../MAINTENANCE.md#backup-and-restore) before upgrading. Include identity data. The Compose configuration updates Keycloak from 26.8.0 to 26.8.3.
2. Follow the [upgrade guide](../MAINTENANCE.md#upgrading-to-a-new-release). The backend applies migration 041 on startup. It adds two tables for personal groups and their project assignments. Existing projects start ungrouped and keep their memberships.
3. Verify sign-in, create a group and reopen a project from Reader. Verify a second member can still choose their own arrangement.

## Rollback

Migration 041 is additive. The previous application ignores the new tables. Keep them to preserve group assignments. For a full rollback including the identity service, use the matching pre-upgrade backup and versions following the [rollback guide](../MAINTENANCE.md#rolling-back). Restoring a backup loses subsequent writes.

The optional extension remains at 0.3.1. Verify both downloads against SHA256SUMS.
