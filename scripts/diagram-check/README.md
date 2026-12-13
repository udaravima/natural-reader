# Diagram check

How often does a model's Mermaid actually parse? This sends ten diagram-worthy prompts (`prompts.json`) through the
app's own chat path, so the model sees the real system prompt, including the diagram rule. It pulls every
` ```mermaid ` fence out of the replies, runs Mermaid's parser on each, and prints how many parsed and how many
failed, with the first line of each error.

This check covers Mermaid syntax in model replies. It does not exercise sandboxed links, browser playback or generated media. Use the [chat release checks](../../docs/TESTING.md#chat-release-checks) for those flows. Requests use the configured model and count toward the account's token allowance.

## Run it

You need a running backend, a chat model, and `npm install` done.

```bash
node scripts/diagram-check/check.mjs --base http://127.0.0.1:8000 --model local:gemma4:e4b
```

| Option | Meaning |
|--------|---------|
| `--base <url>` | The backend's address (required). No trailing path. |
| `--model <id>` | A model id as the model picker lists it, such as `local:gemma4:e4b` (required). `GET /v1/inference/models` lists them. |
| `--token <t>` | A personal access token, sent as `Authorization: Bearer`. Needed when sign-in is on. With `AUTH_ENABLED=false` on a loopback bind, leave it out. |
| `--timeout-s <n>` | Seconds to wait for each reply. Default 900. A CPU-only machine needs tens of seconds per reply, a big local model minutes. |
| `--only <ids>` | Comma-separated prompt ids to run, for a quick look. |
| `--show` | Print the source of each failing fence. |
| `--keep` | Leave the check's chats in place. By default each is deleted after its reply is read. |
| `--prompts <file>` | Another prompt file (same shape as `prompts.json`). |

Each prompt is one turn in a new chat: `POST /v1/chat/sessions/{id}/turns` with a fresh `s-diagram-check-...` id (the
first turn creates the chat), the reply read as server-sent events the way `src/lib/chatStream.js` reads them. The
exit code is 0 only when every turn was answered and at least one fence came back.

**Run it against a throwaway database and a loopback backend.** The check creates chats (and deletes them
afterwards). Don't point it at a live deployment's database or a shared account.

## What "parsed" means

`mermaid.parse()` accepted the text. That is a syntax check only. It does not lay the diagram out, so a diagram that
parses can still fail to draw (a layout error). The check sets the same limits as the app's frame (`maxTextSize` 50,000, `maxEdges` 500),
but only `maxEdges` bites here: Mermaid applies `maxTextSize` in `render()`, which swaps over-long text for a
one-box "Maximum text size in diagram exceeded" diagram, so such text still parses. The real drawing is checked in the browser walk, not here.

## How it parses

Under Node with **jsdom**, loading the same Mermaid build the app serves from `/mermaid/`
(`node_modules/mermaid/dist/mermaid.min.js`, version 12.4.0), as a script in a jsdom window with
`runScripts: 'dangerously'`. `jsdom` is already a dev dependency (Vitest uses it), so nothing was added. It works:
`mermaid.parse` ran for flowchart, sequence, class, state, ER and Gantt text and rejected bad text with Mermaid's own
errors. The headless-Chromium fallback (loading `/mermaid/frame.html`) was therefore not needed.

One trap: evaluating the bundle with `window.eval(...)` under `runScripts: 'outside-only'` throws
(`__esbuild_esm_mermaid_nm` is undefined), because the bundle expects to run as a page script. Use a `<script>`
element, as `check.mjs` does.

## Result, 2026-11-29

Backend: a scratch one on `127.0.0.1` (auth off, its own empty database), Ollama at its default address, no GPU.

**Cloud model not measured.** `local:gemma4:31b-cloud` answered every turn with
`provider_error: The provider account is out of credit.` (Ollama cloud has been out of credit since 2026-11-18). No
OpenRouter or other key was used. Only the local model ran.

```
model    local:gemma4:e4b
prompts  10 (10 answered)
fences   10
parsed   8 (80%)
failed   2
  - flow-decision: Parse error on line 6:
  - sequence-checkout: Trying to inactivate an inactive participant (P)
```

One run of ten prompts, so a small sample: 80% is a rough figure, not a rate. Each prompt got exactly one fence.
The two failures are the kind the chat rule is meant to prevent (a syntax slip in a flowchart; a `deactivate` with no
matching `activate` in a sequence diagram). Run it again with `--show` to see the failing source.
Re-measure after any change to `DIAGRAM_RULE` in `server/chat/prompt.py`, and for each model a deployment offers.
