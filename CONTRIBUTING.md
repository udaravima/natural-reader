# Contributing to Natural Reader

Thanks for your interest in contributing! Natural Reader is a local-first
document reader with integrated Kokoro TTS, an Ollama-backed chat/RAG layer, and
a Chrome read-aloud extension. This guide covers how to get set up, the quality
bar, and how to propose changes.

By contributing, you agree that your contributions are licensed under the
project's [MIT License](LICENSE).

## Understanding the codebase

Before diving in, read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — the
developer guide to how the components fit together: the same-origin `/v1`
rule (and why a persisted `apiHost` breaks cookie auth), the auth flow, the
TTS/Kokoro serialization lock, the doc-indexing and docling pipelines, the
chat engine's streaming/tool-call design, and the invariants you shouldn't
break.

## Reproduce a change safely

For a Reader or extension issue, include the app and extension versions, browser, viewport width and input method. Try the built-in lighthouse story first. Include the smallest public example that shows the issue. Remove tokens, private URLs, document contents and account identifiers from logs and screenshots.

For a project permissions change, test the same action as an owner, contributor and non-member. Include a failure case that verifies existing files survived. Use the [scratch database instructions](docs/TESTING.md) for migration tests.

## Ways to contribute

- **Bugs / features:** open an issue describing the problem or proposal before a
  large change, so we can agree on direction first.
- **Docs:** fixes to the README, this guide, or the release notes are always welcome.
- **Code:** see the workflow below.

## Prerequisites

- **Node.js** `^22.22.2` or `^24.15` (what `jsdom` 30 needs to run the tests) and **npm**
- **Python** `3.12` or `3.13`, for the bare-metal backend and the test suite (the backend container needs none; 3.14 is untested)
- **Docker or Podman** (for Postgres + SearXNG)
- **Ollama** running locally, for the chat / embedding / web-search features

## Getting set up

The `startup.sh` script bootstraps everything:

```bash
./startup.sh quickstart        # fresh clone → running app (no host Python needed)
./startup.sh up                # Postgres + SearXNG + the backend container on your working tree, auth off
./startup.sh up-with-dev-auth  # also Keycloak + the local OIDC rig (creates .env)
./startup.sh init              # bare metal / tests: venv + Python deps, Kokoro models, npm install + build
```

`up` runs in the foreground; Ctrl-C stops the backend and the containers
cleanly. `BACKEND_RUNTIME=venv` (shell or `.env`) runs the backend from
`.venv` instead, as before the container. The backend tests always run from
`.venv`, so contributors still need `./startup.sh init`.
Both modes refuse to start if the backend port is already occupied. For frontend
development with hot-reload, run the dev server in a second shell:

```bash
npm run dev
```

Copy `.env.example` to `.env` to override any defaults (DB URL, Ollama URL,
embedding model, `WEB_SEARCH_*`, logging, …) — `.env` is gitignored and sourced
by `up`/`up-with-dev-auth` before the backend starts (`up` forces
`AUTH_ENABLED=false`; `up-with-dev-auth` creates `.env` from the local Keycloak
rig values if it doesn't exist yet — see [deploy/README.md](deploy/README.md)).

## Running the tests

Every behavior change should come with tests, and both suites must pass:

```bash
# Frontend (Vitest + Testing Library)
npm run test:run

# Backend (pytest). The test harness is its own list, which the image never installs:
.venv/bin/python -m pip install -r requirements.txt -r requirements-dev.txt -c constraints.txt
# It needs a scratch Postgres with pgvector: without these two
# variables it would use the app's own Postgres on 5433, and refuses to. See docs/TESTING.md.
export TEST_ADMIN_DATABASE_URL=postgresql://natural_reader:<scratch-password>@127.0.0.1:5434/postgres
export TEST_DATABASE_URL=postgresql://natural_reader:<scratch-password>@127.0.0.1:5434/natural_reader_test
.venv/bin/python -m pytest server/tests

# Lint the frontend
npm run lint
```

The backend logs to `logs/server.log` (rotating) and the console when running;
`logs/` is gitignored.

## Branching & pull requests

- The default branch is **`master`**. Fork the repo, branch from `master`
  (e.g. `feat/short-description`), and open your PR against `master`. The
  maintainer integrates ongoing work via the `development` branch.
- Keep PRs focused — one logical change per PR is much easier to review.
- Make sure `npm run test:run`, the backend tests above, and `npm run lint` are
  green before requesting review.
- Update `CHANGELOG.md` under the `[Unreleased]` heading for any user-facing change.

## Commit messages

We use [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <summary>

<body — the why, not just the what>
```

Common types: `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `perf`.
Scopes seen in this repo include `chat`, `web-search`, `startup`, `gitignore`.
Example: `fix(web-search): validate before fetch; cap count at 10`.

## Larger features

For anything beyond a small fix, we sketch the design before coding. Design specs
and implementation plans live under [`docs/superpowers/`](docs/superpowers/) —
browse them to see the level of detail we aim for, and feel free to open a design
discussion in an issue first.

## Code style

- Match the surrounding code — naming, structure, and comment density.
- **Frontend:** React function components + hooks, Tailwind for styling. Keep
  files focused; pure logic goes in `src/hooks/` or `src/lib/` with unit tests.
- **Backend:** FastAPI with type hints; network-facing services live in
  `server/services/`, routers in `server/routers/`. Never trust remote input —
  e.g. the `web_search` fetcher is SSRF-guarded; keep that kind of guard intact.
- Secrets and machine-specific config belong in `.env` / gitignored files, never
  in the repo.

Thanks again — happy hacking!
