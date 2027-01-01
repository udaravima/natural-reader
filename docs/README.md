# Natural Reader documentation

**Published version** [v2.33.0](https://github.com/udaravima/natural-reader/releases/tag/v2.33.0) · [Guides for that tag](https://github.com/udaravima/natural-reader/tree/v2.33.0/docs) · [Unreleased changes](../CHANGELOG.md#unreleased)

[v2.33.0 upgrade guide](Release_notes/RELEASE_NOTES_v2.33.0.md) covers drawings in the chat, a page that follows the voice, read-aloud that skips nothing and a private address for Keycloak's admin side. The backend changes, the database doesn't.

[v2.32.0 upgrade guide](Release_notes/RELEASE_NOTES_v2.32.0.md) covers pictures from the sign-in account, the one-line message box and settings that open in sight. It changes the database and the backend.

[v2.31.2 upgrade guide](Release_notes/RELEASE_NOTES_v2.31.2.md) covers Talk's microphone, choosing several projects and a better check of your Keycloak site. Only the web app and two sample nginx sites change.

[v2.31.1 upgrade guide](Release_notes/RELEASE_NOTES_v2.31.1.md) covers Talk on a phone and the live play button in the Reader. Only the web app changes.

[v2.31.0 upgrade guide](Release_notes/RELEASE_NOTES_v2.31.0.md) covers Talk with both voices, the floating Talk and lighter nights. Only the web app changes.

[v2.30.0 upgrade guide](Release_notes/RELEASE_NOTES_v2.30.0.md) covers the Keycloak site check, the thinking limit and extension downloads.

[v2.29.1 upgrade guide](Release_notes/RELEASE_NOTES_v2.29.1.md) covers figures by name and speech without citations.

[v2.29.0 upgrade guide](Release_notes/RELEASE_NOTES_v2.29.0.md) covers the security fixes, the Keycloak upgrade and both nginx sites.

[v2.28.0 upgrade guide](Release_notes/RELEASE_NOTES_v2.28.0.md) covers Learn and Code, local drafts, lab tests, execution replay and CSV uploads.

[v2.27.1 upgrade guide](Release_notes/RELEASE_NOTES_v2.27.1.md) covers the playground shortcuts and opening local Python files.

[v2.27.0 upgrade guide](Release_notes/RELEASE_NOTES_v2.27.0.md) covers the experimental Python playground, offline storage and browser limits.

[v2.26.0 upgrade guide](Release_notes/RELEASE_NOTES_v2.26.0.md) covers reader themes, interrupted saves and the change to local bookmarks.

[v2.25.0 upgrade guide](Release_notes/RELEASE_NOTES_v2.25.0.md) covers Library sync, offline listening and project citations.

[v2.24.0 upgrade guide](Release_notes/RELEASE_NOTES_v2.24.0.md) covers project paths, admin safeguards and Local memory.

See the [v2.23.0 release notes](Release_notes/RELEASE_NOTES_v2.23.0.md) for multi-project chat, long conversations and upgrade steps.

## Start with your task

| I want to… | Go to |
|---|---|
| Install the app or try a sample | [Quickstart](../README.md#quickstart-linux) · [Two-project demo](demo/README.md) |
| Read, listen or ask questions | [User guide](USER_GUIDE.md) · [Project chat](CHAT_WITH_PDF.md) |
| Redirect a reply or create media | [Queue and steer](USER_GUIDE.md#redirecting-a-reply) · [Media in chat](USER_GUIDE.md#images-audio-and-video-in-chat) |
| Set up a profile or a verified line | [Profile checklist](USER_GUIDE.md#profile-setup-checklist) · [Phone lines](PHONE_LINES.md) |
| Configure a server | [Local sign-in](../deploy/README.md) · [Production](DEPLOYMENT.md) · [Media providers](DEPLOYMENT.md#background-media-in-chat) |
| Upgrade, back up or restore | [Maintenance](MAINTENANCE.md) · [Release notes](Release_notes/) |
| Show the pictures of sign-in accounts | [Pictures from the sign-in account](PROFILE_PICTURES.md) |
| Understand access and storage | [Identity and roles](IDENTITY_AND_ROLES.md) · [Library](LIBRARY.md) · [Report a vulnerability](../SECURITY.md) |
| Develop or test | [Architecture](ARCHITECTURE.md) · [Testing](TESTING.md) · [Contributing](../CONTRIBUTING.md) |
| Use the browser extension | [Chrome Read Aloud](../extension/README.md) |
| Maintain the project | [Roadmap](ROADMAP.md) · [Handover](../HANDOVER.md) · [Sustainability](SUSTAINABILITY.md) |

## Historical references

[Design specs](superpowers/specs/), [implementation plans](superpowers/plans/) and [handoffs](superpowers/handoff/) record decisions at the time they were made. Some have been superseded.

## Checking feature status

Start with the [user guide](USER_GUIDE.md#library-documents-on-the-server)
for the current workflow and [Unreleased](../CHANGELOG.md#unreleased) for
changes since the latest tag. See [Library capabilities and limits](LIBRARY.md#current-capabilities-and-limits)
for versioning and [project chat](CHAT_WITH_PDF.md#66-asking-a-whole-project-c21)
for retrieval rules.

Dated plans, handoffs and session notes record the state at the time.
Unchecked steps can describe features that shipped later. For example,
project chat, bulk uploads and **Retry index** are available today.
Use the [test map](TESTING.md) to find checks for a disputed feature.

## Quick routing

- "Why can't this user log in?" → USER_GUIDE (FAQ) then IDENTITY_AND_ROLES;
  if it's a *deployment* symptom (redirect_uri error, mixed content, cookie never
  sticks) → DEPLOYMENT.md § traps.
- "How do I deploy to real hostnames with TLS?" → DEPLOYMENT.md.
- "How do I back up, upgrade, or rotate a secret?" → MAINTENANCE.md.
- "What env vars does the server take?" → `../.env.example` (annotated) then
  DEPLOYMENT.md § Model providers.
- "How do I let Google hear and speak?" → DEPLOYMENT.md § Google Cloud speech;
  who may use Talk → IDENTITY_AND_ROLES.md § The `talk` capability.
- "Which tests guard this change?" → TESTING.md.
- "How do I remove a user properly?" → USER_GUIDE § Admin (offboarding order).
- "Who can read this document / how is sharing decided?" → LIBRARY.md
  (`can_read`: an entry you hold or a project you belong to, 404-indistinguishable).
- "What does the assistant remember about me, and why is my note ignored?" →
  USER_GUIDE § What the assistant remembers about you (the profile must be
  adaptive); limits and privacy → DEPLOYMENT.md § Learning memory.
- "Why did the assistant answer that way / search the web?" → CHAT_WITH_PDF.md,
  then the project-chat HANDOFF (known answer-quality gaps).
- "Where's the next work?" → ROADMAP.md, then the newest dated entry in
  HANDOVER.md.
- "What am I allowed to do in the owner's checkout?" → HANDOVER.md § Current
  operating rules.
