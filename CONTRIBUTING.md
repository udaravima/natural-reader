# Contributing to Natural Reader

Thanks for your interest in contributing! Natural Reader is a local-first
document reader with Kokoro TTS, multi-provider chat and document search, and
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
- **Ollama** for local embeddings or local chat. Other configured chat providers also work. Web search uses SearXNG. Mocked tests need neither service.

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
# First follow the scratch Postgres setup in docs/TESTING.md in this shell.
: "${TEST_ADMIN_DATABASE_URL:?Set the scratch maintenance URL}"
: "${TEST_DATABASE_URL:?Set the scratch test URL}"
.venv/bin/python -m pytest server/tests

# Lint the frontend
npm run lint
```

CI also runs `npm run build` and the browser journeys. To run those here:

```bash
npx playwright install --with-deps --only-shell chromium   # once
npm run test:browser
```

The backend logs to `logs/server.log` (rotating) and the console when running;
`logs/` is gitignored.

## Branching & pull requests

- The default branch is **`master`**. For work that builds on unreleased changes, branch from `development` and target `development` in your PR. Check the base in GitHub before submitting.
- Keep PRs focused — one logical change per PR is much easier to review.
- Make sure `npm run test:run`, the backend tests above, and `npm run lint` are
  green before requesting review.
- Update `CHANGELOG.md` under the `[Unreleased]` heading for any user-facing change.

## Updating guides and preparing a release

- Update the [guide for the affected audience](docs/README.md), including the default, how to enable the feature and any privacy or cost implications. Keep dated plans and evaluation fixtures stable.
- For a chat tool, test every relevant profile mode and the denied path. Include a slow or failed tool and check the saved conversation after reload. See [chat release checks](docs/TESTING.md#chat-release-checks).
- Compare the release commit with the previous tag. Move only included changes from Unreleased, check migration and restore instructions and verify package and lockfile versions. Keep the extension version independent unless its code changed.
- For an additive change, prefer a minor release. For an incompatible API, extension, authentication, configuration or storage change, document the migration, transition period and rollback plan before choosing a major version.

### What would justify v3?

[Version 2.0](docs/Release_notes/RELEASE_NOTES_v2.0.0.md) changed the authentication contract for existing clients. A comparable v3 milestone could be a persistent task service for text, web research and media. A person could queue a task on one device, answer a clarification from another and resume after a worker restart without duplicating paid work.

Those features can ship incrementally in 2.x if older clients and deployments keep working. A good reason to choose v3 would be retiring the existing turn API or requiring operators to migrate to a new job store. Publish the compatibility window, test the migration against existing conversations and give operators a way back before retiring the old path. This is a proposal.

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

### Rehearse release assets

Use Python 3.10+ and a local release tag. The script reads committed files from
the tag, ignoring working-tree changes. Use a fresh output directory each time.

```bash
tag=v2.20.0
python3 scripts/release_assets.py "$tag" "assets-$tag"
(cd "assets-$tag" && sha256sum --check SHA256SUMS)
```

The tag must match the app and both lockfile versions. Include migration and
rollback guidance in `docs/Release_notes/RELEASE_NOTES_<tag>.md`, even if no
migration is needed. Read that guidance before approval. The extension ZIP
uses its own manifest version. The theme ZIP includes the natural-reader
directory. Inspect any new tracked files in both trees before tagging.

**Release assets** runs on version tag pushes and accepts an existing tag
for a manual rehearsal once the workflow is on the default branch. A PR
changing the packager or workflow rehearses v2.20.0. The job compares two
builds and keeps the resulting artifact for 14 days. It cannot publish.

Before publishing, confirm the tag commit, green CI, upgrade and rollback
steps, and maintainer approval. Unpack the Actions artifact into a fresh
directory. Attach only the two ZIPs and SHA256SUMS to the draft release.
Verify the downloaded files against the local tag, replacing the example
directory with the folder containing those three files.

```bash
python3 scripts/release_assets.py "$tag" downloaded --verify-only
```

Publish manually after approval and repeat verification on the public downloads.
Compare extracted contents when checking older releases. Older archive timestamps
and compression settings can produce different hashes for identical files.
