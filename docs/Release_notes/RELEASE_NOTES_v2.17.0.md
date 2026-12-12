# v2.17.0 — A redesigned reader and chat with pause and resume

**Pause a chat reply mid-sentence.** Choose **Read aloud** beneath an assistant
reply, then **Pause** and **Resume** to continue from the same point. **Stop**
ends playback. You can also pause while the first clip is being prepared.

## Reading and chat

- Adjust reading preferences, follow the current narration and move between
  pages with compact controls.
- On small screens, the composer has more room for text. Citations and Talk
  feedback are easier to find.
- The library, project navigation, onboarding and admin console share the new
  layout and visual styling.

## Upgrading

Deploy the frontend and backend from the same release. There are no new
database migrations. Keycloak users can also enable matching sign-in,
password and account pages. New bundled realms select the theme automatically.

For an existing realm, install the theme or recreate the Keycloak service with
the updated Compose mount. Save the previous theme settings, then select
**natural-reader** for both login and account under **Realm settings → Themes**.
Keep your existing realm and users. Restore both previous selections before
removing the theme files. See the [deployment guide](https://github.com/udaravima/natural-reader/blob/v2.17.0/docs/DEPLOYMENT.md#natural-reader-sign-in-and-account-theme).

The bundled demo account now has self-service profile permissions on fresh
imports. Existing users and registration policies are unchanged.
