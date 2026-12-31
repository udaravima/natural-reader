# Natural Reader v2.31.0 — Talk shows both voices and goes where you go

Talk, the spoken conversation in the chat, now has the live animation of the
read-aloud button, and no longer ends when you leave the chat.

## What changes for people

- **See both voices.** While you speak, your voice flows into the animation in one colour. The reply flows out in another. While it prepares a reply, a light goes round. Tap the animation to send what you said or to cut in.
- **Talk comes along.** Open the Reader or the Library and the conversation goes on. A small floating control shows the animation, a word for what it is doing, **Mute** and **End**.
- **One voice at a time.** Press **Read** while you talk and Talk is muted, so it doesn't answer the page. **Unmute** stops the reading and goes on with the conversation.
- **More room.** Talk no longer sits in a box, and its buttons are in one row under the animation.
- **One choice of look** for Talk and the read-aloud button: **Settings → Appearance → Voice animation in the chat**. **Fireflies** no longer has a disc behind it.
- **Lighter nights.** Black Forest and Polar Bear were nearly black at night. They are now about as light as Classic.
- **Fixed:** the microphone could stay on if you ended Talk, or muted it again, in the moment after pressing **Unmute**. (Corrected later: this release fixed it for **End** and **Read** only. Muting again with a second press was fixed after v2.31.1.)
- **Fixed:** muting in the middle of a word could leave a paused reply silent for good.

## Upgrade from v2.30.0

Only the web app changed. The backend can stay as it is, with no restart.

1. **Get the code:** `git fetch --tags && git checkout v2.31.0`.
2. **Web app:** `npm ci && npm run build`, then copy all of `dist/` to your web server if it serves a copy.
3. **Check:** reload open tabs and find v2.31.0 in **Settings**. In a chat, press **Talk**, open the **Library**, and see the floating control say **Listening**.

No migration, new environment variable, Keycloak upgrade or reindex. Schema 047
and browser extension 0.3.1 are unchanged. Coming from v2.29.1 or earlier, do the
[steps of v2.30.0](RELEASE_NOTES_v2.30.0.md#upgrade-from-v2291) too.

## What remains

- Talk was tested with a recorded voice as the microphone. Not tested for this release: a real microphone and speakers, how much battery it uses on a phone, and Safari.
- Where web search has to ask first, the assistant doesn't search while you talk. That is unchanged.
- Small orange and green print in the Classic theme by day is still pale.

## Rollback

Check out v2.30.0 and build the web app again. Nothing on the server or in the
database needs to change.
