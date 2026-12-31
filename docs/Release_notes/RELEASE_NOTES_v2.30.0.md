# Natural Reader v2.30.0 — A read-aloud button that moves with the voice

This release puts more within reach of the chat: pausing the voice, choosing
projects, and how much the model thinks. It also completes two themes.

**If your server is behind a Cloudflare tunnel or another proxy on the same
machine, do step 5 below.** Keycloak's admin console may be open to the internet.

## What changes for people

- **Pause the voice from anywhere.** While a reply is read aloud, a floating button pauses, resumes and stops it, wherever you have scrolled. It stays when you open the Reader or the Library.
- **The button moves with the voice.** Pick one of eight looks under **Settings → Appearance → Read-aloud button in the chat**, and how much it moves with **Movement**. It settles when you pause.
- **Choosing projects is easier.** The picker is a window with a search box and your groups, and its **Use** button is always in view. A chat keeps its choice of several projects when you reload. That choice stays in this browser.
- **Pick how much the model thinks** with **Thinking** in the message box, up to the level your administrator allows. More thinking can help with hard questions and takes longer.
- **Black Forest and Polar Bear are complete.** They now colour buttons, tabs, links and sliders. The forest also appears in an empty chat and behind the sign-in card. **Forest on start screens** in Settings hides it.
- **Get the Chrome extension from your own server** under **Settings → Downloads**, with the install steps beside it.

## What changes on the server

- The server applies the thinking limit to every typed message. Talk and phone calls keep thinking off.
- The sample Keycloak site has the two lines a tunnel needs and a command to check them. It also refuses any path with a `;`.
- The web build packs the Chrome extension. [Adding the VS Code extension](../DEPLOYMENT.md#include-extension-downloads) is optional.

## Upgrade from v2.29.1

1. **Back up** with the [maintenance guide](../MAINTENANCE.md#backup-and-restore).
2. **Get the code:** `git fetch --tags && git checkout v2.30.0`.
3. **Backend:** `./startup.sh rebuild`.
4. **Web app:** `npm ci && npm run build`, then copy all of `dist/` to your web server if it serves a copy. The downloads are in `dist/downloads/`.
5. **Keycloak's nginx site:** compare yours with the [sample](../sample_configs/auth.example.com.sample). Behind a tunnel or proxy on the same machine, every visitor reaches nginx as `127.0.0.1`, which the block added in v2.29.0 lets in. Add the two `real_ip` lines, reload nginx and run the check in the sample: it must print `403`. (Corrected later: this version's command can print `403` with the console open. Use the two checks in the [current sample](https://github.com/udaravima/natural-reader/blob/development/docs/sample_configs/auth.example.com.sample).) Then open **Admin → People**: if it says "Keycloak lookup failed", the block now refuses the app itself. Allow the backend's address as the sample describes. Add the rule for `;` on any server.
6. **Thinking:** choose the **Highest thinking level people can pick** under **Admin → Defaults for users**. Until then people can go below the default level but not above it. If the default is **Off**, the **Thinking** switch doesn't appear.
7. **Check:** reload open tabs and find v2.30.0 in **Settings**. In a chat, press **Read aloud** under a reply, scroll, and pause it with the floating button.

No migration, new environment variable, Keycloak upgrade or reindex. Schema 047
and browser extension 0.3.1 are unchanged. Coming from v2.28.0 or earlier, do the
[manual steps of v2.29.0](RELEASE_NOTES_v2.29.0.md#upgrade-from-v2280) too.

## What remains

- With the browser's own voices, the button moves to a made-up rhythm. Those voices give a page no sound to measure.
- The look you pick, like a choice of several projects, stays in one browser.
- Small orange and green print in the Classic theme by day is still pale.
- Not tested for this release: a real phone, Safari on a Mac, and a cloud model's thinking levels in the running app.

## Rollback

Check out v2.29.1, run `./startup.sh rebuild` and build the web app again. No
schema downgrade is needed, and the older version ignores the thinking limit.
Keep the changes to Keycloak's nginx site.
