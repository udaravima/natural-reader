# Natural Reader v2.31.2 — The microphone does what you pressed last

An independent review of v2.30.0 to v2.31.1 found 12 faults. This release
fixes all of them. Most are in Talk: a quick second press on **Mute** or
**Unmute** could be lost, and the microphone was on when you thought it was off.

**If your Keycloak site is behind a Cloudflare tunnel, do step 4 below, even if
the check passed before.** The earlier command can print `403` while Keycloak's
admin console is open to the internet.

## What changes for people

- **Mute and Unmute follow your last press,** also while the microphone is still opening. Talk says **Starting** until the microphone is open, and only then **Listening**.
- **Read while Talk is starting** mutes Talk, so it doesn't listen to the page.
- **Opening another chat ends Talk.** Before, a Talk started in a new chat sent your next words to the chat you had opened.
- **The microphone closes when Talk can't start.** Before, it stayed on until you reloaded the page.
- **End** on a muted Talk no longer stops the page or reply that is being read aloud.
- **A choice of several projects** waits for your next message, also when you open another chat or reload the page first.
- **On a phone,** the window for choosing projects opens without the keyboard over the list, and the floating Talk no longer covers **New group** when you hold the phone sideways.
- **Untick the last file** of a project and the project is unticked too, also when a file you had chosen was deleted since.

## Upgrade from v2.31.1

Only the web app and two sample nginx sites changed. The backend can stay as it
is, with no restart.

1. **Get the code:** `git fetch --tags && git checkout v2.31.2`.
2. **Web app:** `npm ci && npm run build`, then copy all of `dist/` to your web server if it serves a copy.
3. **App's nginx site (recommended):** add the `/downloads/` block from the [sample](../sample_configs/chat.example.com.sample), above `location /`, and reload nginx. An extension download that isn't there then answers `404`. Before, the browser saved the app's page as a broken `.zip`.
4. **Keycloak's nginx site:** run the two checks in the [sample](../sample_configs/auth.example.com.sample), one on the server and one from outside. If the console shows, add the `real_ip` lines described there and check again.
5. **Check:** reload open tabs and find v2.31.2 in **Settings**. Start **Talk**, press **Mute** and **Unmute** quickly, and see that the browser's microphone sign follows your last press.

No migration, new environment variable, Keycloak upgrade or reindex. Schema 047
and browser extension 0.3.1 are unchanged. Coming from v2.29.1 or earlier, do the
[steps of v2.30.0](RELEASE_NOTES_v2.30.0.md#upgrade-from-v2291) too.

## What remains

- Talk was tested in a desktop browser with a recorded voice as the microphone. Not tested for this release: a real microphone, a real phone and its battery, and Safari.
- If you send a message with several projects and another device then sets that chat back to the one project it had, this browser still shows the several. The chip above the message box says which are used.
- Some small print in the Classic theme by day is still pale.

## Rollback

Check out v2.31.1 and build the web app again. Nothing on the server or in the
database needs to change. The nginx changes can stay.
