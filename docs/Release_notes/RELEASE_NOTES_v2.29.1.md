# Natural Reader v2.29.1 — Ask for a figure by name

A small release. It fixes places where the assistant was told something the app
doesn't do, so it picks figures, pages and searches more reliably.

## What changes for people

- **"Show me Figure 3" shows Figure 3.** The assistant finds a saved picture by its caption. Before, it could show the third saved picture instead. If two pictures could match, it says so and shows neither. Documents already converted work without converting them again.
- **Speech leaves out citations.** Talk, phone calls and a reply's **Read aloud** skip page numbers and web sources. The written reply keeps them.
- **Less waiting on a slow web search with a local model.** The model no longer reads the whole prompt again while the search runs. In one test on a CPU, that reading took 0.7 seconds instead of 8.8.

Figures need one setting: an administrator ticks **Show pictures saved during document conversion**
in **Admin → Chat options → Media generation** and chooses **Save media settings**.

## What changes for the assistant

- Text inside a document or web page can't pose as a message from the app.
- The rule against copying document text into a web search also covers the opening line of a document without headings.
- It is told the real number of pages it can read at once in each kind of chat.
- A profile whose instructions name one of the app's tools gets a warning for all 13 tools, not only four.

## Upgrade from v2.29.0

1. **Back up** with the [maintenance guide](../MAINTENANCE.md#backup-and-restore).
2. **Get the code:** `git fetch --tags && git checkout v2.29.1`.
3. **Backend:** `./startup.sh rebuild`.
4. **Web app:** `npm ci && npm run build`, then copy `dist/` to your web server if it serves a copy.
5. **Check:** reload open tabs and find v2.29.1 in **Settings**. In a chat about a converted PDF with captions, ask "Show me Figure 2".

No migration, new setting, Keycloak change, nginx change or reindex. Schema 047
and browser extension 0.3.1 are unchanged. Coming from v2.28.0 or earlier, do the
[manual steps of v2.29.0](RELEASE_NOTES_v2.29.0.md#upgrade-from-v2280) too.

## What remains

- A picture without a caption can still be picked wrongly, because the assistant can't see saved pictures. Open the page to check.
- Not tested for this release: a real phone call, Talk in the browser, and pictures converted with Docling's "describe" option.

## Rollback

Check out v2.29.0, run `./startup.sh rebuild` and build the web app again. No
schema downgrade is needed.
