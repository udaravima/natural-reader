# Natural Reader v2.32.0 — Your own picture, a one-line message box, settings that open in sight

The app shows the picture of the account you sign in with. The message box takes
one line; on a phone held sideways it took almost half the screen. And in **Settings** and
**Admin**, what you press opens where you can see it: before, **Add profile** and
other buttons opened something below the edge of the screen and seemed dead.

**This version changes the database (migration 048) and the server.** Back up
first, and rebuild the backend. Pictures need one change in Keycloak too, step 5.

## What changes for people

- **Your picture.** The picture of your sign-in account appears about a second after you sign in. A picture you upload or remove under **Settings → Profile** stays that way. **Use my sign-in picture** there goes back to the account's own.
- **The message box is one line** and grows as you write. The **Chat settings** button, the sliders beside the paperclip, opens a row with who answers, what the chat may read, the language you speak, the thinking level and how full the context is. The row stays open or closed as you left it. Attached files, pinned passages and a nearly full context show even while it is closed.
- **On a narrow screen, Talk and Send share one place.** Send appears once you write or attach something.
- **On a phone held sideways,** Send is on the screen again, and long menus stay below the top bar.
- **Your notes.** When a memory note can't be saved, your text stays and the reason shows beside it. Before, the text was lost without a word. **Clear all saved memory** asks first.

## What changes for admins

- **Add profile** opens right under its button with the cursor in the name, and **Edit** opens in the profile's place in the list. Pressing **Add profile** again keeps what you wrote.
- **Open** links on the **Overview** go to the setting itself, not to the top of its page.
- **A refused save says why** beside the button you pressed. For a phone line the reason was above the screen, and **Defaults for users** could show `[object Object]`.

## Upgrade from v2.31.2

1. **Back up** with the [maintenance guide](https://github.com/udaravima/natural-reader/blob/v2.32.0/docs/MAINTENANCE.md#backup-and-restore). The migration only adds three columns, but the backup is the simple way back.
2. **Get the code:** `git fetch --tags && git checkout v2.32.0`.
3. **Backend:** `./startup.sh rebuild`. A restart isn't enough. `./startup.sh logs` then shows `Applying migration` for 048 and `Application startup complete`.
4. **Web app:** `npm ci && npm run build`, then copy all of `dist/` to your web server if it serves a copy.
5. **Keycloak, for the pictures:** add one mapper to each outside provider people sign in with, such as Google. The [guide](https://github.com/udaravima/natural-reader/blob/v2.32.0/docs/PROFILE_PICTURES.md) has every field. **Set "Sync mode override" to Force.** Left on **Inherit**, Keycloak may copy the picture only at a person's very first sign-in, so nobody who already has an account gets one. Without this step everything else works, and no pictures appear.
6. **Check:** reload open tabs and find v2.32.0 in **Settings**. Log out and sign in again: your picture appears. Open a chat and press the sliders button beside the paperclip.

No new environment variable, Keycloak upgrade or reindex. The server fetches the
pictures over `https`, so it needs a way out to the internet; the browser never
loads them from the provider. Browser extension 0.3.1 is unchanged. Coming from
v2.31.1 or earlier, do the [steps of v2.31.2](https://github.com/udaravima/natural-reader/blob/v2.32.0/docs/Release_notes/RELEASE_NOTES_v2.31.2.md#upgrade-from-v2311) too.

## What remains

- Someone who removed their picture before this version sees their account's picture until they remove it once more. The app can't tell them from someone who never had one.
- Not tested for this release: a real Google or Microsoft account, a real phone, and Safari.
- After a refused save in some settings, the keyboard focus goes back to the page, so people who work by keyboard have to find the button again. This is not new.

## Rollback

Check out v2.31.2, run `./startup.sh rebuild` and build the web app again. It
starts on the new database and ignores the three new columns. The Keycloak
mapper can stay.

Pictures already copied keep showing. v2.31.2 doesn't note who chose a picture,
so one that is uploaded or removed there can change back to the account's own at
the first sign-in after you upgrade again.
