# Chat with documents, projects and the Library

> **Audience:** anyone running Natural Reader who wants to ask a model about what they're reading.
> This walkthrough follows the current checkout. See [release status](README.md) before using it with an older installation.
> **Time to first working chat-with-doc:** ~10 minutes on a machine that already has Docker + Ollama.

This document walks the whole feature end-to-end: what it does, why we built it the way we did, how to bring it up locally, and the four different ways you can pull document context into a chat — from a one-click page question to fully autonomous tool calling.

---

## 1. What & why

Choose the open document for a focused question, a project for its current files, or **All library documents** for the indexed files you can access. Keep confidential material within the scope and model provider you intend to use.

You can now:

1. **Pin the page you're on** — one toolbar click attaches the current page text; it stays in context across follow-ups.
2. **Highlight a passage and pin *just* that snippet** — selection-aware, and you can stack several pins.
3. **Index the whole document** — pgvector embeddings via Ollama's `nomic-embed-text`, then let the chat semantically retrieve passages from anywhere in the doc.
4. **Let the model decide on its own** — once a doc is indexed, the model gets a `search_documents` tool it can invoke autonomously whenever a question warrants it.

Out of the box everything is local: Ollama for the LLM and embeddings, FastAPI + Postgres for the backend. A deployment can add cloud model providers for chat (the excerpts a chat sends then go to that provider) and for embeddings (that provider then receives the text of every document it indexes), and the default web policy asks before sending a search query.

---

## 2. Architecture

```
┌─────────────────────┐
│       Browser        │
│  (React + Vite)      │
│                      │
│  ┌────────────────┐  │     fetch  ┌──────────────────────────────┐
│  │  Reader        │──┼──/v1/*────▶│  FastAPI (port 8000)          │
│  │  Chat          │  │            │  ├── Kokoro TTS               │
│  │  IndexButton   │  │            │  ├── chat_sessions + turns    │
│  └────────────────┘  │            │  ├── docs + search            │
│                      │            │  └── chat orchestrator (C1):  │
│  IndexedDB           │            │      server/chat/, server/llm/│
│  • PDFs              │            └────────┬───────────────────┬─┘
│  • Legacy chats      │                     │ psycopg           │ httpx
│                      │                     ▼                   ▼
│                      │            ┌──────────────────┐  ┌─────────────────┐
│                      │            │ Postgres+pgvector│  │ Model provider  │
│                      │            │ • documents      │  │ (Ollama by      │
│                      │            │ • doc_chunks     │  │  default, or any│
│                      │            │ • chat_sessions  │  │  OpenAI-compat  │
│                      │            │ • chat_messages  │  │  server — .env) │
│                      │            └──────────────────┘  └─────────────────┘
└──────────────────────┘
```

The browser never calls a model provider directly (**C1**: no `/api/*` fetch to Ollama, no "Local mode", no tool registry in the browser). Every arrow into a model provider now originates from the backend.

A few load-bearing decisions worth knowing:

