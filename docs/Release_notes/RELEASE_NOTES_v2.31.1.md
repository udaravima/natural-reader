# Natural Reader v2.31.1 — Talk leaves a phone's screen to the text

On a phone, the controls of Talk took about a third of the screen while you
were trying to read the reply. They fold away now once you start speaking.

## What changes for people

- **Room to read.** On a phone, Talk's controls fold away with your first words. A small group stays in the corner: **Mute**, a word for what Talk is doing, and **Interrupt** or **Send now**. Tap the word for the rest, **End** included.
- **Two places for the voices.** Large and faint **Behind the text**, or **In a slim row** under the messages, where **End** is always in view. Tap the word and choose under **Where the voices show**. The choice stays in this browser.
- **A live play button in the Reader.** On a phone it is the look you picked under **Settings → Appearance → Voice animation**, and it moves with the voice that reads the page.
- **Fixed:** **Esc** with a menu open in Talk ended the conversation. It closes the menu now.

On a computer Talk looks as it did in v2.31.0.

## Upgrade from v2.31.0

Only the web app changed. The backend can stay as it is, with no restart.

1. **Get the code:** `git fetch --tags && git checkout v2.31.1`.
2. **Web app:** `npm ci && npm run build`, then copy all of `dist/` to your web server if it serves a copy.
3. **Check:** reload open tabs and find v2.31.1 in **Settings**. On a phone, open a chat, press **Talk** and say something: the controls fold away and the word stays.

No migration, new environment variable, Keycloak upgrade or reindex. Schema 047
and browser extension 0.3.1 are unchanged. Coming from v2.29.1 or earlier, do the
[steps of v2.30.0](RELEASE_NOTES_v2.30.0.md#upgrade-from-v2291) too.

## What remains

- Talk was tested in a desktop browser at phone sizes, with a recorded voice as the microphone. Not tested for this release: a real phone and its battery, a real microphone, and Safari.
- The play button in distraction-free reading, and **Read** on a computer, still show the ordinary icon.
- Some small print in the Classic theme by day is still pale.

## Rollback

Check out v2.31.0 and build the web app again. Nothing on the server or in the
database needs to change.