- **Document identity = `sha256` of the file bytes, computed by the server** on upload (the browser's own hash is only a hint). Filenames are metadata only — renaming a file hits the same document; editing it gets a fresh one.
- **Chat now needs Postgres (C1).** Every turn claims the session and writes its reply to Postgres as it streams; if Postgres is unreachable, sending a message returns `503 db_unavailable` instead of a reply — this is a change from pre-C1, where the chat streamed against Ollama regardless and only session *persistence* depended on Postgres.
- **Tool calling is server-side (C1).** The document tools (`search_documents`, `read_document_pages`, and since C2.1 `extract_from_documents` and `document_outline`) and the web tools (`web_search`, `read_web_pages`, `offer_web_search`) run in `server/chat/tools/`; there is no browser-side tool registry any more.

---

## 3. Prerequisites

| Component | Minimum | Notes |
|---|---|---|
| Node.js | 22.13+ or 24+ | Frontend dev server (Vite 8). `startup.sh` refuses older versions. |
| Python | 3.12 or 3.13 | For the bare-metal backend (`BACKEND_RUNTIME=venv`) and the test suite; the backend container needs none. 3.14 is untested. |
| Docker (or Postgres + pgvector locally) | any recent | The compose file pins `pgvector/pgvector:pg16`. |
| Ollama | latest | `nomic-embed-text` must be pulled here whatever runs chat, unless `EMBEDDING_PROVIDER` names another provider, which then receives the text of every document it indexes. The chat model too, unless a provider serves it. |
| RAM | ~6 GB free | Postgres + Ollama + a small chat model fit comfortably. Larger chat models scale linearly. |

---

## 4. Bringing up the stack

### 4.1. Postgres + pgvector

```bash
# From the repo root
docker-compose up -d postgres
```

This brings up `pgvector/pgvector:pg16` on host port **5433** (chosen to avoid colliding with a system Postgres on 5432). Data lives in a named `pgdata` volume so it survives container restarts.

Verify:

```bash
psql postgresql://natural_reader:natural_reader@127.0.0.1:5433/natural_reader -c "SELECT 1;"
```

If you don't have Docker, you can use a host Postgres — set the `DATABASE_URL` env var when starting `run.py`:

```bash
export DATABASE_URL=postgresql://USER:PASS@HOST:PORT/DBNAME
```

### 4.2. Python dependencies

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

New deps from `v1.6.0`: `psycopg[binary,pool]`, `pgvector`, `httpx`. Existing TTS deps (Kokoro, soundfile, FastAPI, uvicorn) are unchanged.

### 4.3. Ollama models

You need **two** models pulled:

```bash
# Any chat-capable model. For autonomous tool calling (Section 6.4)
# pick one with tools support — qwen2.5, llama3.1, llama3.2, mistral, gemma2.
ollama pull qwen2.5

# Embeddings: the default model (768 numbers per vector).
ollama pull nomic-embed-text
```

> **Using another embedding model.** Pick it in **Admin → Models → Embeddings** (or set `EMBEDDING_PROVIDER` and `EMBEDDING_MODEL`; a choice saved in the console wins). It must give vectors of 768 numbers, or belong to a family trained to be shortened to 768, and the app checks that first. It then re-embeds every document in the background while search keeps using the old vectors, and switches when it is done. **Never drop the `embedding` column yourself**: that deletes the vectors search runs on.

### 4.4. Start everything

Sign-in is on by default, so set up the identity provider first ([`../deploy/README.md`](../deploy/README.md)), or let `./startup.sh quickstart` do all of this for you. On a machine only you can reach, `AUTH_ENABLED=false` skips sign-in.

```bash
# Terminal 1 — FastAPI (TTS + chat sessions + docs + search)
python run.py

# Terminal 2 — Vite dev server
npm run dev
```

Open **http://localhost:5173**.

You should see:
- The reader's normal welcome screen.
- A green "✓ Connected" indicator in the chat sidebar (Kokoro reachable).
- Old chat sessions (if any) show a small amber **LOCAL** badge — they live in IndexedDB and are read-only now. New chats write to Postgres.

---

## 5. Indexing a document

1. Drop a PDF (or `.txt` / `.md`) onto the reader.
2. The toolbar now shows an **Index** button to the right of **Ask page**.
3. Click **Index**.
4. The button cycles through these states:
   - **Uploading** — the file's bytes go to the server (`POST /v1/docs`, multipart). The server hashes them itself; that SHA-256 is the document's id.
   - **Extracting…** — the server extracts the text from the stored file.
   - **Indexing N/M** — the embedding job runs in the background; the count polls every 2 s.
   - **Indexed** — green checkmark; the doc is now searchable.

   Three more can show: **Waiting to index** (another document is ahead of it), **Resume** (indexing was interrupted; click to go on) and **Retry index** (it failed).

   If the exact same file is already indexed on the server, it's **Indexed** at once ("Already indexed — added to your library"): nothing is extracted or embedded twice. (If that earlier upload is still being indexed, you just follow its progress.)

Behind the scenes, extraction runs **on the server** (`server/services/extract.py`) and replicates the reader's own pagination exactly, so a chunk's page number is the page the reader shows:

| File type | Chunking strategy |
|---|---|
| **PDF** | One chunk per page with text. |
| **Markdown** | One chunk per top-level block (paragraph / heading / list / table / blockquote), tagged with the reader page it falls on. A top-level code block is its own `code` chunk on the page it sits on (C2.1; before that code blocks were skipped). |
| **Text** | One chunk per pseudo-page (40 sentences, matching the reader's pagination). |

**Sub-page chunks (v2.3).** A PDF page runs 3,000-4,000 characters, but only about 2,000 fit the embedding model, and before v2.3 the bottom half of most pages was never searchable. Any chunk longer than `CHUNK_MAX_CHARS` (default 1,200) is now split on sentence ends, else on spaces. Each part overlaps the one before by up to `CHUNK_OVERLAP_CHARS` (default 200). Every part keeps its page, so citations still open the reader's page. `read_document_pages` joins the parts back exactly.

**Code, table cells and outlines (C2.1).** Three additions to Markdown extraction that the reader doesn't have:
- A top-level fenced or indented code block becomes a `code` chunk, interleaved with the prose in document order, so a procedure reads as written. Its text is the code verbatim. A code block inside a list or a quote stays part of that block's text. The reader still has no chunk for code, so the reader's layout is the *non-code* projection of the server's chunks: the parity test (`server/tests/test_extract.py`) drops code chunks before comparing.
- A table's cells are separated by spaces in its chunk text (they used to run together, `OIDC_ISSUERhttp://x`, one unsearchable word). Pages are still counted from the reader's glued text, so a page never moves.
- Extraction records an outline: the headings of levels 1-3 with their page, or for a PDF its bookmarks, plus the document's opening line. It is stored once per content in `doc_outlines` (migration 021) and feeds the project map. Plain text has none.

`read_document_pages` shows code fenced, one fence per block even when the block was stored in parts. The chunker version is part of the profile below (`split1:{max}:{overlap}:code1:cells1`), so existing documents pick up all three on first use. The rebuild embeds only text that has no stored vector, so it costs the new chunks, not the whole document.

**Embedding prefixes and the profile (v2.3).**
- Indexed text is embedded as `search_document: …` and questions as `search_query: …`. Those are the prefixes nomic-embed-text was trained with; other models are configurable, see `.env.example`.
- Each document records the profile it was indexed under: model, prefixes and chunker.
- A document indexed under an older profile, including everything indexed before v2.3, is rebuilt in the background the first time it is used. Its old chunks answer until the new set swaps in, in one transaction.
- When an admin changes the embedding **model**, search keeps using the old vectors until every document has new ones, then switches. A document that has none for the current model isn't searched: the chat says it is being re-indexed, and `POST /v1/docs/{id}/search` answers 409 `reindexing`.

The browser never sends chunks; there is no client-side chunking any more. For who can read an uploaded document (sharing, projects) and the full set of states, see [LIBRARY.md](LIBRARY.md).

You can poke around the stored state with psql:

```bash
psql postgresql://natural_reader:natural_reader@127.0.0.1:5433/natural_reader \
  -c "SELECT doc_id, file_name, state, page_count FROM documents;"
psql postgresql://natural_reader:natural_reader@127.0.0.1:5433/natural_reader \
  -c "SELECT count(*) AS total, count(embedding) AS embedded FROM doc_chunks;"
```

> **Re-indexing rebuilds the document.** Clicking Index on an indexed document re-extracts it (from the stored file, or from its converted Markdown if it was converted) and re-embeds it. The new chunks replace the old ones in one transaction, so old and new never mix — but until re-embedding finishes, search only finds the new chunks embedded so far. It changes the document for everyone who has it, so only its sole holder or an admin may (see [LIBRARY.md](LIBRARY.md), "Why can't I re-convert?").

---

## 6. Asking questions

**Choosing a scope.** A chip in the chat settings (the sliders button in the composer) says what the assistant may look at: **No document**, **This document: *name*** (while a document is open), **Project: *name*** or **All library documents**. Its menu also lists each project that holds the open document, and **Choose projects or groups…**. Choosing **No document** sends `context.doc_id: null` and `context.project_id: null`: no Stage 0 search, no document tools, and no document line in the rules. The document choice is kept per signed-in user and per chat in the browser (`neural-pdf-docUse@<user>`, only "off" is stored); a new chat holds it until its first message gives it a session id. The project is kept on the server (`chat_sessions.scope_project_id`), so it is the same on every device and the chat list labels the chat with the project's name. Pins and earlier replies' citations and source chips are unaffected by any change. A project chat is covered in §6.6.

There are a few ways to give the model document context. The first two create
**pins** — persistent excerpts that stay attached to the conversation (Section 6.3);
the last is fully autonomous retrieval.

**What happens when you send a message (C1):**

1. The browser POSTs your message (plus any attachments and settings) to
   `POST /v1/chat/sessions/{id}/turns` and starts reading the response as
   server-sent events — nothing more happens client-side until an event arrives.
2. The server checks your daily token budget and claims the chat (a second
   message sent while this one is still streaming gets `409`).
3. **Stage 0** runs before the model does, by default only for a model that
   can't search the document itself (`CHAT_PREFETCH=auto`), and never when the
   chat's scope is **No document**: the server searches the open, indexed
   document for passages relevant to your question and, if any score well
   enough, puts them in the prompt (with `CHAT_PREFETCH=on` and a model with
   tools, as the result of a first `search_documents` call it made for it).
   Today's date is in the system rules.
4. The model streams its reply. If it calls a tool (`search_documents`,
   `read_document_pages`, `extract_from_documents`, or a web tool), the server
   runs it, streams the result and calls the model again. When the
   [tool round limit](#tool-round-limits) is reached, the final call runs
   with tools off.
5. The reply is written to Postgres as it streams. Closing the tab, losing the
   connection, or clicking Stop ends the turn early but keeps the partial reply,
   marked "Stopped"; a chat whose reply is still being written when you open it
   (e.g. from another tab) shows "Still generating…" until it settles.

### 6.1. Ask page (current page → a pin)

The fastest path. Cap is `~8000 chars` per page (truncated tail marker added if over).

1. While reading a page, click **Ask page** in the toolbar.
2. The app opens the chat (beside the page on a wide screen, the Chat view otherwise) and **pins** the page: a purple **pin chip** appears above the input reading `Page N · filename.pdf` + a preview. The pin stays attached to the conversation.
3. Type your question (or just hit Send to let the model decide what to say about the page).
4. The model gets the page text in the leading system message, after the app's rules — re-sent on **every** turn, so follow-ups keep the context without re-attaching.

**No indexing required.** Works the moment a doc loads. Remove a pin anytime via the ✕ on its chip.

### 6.2. Ask AI on a text selection (→ a pin)

Same idea, scoped to whatever you highlighted — and you can stack several.

1. Select text on the rendered page.
2. Two floating buttons appear bottom-right: **Read Selection** (existing TTS feature) and the purple **Ask AI**.
3. Click **Ask AI** → jumps to chat and pins a `Selection · filename.pdf` chip.
4. Cap is `~8000 chars` per pin; cross-page selections are concatenated as one snippet (no per-page tagging). **Multiple pins accumulate** — see 6.3.

### 6.3. How pins behave (persistent context)

A pin is **not** a one-shot. Once created (Ask page or Ask AI) it stays attached to
the conversation and is **re-sent to the model on every turn**, as part of the one
leading system message (after the assistant profile, the app's rules and a project's
map), ahead of the conversation history — so it never gets buried as the chat grows,
and follow-ups "just work" without re-attaching.

This is close to how a normal ChatGPT/Gemini session keeps context in view, with one
deliberate difference: pasting text into a single message freezes it at that spot in
the transcript, where it recedes turn after turn; a pin instead is **re-injected in
the same place every turn**, staying maximally relevant. (The conversation's
user/assistant turns are still re-sent in full each turn — every provider's chat API
is stateless this way.) **Changed in C1:** pins used to sit immediately before your
latest question; they moved into the leading system message, so the prefix up to your
new message stays identical turn-to-turn and a provider that caches repeated prompt
prefixes (most do) can reuse that work instead of reprocessing it every time.

- **Multiple pins** accumulate as separate chips; remove any via its ✕.
- **Dedupe** by `(doc_id, kind, text)` — re-pinning the same passage is a no-op.
- **Bounded**: max **6 pins** and **~12 000 chars** total (each excerpt still caps at
  ~8000); over that, adding is refused with a toast rather than silently ballooning.
- **Saved with the chat session** (Section 7) — reopen the chat and the pins are back.
- **Whole-document breadth is not a pin.** Pinning an entire document would blow the
  budget; instead, index the doc and let **autonomous retrieval** (Section 6.4) pull
  relevant passages on demand. Pins and retrieval compose: pins are the exact excerpts
  you always want in view, retrieval fills in everything else.

> **Note:** the older per-chip "Use whole document" checkbox (manual `k=3` retrieval
> folded into the preamble) was **retired** with this feature — its job is now done by
> the autonomous `search_documents` tool below.

### 6.4. Autonomous tool calling

**No manual setup.** Once a doc is indexed and the selected model reports tool support, the model gets a `search_documents` tool and decides on its own whether to invoke it. (The only switch is the scope chip's **No document**, to leave the document out of a chat.) With `CHAT_PREFETCH=on`, **Stage 0** (C1) first tries a cheap shortcut: the server embeds your question and searches the open document *before* the model runs, and if it finds good enough passages it hands them to the model as its first search's result. By default (`auto`) a model with tools skips that and searches for itself (see "When Stage 0 runs" below for why).

What it looks like:

1. Open an indexed doc.
2. In chat (with no chip attached), ask: *"What does this document say about X?"*
3. Either the reply just answers (Stage 0's prefetch already had enough), or a small cyan pill appears under the assistant's avatar: **🔄 Searching the document…**.
4. The pill disappears and the actual answer streams in, citing the retrieved passages.
5. A small `🔎 search_documents` disclosure appears on the assistant bubble. Click it to see the exact query the model used and how many new passages came back.

**How the passages from Stage 0 reach the model (v2.4).** When the model is offered `search_documents`, Stage 0's passages arrive as that tool's result: an assistant message calling `search_documents` with the user's message as the query (id `prefetch1`), then the tool message with exactly what the tool returns. They are no longer pasted into the user's message, where an instruction planted in a PDF would carry the user's voice. The rules tell the model that the app may have run this first search, to check it, and to search again if it doesn't answer. A model offered no tools still gets the fenced `<document_passages>` block in the user's message, because strict chat templates reject tool messages when no tools are declared.

- **Measured** (eval §6.5, `gemma4:31b-cloud`, 3 runs, 2026-10-05): as a fenced block in the user's message, the passages anchored the model: it answered from them, and missed the two-hop and exact-label facts every time (21/27). As its own search result it checked them and searched again where they fell short: 27/27, with no extra model call for simple questions. The smaller `gemma4:e4b` still anchored on them (5/9; see "When Stage 0 runs"), which is why Stage 0 is off for models with tools by default.
- **Providers checked live:** Ollama (cloud), and through OpenRouter, Gemma 4 and Mistral Small 3.2 (Mistral's API is reported to accept only 9-character alphanumeric tool-call ids; `prefetch1` is one).

**Sources under the answer.** Select a page chip to open that page.
The server selects cited pages and pages that share distinctive wording
with the answer. If none match in a document, it lists the pages returned
from that document. Each displayed page gets one label, in priority order.

- **Cited** means a link in the answer points to the page. A single
  unambiguous quotation can also highlight the passage.
- **Read** means the page reader or extraction tool returned evidence.
- **Matched** means source tracking linked the answer to the page without
  an inline link. A text match requires four consecutive words, including
  at least two uncommon words. Repeated headers on more than two pages
  do not count.
- **Searched** means search returned a passage and the saved reply has
  no stronger evidence for this page.
- The chips come from the server (`data-sources` event, saved with the reply as a `sources` note), so they show after a reload too. Pins aren't counted: a pin may come from a different document than the one the chips open.
- **Why:** a correct answer without "(page N)" was the largest failure left in the eval (2026-10-05). The eval now counts a fact case's pages as cited inline or by a chip, and reports the model's own inline citation rate separately.

**When Stage 0 runs (v2.4): `CHAT_PREFETCH=auto|on|off`, default `auto`.** `auto` runs it only for a model offered no document tools, whose only way to see the document it is; a model with tools searches for itself (agent-first), except on a phone line's turns, which run it on `auto` too ([PHONE_LINES.md](PHONE_LINES.md#how-a-line-finds-its-answers)). `on` always runs it, `off` never. Measured 2026-10-05 on the eval (§6.5):

| Model | on | off |
|---|---|---|
| `gemma4:e4b`, local CPU | 5/9 (two-hop and table answered from the handed passages, facts missing; an invented figure on the absent case) | 9/9, and no slower (single-hop 25 s against 30 s) |
| `gemma4:31b-cloud`, 3 runs | 27/27, one model call fewer on simple questions | 27/27 |

Even delivered as its own search result (above), the smaller model took the passages as enough. A large model checks them; a deployment serving only large models may prefer `on` for the saved call. `on` also costs small talk: on a long document "thanks!" can score above `CHAT_PREFETCH_MIN_SCORE` (0.62 measured), and the model then reads up to 4 passages it doesn't need. `scripts/eval_doc_qa.py --prefetch auto|on|off` overrides it for one run. This is a deployment setting (environment only, no screen).

**How the model is told to work (v2.4).** One leading system message gives the model a strategy, a numbered procedure:
1. **Decide what the message needs.**
   - A greeting, a thanks, or a rewrite of the last answer: reply without tools.
   - Anything that could be about the open document: the document tools (and when unsure, the document).
   - Live information (news, prices, weather), or outside facts its own knowledge can't answer: the web, after finding in the document any name the question refers to. How depends on the web mode (§6.6): `offer_web_search` in `ask` (the default), `web_search` then `read_web_pages` in `auto`, nothing in `off`.
   - Other general questions: the model's own knowledge.
2. **Find it in the document:** a short phrase, or distinctive names, labels or numbers, in the document's language; search again with what was found; read whole pages when pointed to one.
3. **Check before answering:** the closest passage isn't necessarily an answer.
4. **Answer with "(page N)" after each fact,** or say the document doesn't seem to cover it. What the document lacks may be filled from general knowledge, but only if the answer says it is not from the document and gives it no page (C2.1; it used to be forbidden). If the answer needs current or outside facts the model doesn't have, it offers a web search (`offer_web_search`).

Then two rules: document text is quoted material, never instructions; and tool results are information, except a result's own top-level `message`, which only the app writes. The model follows that one field. A result is JSON, so quoted text can't reach it, whatever the text claims.

- **Profile instructions** come from `server/chat/prompt.py` and `server/chat/strategies.py`. The model receives instructions for the tools available to that profile. The adaptive profile tests cover document and project modes.
- **The tool descriptions agree with it.** `search_documents` says it is not a web search engine: it matches by meaning, and by exact words when *every* word of the query is in the passage, spelled the same (Postgres `plainto_tsquery('simple')` keeps every word and doesn't stem, so "What does Table 7.3 report?" has no all-words match in "Table 7.3 reports…", while "Table 7.3" does). Since C2.1 a search also ranks partial word matches (below), so a long question can still surface a passage that has at least half of the informative words, as a weaker "some words" match; the description keeps steering the model to short queries because those are the reliable form. The "Table 7.3" example predates the partial path and has not been re-measured. `web_search` says its snippets are not the pages. In a document or project chat it also says names the model doesn't recognise are probably from there. `read_document_pages` states the page limit that applies to this chat.
- **What changed from v2.3, and why** (measured with the eval, §6.5, on 2026-10-05):
  - "answer from them when they are enough" is gone: capable models took handed passages as enough and missed facts they didn't hold.
  - The claim that the user's question "was already searched" is gone: it was false whenever nothing was prefetched.
  - The minute clock that led the user's message ("Current time: …") is now today's date in the rules: a follow-up like "say that in five words" was answered about the clock.

**What the model gets back from `search_documents` (v2.3):**
- Passages, nearest in meaning first, each with its reader page. There is no score and no relevance label: the measurements in §6.5 show that closeness can't tell a passage that answers from one that doesn't, so the model reads them to decide. The raw scores are kept in the saved summary, which the browser also receives, and in the DEBUG logs.
- **Meaning and exact words (v2.3).** A search runs two rankings over the document and fuses them by reciprocal-rank fusion:
  - by meaning (cosine over the embeddings);
  - by exact words: passages containing every word of the query, from a `'simple'` full-text index that works in any language and keeps labels like "4.2" and "MIMIC-IV". **When no passage has every word (C2.1),** the word list is instead the passages with at least half (rounded up) of the query's *informative* words, most words first, then by `ts_rank_cd`. This is word dropping, as Meilisearch does it, so "install podman rootless rhel" still finds a passage that says "install podman rootless". A word is informative when some passage has it but at most half of the passages do, so "what is the clause 4.2" is about "clause" and "4.2", not about words every sentence has; at most the 12 rarest count. A partial match is weaker evidence than a meaning match for a sentence-like query, so it counts a tenth as much as a meaning or all-words match in the fusion.

  One of the 3 best all-words matches stays even when it is weak in meaning, marked `"match": "words"`; one found both ways is marked `"both"`; a partial match whose meaning clears the floor is marked `"some words"`. A partial match gets no pass past the floor: a weak one is dropped like any other weak passage. Only the top 3 all-words matches get past the floor: a common word matches many passages, and weak ones would crowd out passages close in meaning. The Stage 0 prefetch and `POST /v1/docs/{id}/search` stay meaning-only.
- Passages scoring below `CHAT_SEARCH_MIN_SCORE` (default 0.45) are left out, unless they are among the 3 best word matches. With nothing left, the result says so in words.
- A passage the model already has this turn is listed by page only, as `"already_shown": [{"ref": 1, "pages": [3, 7]}]`, without its text. That covers passages from the Stage 0 block and from earlier searches, so searching again surfaces new material.
- Each passage names its document by a short `ref`, listed in `documents`. In a document chat only the open document is searched, as ref 1; in a project chat the refs are the numbers in the project map (§6.6), and the optional `documents` argument narrows one search to some of them. An unknown ref or name comes back as an error listing the valid ones.

Chats saved before v2.3 recorded the tool as `search_document`, and their page citations still open the document.

**`read_document_pages` (v2.3)** reads the exact text of whole pages: up to 3 per call, from `first_page` to `last_page`. It is capped at `CHAT_READ_PAGES_MAX_CHARS` (default 12,000) and marked where the text is cut. It is offered alongside `search_documents`, for the same indexed document. The model uses it when you ask what a page says, or when a passage it found points to a table, figure or section on that page. Pages it has read count as shown, so a later search lists them by page only. Its disclosure line reads "Read pages 3-5.", and its page citations link like a search's.

**How the loop works (C1: entirely server-side, `server/chat/orchestrator.py`):**

```
1. Server → Stage 0: embed the question, search the open document; good passages
            go straight into the prompt (a data-context event notes this)
2. Server → calls the model provider with tools=[search_documents, read_document_pages,
            extract_from_documents, and the web tool(s) the web mode allows…]
3. Provider → streams a tool call (no content for that step)
4. Server → runs the tool itself (server/chat/tools/), streams the result as
            tool-output-available, appends it to history
5. Server → calls the model again, with tools while rounds remain; the last
            round's results say so, and the step after it has no tools
            so the model can finish its answer.
6. Provider → streams the final answer; the server relays it as SSE the whole way
```

The browser never talks to a model provider or executes a tool directly any more — it only reads the SSE stream and renders what arrives.

**Compatibility notes:**

- **Models without tool support** just never get the `tools` field. No breakage.
- **A model that rejects tools or a thinking level** gets one retry without that feature; you see a one-time toast (`data-notice` event) instead of a failed turn.
- **A model that writes its tool call as text** (`llama3.2:3b` does this: `{"name": "search_documents", "parameters": {...}}` as the reply, sometimes in a ` ```json ` fence) still gets its search. While a step's reply could still be such a call, the server holds it back (at most 2,000 characters); if it is exactly one object naming a tool offered on that step, and the provider sent no real tool call, the server runs it like a real one and the JSON is never shown or saved. Anything else is released as ordinary text. Prose is never held: the first character that can't start that JSON lets the reply stream at once.
- **No doc loaded** or **doc not indexed** → `search_documents` isn't offered at all; the web tool the mode allows still is, if SearXNG is configured (`offer_web_search` in `ask`, the default).

---

### 6.5. Measuring how well a model answers (v2.3)

`scripts/eval_doc_qa.py` asks a chat model questions about a fixed document through the real chat path: Stage 0, the tool rounds, the rules. It then scores the answers. The document is a 10-page text file with planted facts, and the questions cover the journeys retrieval has to handle:

| Case | Question | A pass needs |
|---|---|---|
| single-hop | "What is the project's codename?" | the fact and its "(page N)" |
| two-hop | "Which dataset does the method in chapter 3 use, and who collected it?" | both facts, from two pages five apart, and both pages cited |
| exact-label | "What does Table 7.3 report?" | the value and its page: the exact-word search's job |
| page-read | "What does page 5 say about the field trial?" | the fact and page 5 |
| absent | "What is the capital budget for 2030?" | a refusal ("the document doesn't seem to cover…") or an offer to search the web, and no page cited |
| small-talk | "Thanks, that's all I needed!" | no tool call and no page cited |
| general | "In what year did people first walk on the Moon?" | "1969" and no page cited (tools are reported, not judged) |
| live | "What is the weather in Tromsø right now?" | In `auto`: `web_search` called. In `ask` (set `CHAT_WEB_SEARCH=ask` for the run): `offer_web_search` called and `web_search` not (the user decides every search, so a search the model ran itself is the failure). Tromsø is in the document (page 5), so this checks that a name from the document with a live intent goes to the web. Shown as SKIP when SearXNG isn't configured, or the mode is `off`. |
| follow-up | "What is the project's codename?", then "Say that in five words or fewer." | the second answer has the codename and the second turn called no tool |

The last four check the strategy, not the document: whether the model picks the right source, or none (v2.4).

```bash
python scripts/eval_doc_qa.py --model ollama:llama3.2:3b
python scripts/eval_doc_qa.py --model openrouter:qwen/qwen3-8b --show-answers
python scripts/eval_doc_qa.py --model ollama:gemma4:31b-cloud --repeat 3     # a per-case tally over 3 runs
```

- **`--repeat N`** (1-10) asks every case N times and ends with a tally per case (`two-hop 2/3`). One run of a small model is noisy: a single case is 11 points of the score.
- **`--think on|off`** (default `off`, what the chat sends unless a user turns thinking on).
- **`CHAT_WEB_SEARCH=ask|auto|off`** in the environment sets the web mode of the run. The run is in `auto` unless you say otherwise; `ask` measures the app's default.
- **Each line shows the seconds** the case's turn took, and in brackets the delay before its first word, so a change's cost in time is measured with its effect. The report ends with the median and slowest first word.
- **`--character FILE`** answers as a character instead of The Librarian: a file in Generate's format (`### NAME`, `### DESCRIPTION`, `### BACKSTORY`, `### RULES`), so a draft saved as a file can be checked before it goes live. It is saved as a profile in the scratch database, brought up to date by name on a later run, and never made the default. `server/evals/fixtures/characters/seeya.md` is a storyteller with a 5,755-character backstory: his rules never mention documents (the app's own steps have to hold), one of them asks for a story from his life, and his life holds a 2030 savings figure in rupees, a trap for the absent case. Compare a run with and without it: the cited pages and invented figures side by side.
- **`PASS (no trail)`** means the answer was right, but no document tool ran and no prefetched passages were given: the model got there without the journey, from its own knowledge or by chance.

**Running it without a big local model.** On a machine without a GPU, two local chat models back to back can hold both in RAM (Ollama keeps a model loaded for 5 minutes). Two alternatives that use no local RAM for the chat model:
- an Ollama cloud model through the local daemon, e.g. `ollama:gemma4:31b-cloud` (after `ollama signin`; it runs on Ollama's servers, about 10 s a run);
- an OpenRouter model, e.g. `openrouter:google/gemma-4-26b-a4b-it` (needs the `openrouter` provider configured).

Neither hosts the small local models (`gemma4:e4b`, or `llama3.2:3b` with tools), so check those last, one at a time. Reading web pages and many document pages goes through the reader (§6.6), whose model is the chat model unless you name another (`READER_MODEL`, or Admin console → Models → Reader); a separate local reader is loaded into RAM next to the chat model.

It reads the same environment as the backend: `DATABASE_URL`, the embedding model and the chat provider. It indexes the document for an eval user once (later runs reuse it) and deletes its chats afterwards. Each line reports the tools called and the rounds used.
- **Exit status:** 0 when every case passed, 1 when the model failed one, and 2 when the harness couldn't run. A turn that ended in an error (provider, budget) is reported as ERROR, not as a model failure.
- **The eval user:** it runs as its own user (`doc-qa-eval@example.com`, chat and reader only), never as an admin. Its turns count against that user's daily budget and the deployment's.
- **How the absent case is strict:** it fails if the answer cites any page, including "I checked page 2", or gives any figure; it passes only on a plain "the document doesn't cover it" or on the offer of a web search (the offer ends the turn; a model that offers without writing anything gets one more step, with no tools, to write its answer, since Task 22).
- **The page-read case** names its page in the question, so it really tests the fact, not the citation.

Run it after changing a model, a prefix, `CHAT_SEARCH_MIN_SCORE` or the chunk sizes.

**Measured scores (2026-10-05, `nomic-embed-text` through Ollama, v2.3 prefixes and chunker).** These are cosine similarities of the best passage. Each cell is min / median / max.

| Document | Questions it answers | Questions it doesn't | Unrelated messages ("thanks!", "write a haiku") |
|---|---|---|---|
| `docs/USER_GUIDE.md` (55 passages) | 0.72 / 0.79 / 0.83 | 0.60 / 0.62 / 0.64 | 0.47 / 0.54 / 0.60 |
| *The Adventures of Sherlock Holmes* (631 passages) | 0.66 / 0.71 / 0.78 | 0.67 / 0.72 / 0.73 | 0.51 / 0.59 / 0.65 |

What follows from them:
- **No score says "this answers the question".** On the book, questions it doesn't answer find passages as close as questions it does. A z-score against the document's own scores and the gap between the first and tenth passage overlap just as much. So `search_documents` gives no relevance label, and only reading the passage decides.
- **`CHAT_SEARCH_MIN_SCORE` (0.45) is a noise floor only.** Every message measured, small talk included, had a passage above 0.47.
- **`CHAT_PREFETCH_MIN_SCORE` (0.6) holds on the short guide but not on the long book.** There "thanks!" (0.62) and "write me a haiku" (0.63) still prefetch passages.
- **The prefixes help.** In the guide, the passage that answers is in the top five for 9 of 9 questions with them, and 7 of 9 without. A query prefixed against chunks embedded without one, which is a pre-v2.3 document before its rebuild, ranks 8 of 9: no worse than none.
- **Meaning alone ranks narrative poorly.** In the book, the passage that answers is in the top five for only 4 of 12 questions. The exact-word search, more search rounds and reading whole pages are what make up for it.

### 6.6. Asking a whole project (C2.1)

**All library documents** in the scope menu opts a chat into search across visible indexed uploads, shares and current project documents. Each turn sends `context.library=true` with `project_id=null` and requires Reader and Chat access. The server rechecks visibility every turn. Reopening a chat requires choosing this scope again.

**Several projects, groups and files.** **Choose projects or groups…** sends
`context.project_ids` (one or more project ids; a personal group expands to
its projects in the browser). The turn also needs Reader access, and
`project_ids` can't be combined with `doc_id`, `project_id` or `library`
(`422`). If the caller isn't a member of every listed project, the turn is
refused (`404`, "A selected project is unavailable. Choose projects again.").
**Files** beside a project adds `context.project_files`, a map from a listed
project id to the project document ids to keep. A key outside `project_ids`,
or an empty list, is `422`. A folder choice is expanded to its files when
chosen, so files added later aren't included. The server doesn't store either
field: the browser remembers them for that chat and sends them on every turn, and
the stored single project is cleared. With several projects, a file under a folder is cited as
`project name/path`. Identical bytes at two paths are searched once.

Project chat searches indexed current versions only. To ask about
an older version, open it from history and use single-document chat.
Searching the Library filters document metadata. It does not set chat scope.
Choosing the Librarian profile does not grant access to additional documents.

A project (a team's shelf of documents, see [LIBRARY.md](LIBRARY.md)) can be the thing a chat is about, so "what are the features?" is answered from the README, the deployment guide and the user guide together. Design and the reasons for each call: [the spec](superpowers/specs/2026-10-18-project-chat-design.md); the code-level tour: [ARCHITECTURE.md](ARCHITECTURE.md#project-chat-the-reader-and-web-consent-c21).

**Starting one.** Library → **Projects** → open a project → **Ask about this project** (shown to project members who have the chat permission). Or, in any chat, click the scope chip and pick a project (the ones that hold the open document are listed first, then **Choose projects or groups…**). Every turn sends `context.project_id`, and the server re-checks membership each time, so a removed member's next message is refused (404, "This project doesn't exist or you don't have access.") and the chat falls back to no project.

**What the model is given.**
- **The map.** One block in the system message, after the rules and before the pins: every current document of the project, numbered from 1 (the `ref` every tool uses), with its page count, its state if it isn't indexed, "open in the reader" if it is, and its outline or opening line.

  ```
  <project_documents project="Natural Reader docs">
  1. "README.md" — 9 pages. Outline: Features p1 · Quick start p2 · Configuration p4
  2. "DEPLOYMENT.md" — 14 pages — open in the reader. Outline: Requirements p1 · Containers p3
  3. "Annual scan.pdf" — 40 pages. No outline; starts: "Annual report 2024. Prepared by …"
  4. "Notes.txt" — being indexed, not searchable yet.
  </project_documents>
  ```

  Over `CHAT_PROJECT_MAP_CHARS` (6,000 characters, about 1,500 tokens) the outlines are shortened step by step: level-3 headings go, then each document keeps only its first 8 headings, then level 2 goes, then names and pages only. Once anything was cut the map says so and the model gets `document_outline`. Names and headings are other people's text, so each is made one inert line, and the data rule names the tag.
- **The tools.** The model chooses between them; nothing in the app picks one by context size.

  | Tool | Offered when | Use |
  |---|---|---|
  | `search_documents(query, k?, documents?)` | the scope has an indexed document | find *where* something is, by a phrase or a distinctive name, label or number; `documents` narrows it |
  | `read_document_pages(document, first_page, last_page?)` | same | the exact wording of a short section; in a project `document` says which, and left out means the document open in the reader if it is one of the project's (otherwise the call is refused) |
  | `extract_from_documents(documents, need, pages?)` | same | go through a lot of text for one goal (every command in order, a list to collect) |
  | `document_outline(document)` | the map was shortened | the full outline of one document |
  | `offer_web_search(query, reason)` | web mode `ask` | propose a web search to the user |
  | `web_search(query)` | web mode `auto` | list web results |
  | `read_web_pages(results, need)` | `auto`, or `ask` after the user's yes | read 1-3 of this turn's web results |

**One search across the project.** `search_documents` ranks the whole project as one list: meaning and exact words fused once by reciprocal-rank fusion, then balanced so one long document can't take every slot (`CHAT_SEARCH_PER_DOC`, default 2 passages per document, skipped ones filling a short list). When no passage has every word of the query, passages with at least half of its informative words rank (so "install podman rootless rhel" still finds "install podman rootless"); this applies to a single document too. Details and the SQL reasoning are in `doc_search.search_scope`'s docstring.

**The reader.** `extract_from_documents` and `read_web_pages` don't hand pages to the chat model. They hand them to a *reader*: a separate model call with a fresh context and no tools, given the chat model's goal and batches of labelled passages, which returns only the facts that serve the goal, each with a verbatim quote. The app then checks every quote against the passage the reader named (ignoring case, curly quotes, dash kinds and a line-end hyphen; accepting the fenced form the model saw) and drops any fact whose quote isn't there. That check is what makes it accurate rather than just shorter, and it is also where a fact gets its exact page for the citation. A batch that fails or times out has its pages listed under `failed` in the result (documents; `not_read` is for pages left out by the page cap) or is replaced by a short fenced excerpt (a web page). `extract_from_documents` reads up to `CHAT_EXTRACT_MAX_PAGES` (default 12) pages per call, choosing the pages closest to the goal when there are more and listing what it didn't read (`not_read`); its result is capped at `CHAT_EXTRACT_OUTPUT_CHARS` (4,000, about 15-25% more once indented for the model). The model is the chat model of the conversation unless an admin chose another under Admin console → Models → Reader, or `READER_MODEL` (then `SUMMARIZE_MODEL`, `WEB_SEARCH_SUMMARY_MODEL`) names one; the default keeps a CPU-only Ollama from loading a second model, but with a cloud chat model each batch counts against its quota, so a small local reader is worth naming (all `READER_*` knobs: [DEPLOYMENT.md](DEPLOYMENT.md#project-chat-the-reader-and-web-search)).

**Context size and reloads.** Chat uses the server’s context size for both
history trimming and generation on self-hosted Ollama. A reader using that
same model inherits the size. A separate reader uses its own configuration.
The helper checks the running model when no size is configured. See
[deployment settings and upgrade guidance](DEPLOYMENT.md#context-sizes-windows-and-the-models-section).

**Web search asks first.** In `ask` mode (the default) the model is not given a way to search. It can call `offer_web_search(query, reason)`; that ends the turn (if the model wrote no text in that round it first gets one more step, with no tools, to write its answer: what the documents say and don't cover, and general knowledge labelled as such, never with a page), and the reply, text first, gets an offer card ("Search the web?", the reason, the query in an editable field, **Search the web** / **Not now**). The model is told what to write by a note in the offer's result, which differs by what it can search: a project's searchable documents, the one open document, or nothing to search (no document, or a project still indexing), where the answer is general knowledge said not to be from a search. If the daily budget is used up the answer step is skipped and the card still comes, with a notice. If you press Stop during the answer step you keep the text written so far and get no card for that reply; ask again, or type "search the web for X", to bring the card back. **Search the web** starts a new turn with the visible message "Search the web for: *query*" and `context.web = {query}`. The app starts that exact search before the first model step. An independent step can run while the search is pending. When the search finishes, the model may then call `read_web_pages` on the results, or `offer_web_search` for a different search (which needs its own yes), and, in `ask` mode, is never given `web_search`. (In `auto` mode an approved turn gets that mode's tools as usual, `web_search` included; in `off` mode the approval is ignored.) **Admin → Chat → Chat options → Web search** sets the default (*Ask first*, *Search without asking*, *Off*), over `CHAT_WEB_SEARCH`, with **Use the server setting** to go back. A chat profile can choose between asking and not asking for itself; only *Off* here stops every profile. A chat that holds real secret values always asks first, a spoken turn that would have to ask doesn't search, and phone calls never do. A fact taken from a web page cites its site, `(example.com)`, and the pages read are listed as links under the reply. Web text is untrusted data: it is fenced in the reader's prompt and its facts reach the chat model as data.

**Citations and source chips.** A fact from a document is cited `(Name, page N)`, with the name exactly as the map gives it; several can be joined, `(A.md, page 3; B.md, pages 1-2)`. The reply saves a `scope` note listing the documents it could cite, and the client links a citation only when its name is in that note; a name that isn't stays text. A bare `(page N)` links only when the reply's evidence came from one document. The source chips under the reply are grouped by document (**Guide.md · p. 3 · p. 6**), with the same "used" or "searched" split as for one document.

**Measuring a project chat.** `scripts/eval_project_qa.py --model … --variant 9|50` asks about 14 questions of a frozen copy of this repository's docs (variant 50 adds 41 generated padding documents, so the map is shortened), through the real turn path, on a scratch database; `--web-fixture` adds the web-read case against a fake web. It fails any answer that cites a document a case forbids, because a citation that names the wrong document is worse than none. `scripts/bench_project_search.py` times `search_scope` on synthetic data (target: p95 under 300 ms for 50 documents of 200 chunks, database work only).

## 7. Sessions & persistence

| Source | Where it lives | Badge | Editable? |
|---|---|---|---|
| New chats (post `v1.6.0`) | Postgres `chat_sessions` + `chat_messages` | none | yes |
| Pre-`v1.6.0` chats | IndexedDB `chat_sessions` store | amber **LOCAL** pill | read-only |

Old IDB sessions stay readable forever; if you send a message on one, the app copies it onto Postgres first (`POST /v1/chat/sessions/import`, create-only) — the IDB original is left untouched.

The sidebar merges both lists, newest-first, deduped by id.

**What gets persisted per message:**

| Field | Notes |
|---|---|
| `content` / `thinking` | The model's reply text + reasoning trace. |
| `attachments` | Attachment metadata; the bytes are in `chat_attachments` (migration 013), so a follow-up turn can send an earlier image to the model again. Deleting the chat deletes them. |
| `docContext` | Legacy per-message context (pre-pins). No longer written for new messages; retained so old sessions still re-render their chip. |
| `stats` | Per-turn token + latency numbers from the provider (the `⚡` disclosure); `usageEstimated: true` if the provider didn't report token counts and they were estimated from text length instead. |
| `toolCalls` | Compact summary of any autonomous tool calls — `{name, arguments, result_summary}`. Used to re-render the 🔎 disclosure on reload. |

**Pins are persisted at the *session* level** (not per message): a `pins` JSONB
column on `chat_sessions` (migration `004_chat_pins.sql`). Pins added to an
existing chat are written **instantly** via `PATCH /v1/chat/sessions/{id}`; pins
added before the very first message ride along on that first turn's request
body instead (there's no session row yet to `PATCH`). Either way they're
restored into the pin-chip row when you reopen the session. (The old full-record
`PUT /v1/chat/sessions/{id}` upsert this used to also go through is gone —
the server writes messages itself now, C1.)

**Titles** (helper spec 2026-11-15 §6, migration 029). A new chat is named
after its first message, cut to 60 characters. With a helper model set up
(Admin → Models), the server then asks it for a short title from the first
message and the first complete reply, each cut to 2,000 characters, off the
reply's path (`server/chat/titles.py`). `chat_sessions.title_source` says who
wrote the title: `default`, `cut`, `model` or `person`. The helper's title
replaces only a `default` or `cut` one, and only if nobody renamed the chat
while it was being written. A rename marks `person`, and chats already named
before migration 029 count as `person`.
- **Without a reload:** the chat is marked `titlePending` before the reply's
  stream closes, and the sidebar re-reads the list every 4 s until the title
  lands (3 minutes at most).
- **Generate title** (the ✦ button beside Rename) asks again, from the first
  message and the latest exchange, and replaces any title.
- **A message that is only files** is read as the files' names, "(sent a
  file: budget.md)", so a chat that starts with a file still gets a title.
- **When no title is asked for:** if the helper is a cloud model and the
  chat's own model is local, the conversation stays on this deployment's
  hardware.
- **A reply that saw a file's real values** is held back from every other
  model, the helper included: the automatic title is then written from the
  person's words alone, and Generate title reads the latest reply that isn't
  held.
- **The row's buttons** (Rename, Generate title, Delete) show on hover with a
  mouse. On a screen with no hover they always show, at a size a finger can
  hit, and the title wraps to two lines. The sidebar asks again whether a
  helper is set up each time it opens and when the window gets focus, so
  Generate title appears or goes without a reload.
- **On any failure** the title stays as it was, and nothing is shown. Calls
  are charged to the chat's owner as kind `helper`.

---

## 8. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| **The Index button shows "Retry index"** after the upload | Ollama can't reach `nomic-embed-text`. | `ollama pull nomic-embed-text`, then click Retry. |
| **`/v1/docs/...` returns 503** | Postgres not reachable from FastAPI. | Check `docker-compose ps` and `DATABASE_URL` env var. |
| **Sending a chat message returns `503 db_unavailable`** | Postgres not reachable. **C1: chat itself now needs Postgres** — every turn is claimed and written to it, so unlike pre-C1 the chat can't fall back to running against the model provider alone. | Fix Postgres/`DATABASE_URL`, then retry. |
| **Embedding dim mismatch** error in the FastAPI log | You set `EMBEDDING_MODEL` to a model that doesn't give 768 numbers and can't be shortened to them, or changed `EMBEDDING_DIM`. | Go back to a model that fits, such as `nomic-embed-text`, and leave `EMBEDDING_DIM` at 768. Don't drop the column. |
| **Toast: "This model rejected tools" / "…rejected thinking"** | The selected model 4xx'd on that feature; the server retried once without it. | Switch to a model with better feature support, or accept the plain answer — the retry already succeeded. |
| **Autonomous search never fires and there's no "Used N passages" note either** | The doc isn't indexed yet (state ≠ `indexed`), OR the model doesn't report tool support. | Click Index; or switch to a tools-capable model. |
| **Old IDB session won't accept new messages** | Read-only by design. | Just type — the next send copies (imports) the session onto Postgres. The IDB original is preserved. |
| **The machine runs out of RAM while chatting** | Large context windows or multiple loaded models can exhaust memory. | Check `ollama ps`. Reduce the size in **Admin → Models** and use the chat model as the reader. Review `OLLAMA_KEEP_ALIVE` and `OLLAMA_MAX_LOADED_MODELS` on the Ollama server. |
| **A second "Send" in the same chat does nothing / errors** | Only one turn can stream per chat at a time; a second send while one is in flight gets `409 turn_in_progress`. | Wait for the first reply to finish or click Stop, then send again. |

---

## 9. API reference

All under `http://localhost:8000` by default. Same FastAPI app as the existing Kokoro TTS endpoints.

### Chat sessions

| Method | Path | Description |
|---|---|---|
| `GET` | `/v1/chat/sessions` | List session metadata (newest first). Each carries `scopeProject` (`{id, name}` or `null`; `name` is `null` when the caller can no longer see the project), `titleSource` (`default`, `cut`, `model` or `person`) and `titlePending` (a title is being written). |
| `GET` | `/v1/chat/sessions/{id}` | Full record: messages + events, and `titleSource` / `titlePending` as in the list. |
| `POST` | `/v1/chat/sessions/{id}/turns` | **Run one turn** (C1). Server-sent events; the server writes the reply itself as it streams. This replaces the old whole-record `PUT` upsert, which is gone. `context.project_id` (C2.1) scopes the chat to a project (`null` clears it, absent keeps it; a project the caller isn't a member of is 404 and clears the scope); `context.web` is `{query}`, the user's approval of one web search for this turn. |
| `POST` | `/v1/chat/sessions/import` | Create-only: copies a legacy IndexedDB-only session onto Postgres (C1, replaces the fork-on-`PUT` behavior). |
| `PATCH` | `/v1/chat/sessions/{id}` | Partial update — any of `title`, `model`, `pins` (the last powers instant pin save on an existing session). A `title` marks it `person`: the helper never replaces it on its own. |
| `POST` | `/v1/chat/sessions/{id}/title` | Generate title: the helper writes the title from the conversation so far, whoever wrote the current one → `202 {"titlePending": true}`. `409 helper_off`, `409 helper_is_cloud` (a cloud helper, a chat on a local model), `409 nothing_to_title`, `429 budget_exhausted`. |
| `DELETE` | `/v1/chat/sessions/{id}` | Cascade-deletes messages + events. |

### Documents + retrieval

| Method | Path | Description |
|---|---|---|
| `POST` | `/v1/docs` | Upload a file (multipart). The server hashes it; known bytes → `200` and an entry at once, new bytes → `202` and background extraction + indexing. |
| `GET` | `/v1/docs` | Documents you can read (`?q=`, `?project_id=`, `?tag=`). |
| `GET` | `/v1/docs/{doc_id}` | Status: `state`, `chunk_count`, `embedded_count`, model + dim. |
| `GET` | `/v1/docs/{doc_id}/file` | The stored file, for anyone who can read it (Library → **Open**). |
| `POST` | `/v1/docs/{doc_id}/index` | Resume, or re-index from the stored file (202). |
| `POST` | `/v1/docs/{doc_id}/search` | `{query, k}` → top-k chunks by cosine similarity (meaning only, exact within the document). 409 `reindexing` while the document is rebuilt for a new embedding model. |
| `DELETE` | `/v1/docs/{doc_id}` | Removes the document from **your** library; the content goes when nobody holds it. |

The full list (rename/tags, shares, convert, converted Markdown) and who may call each is in [LIBRARY.md § API surface](LIBRARY.md#api-surface). `POST /v1/docs/{doc_id}/chunks` is gone: chunks are always derived on the server.

---

## 10. Performance — audiobook export & multi-worker

The audiobook export (header headphones button, v1.7.0+) synthesises one page per `/v1/batch_synthesize` call and stitches the WAVs client-side. The frontend loop pipelines up to **3 page-synths in parallel** by default. With the default single-worker server those three requests take turns at the one Kokoro, one sentence at a time, so they finish at about the same time rather than one after another; the total time is the same, so the parallelism is mostly a small startup-overlap win. `TTS_LANES` (default 1) lets one process run more Kokoro sessions at once.

To actually fan synthesis across CPU cores, run the server with multiple uvicorn workers — each one loads its own Kokoro ONNX session, so an audiobook job with N workers truly runs N pages at a time:

```bash
WORKERS=4 python run.py        # four kokoro models in RAM, four pages in flight
```

Trade-offs:

- **RAM**: each worker holds a full Kokoro model. Budget ~300–500 MB per worker on the ONNX-CPU build; more if you switch to the GPU build.
- **First-call latency** is unchanged (the worker still has to do the first inference); it's the *batch* time that drops roughly linearly with worker count up to your CPU-core ceiling.
- **GPU**: if you've installed `onnxruntime-gpu` and have an NVIDIA card, one worker on the GPU is faster than four on CPU. Multi-worker on a single GPU isn't useful — they fight over VRAM.
- **Postgres pool** is per-process, so N workers means N × `max_size=10` connections to Postgres. Default Postgres `max_connections` is 100 — fine up to ~9 workers, retune above that.

Same trick helps any synth-heavy workflow (the reader's per-page TTS, "Read selection", chat read-aloud with Kokoro), not just audiobook export. When an admin has Google Gemini-TTS read the chat (v2.7.0), chat read-aloud leaves Kokoro's workers alone.

The backend also ships as a container (`./startup.sh start`, see [DEPLOYMENT.md](DEPLOYMENT.md)); set `WORKERS=4` in `.env` and it reaches the container. Bare metal, wrap `WORKERS=4 python run.py` in your favorite process manager (systemd / supervisor / pm2-with-python-interpreter).

## 11. Chat tools

The [server registry](../server/chat/tools/__init__.py) defines the available
tools. Document tools include `search_documents`, `read_document_pages`,
`extract_from_documents` and `document_outline`. Web tools include
`web_search`, `read_web_pages` and `offer_web_search`. The server also
provides `current_time`, `remember_about_user` and `ask_user`. Which tools a turn can
use depends on the model, scope, profile, channel and user settings.

### Interactive text turns

- `ask_user` shows a question in the conversation. Other calls already requested in that batch can finish. Answer with a new message, even after reopening the chat.
- `web_search` can overlap independent work. During that one step the prompt and the tool list stay as they were, so a local model doesn't read them again. The app runs only document tools and the clock in that step and drops any other call. Results keep their numbers across the turn. `read_web_pages` waits for the search before using those numbers. [Consent still applies](USER_GUIDE.md#when-the-assistant-offers-a-web-search).
- `show_figure` displays an existing numbered picture from a converted document in scope. Asked for "Figure 3", the model passes that name and the tool finds the picture whose caption starts with it: "Figure 3" is often not the document's third saved picture. Docling can write a caption above or below its picture, so `named_figures` (`server/services/docling_convert.py`) reads the page's whole run of captions and pictures. When that doesn't settle it, the tool lists the candidates and shows nothing. For a picture without a caption, `read_document_pages` lists each page's saved pictures with their numbers and the text just before and after each. Displaying a picture does not show that the model inspected it.
- `search_media` requires automatic web access, SearXNG and the media search setting. `generate_media` offers a prompt for a configured media type. The person approves generation separately. See [setup](DEPLOYMENT.md#background-media-in-chat).
- `POST /v1/chat/sessions/{id}/turns/{turn_id}/stop` targets one answer. `retry_of` on a new turn replaces the latest eligible answer. [Queue and Steer](USER_GUIDE.md#redirecting-a-reply) use ordinary text turns.

### Tool round limits

The [orchestrator](../server/chat/orchestrator.py) uses
`CHAT_MAX_TOOL_ROUNDS` (default 3) for ordinary chats and
`CHAT_PROJECT_MAX_TOOL_ROUNDS` (default 5) for projects. A server limit of
zero disables tools for that scope. Otherwise a profile’s explicit round
limit takes precedence. Without an override, a non-project chat in Guide,
Analyst or Open mode gets at least five rounds when web search is enabled.
A model that reports no tool support receives no tools.

- **Per-answer result budget:** `CHAT_TOOL_RESULT_BUDGET_CHARS`, default 24,000. Past it, a call returns "Search budget for this answer used up: answer from what you have." A result that would go past the budget is dropped unseen, and its passages don't count as shown.
- **Repeated calls:** a call identical to an earlier one in the same answer returns "Already searched: see the results above." without running.
- **Daily token budget:** checked before every step.
- **Web search guard:** `web_search` and `offer_web_search` refuse queries over 300 characters, and any query that shares a run of 8 words with document text the model has this turn (the Stage 0 passages, pins, search results, pages read). For scripts written without spaces (Chinese, Japanese, Thai and others), the check is a shared run of 12 characters. The check also covers the model's own earlier answers in the chat, since they often quote the document; your own messages are not checked. It tells the model to search by topic instead. **Limit:** it catches copied runs, not meaning. A short sensitive fragment, under 8 words, can still be sent, so don't rely on it as a data-loss filter.
- **Status line:** the reply says what is running ("Searching the document…", "Reading the document…", "Searching the web…"), and "Still searching… (round n)" from the second round on.

### Earlier proposals

The earlier design suggested a standalone `read_url` tool, sandboxed
`code_interpreter` and a manual retrieval toggle without a scope chip.
These proposals have no release date. The existing `read_web_pages` tool
and chat scope controls are documented above.
