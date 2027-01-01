# AGENTS.md

Guide for automated coding agents and contributors working in `dokod-ai/dokod`.

## Repository Layout

| Directory | Responsibility |
| --- | --- |
| [`web/`](web/README.md) | Web workbench (`app.dokod.ai`), Browser Live, landing site (`dokod.ai`), shared UI system, and file/Office preview packages. |
| [`desktop/`](desktop/README.md) | macOS (Apple Silicon, macOS 14+) Electron app, local daemon, `Virtualization.framework` VM host (`agent-host`), and built-in AI browser engine. Uses its own isolated `desktop/pnpm-workspace.yaml` and `desktop/pnpm-lock.yaml`. |
| [`clients/`](clients/README.md) | Reusable client packages managed in the root workspace: [`@dokod/sdk`](clients/sdk/README.md), [`@dokod/auth`](clients/auth/README.md), and [`@dokod/telemetry`](clients/telemetry/README.md). |
| [`contracts/`](contracts/server/README.md) | Published contract snapshots: read-only server snapshots under [`contracts/server/`](contracts/server/README.md) and Web-exported client contracts under [`contracts/client/`](contracts/client/README.md). |
| [`prompts/`](prompts/README.md) | Session policies, built-in skills, tool skills, voice/memory prompts, classifiers, channel hints, and multilingual persona presets. |
| `deployment/web-worker/` | Cloudflare Worker entrypoints, configs, and tests for `app.dokod.ai` and `dokod.ai`. |
| `tools/` | Shared asset caching and browser voice-input manifest tooling. |

## Read-Only & Generated Directories

- **Do not manually edit [`contracts/server/`](contracts/server/README.md) or [`prompts/`](prompts/README.md)** in pull requests. Both directories are automated, read-only snapshots synced from upstream releases.
- **Do not hand-edit generated artifacts** — regenerate them through repository scripts and verify they are up to date:
  - `clients/sdk/src/**/*.generated.ts` (synced from `contracts/server/`):
    ```sh
    node clients/sdk/scripts/sync-ts-contracts.mjs
    make verify-sdk-generated
    ```
  - [`contracts/client/`](contracts/client/README.md) (`inline-html-theme.css`, `im-turn-failure-messages.json`, `im-working-status-copy.json`, exported from `web/`):
    ```sh
    python3 web/scripts/generate-inline-html-theme.py
    node web/scripts/export-im-copy.mjs
    ```
    Pass `--check` to either script to verify generated files are in sync.
  - `desktop/voice-input.json` (generated via `desktop/scripts/voice-input-manifest.mjs`).

## Development & Verification Commands

Requires **Node.js 24+**, **pnpm** (pinned by `packageManager` in [`package.json`](package.json)), and **Python 3.9+**. macOS Desktop development additionally requires Apple Silicon (macOS 14+), **Go 1.24+**, and Xcode Command Line Tools.

### Install & Local Dev

```sh
corepack pnpm install --frozen-lockfile --ignore-scripts
pnpm run dev:web
```

### Repository Guardrails

```sh
make verify-oss-hygiene   # python3 scripts/check-oss-hygiene.py
make verify-docs          # python3 scripts/check-docs.py (Markdown links & anchors)
make verify-scripts       # repository script and pre-push hook unit tests
make verify               # hygiene, docs, scripts, clients, web, and web-worker
```

### Clients & SDK (`clients/`)

```sh
make verify-clients       # boundaries, generated contracts, build, and tests for all client packages
make verify-sdk           # @dokod/sdk boundaries, contract sync, build, and tests
make verify-auth          # @dokod/auth boundaries, build, and tests
make verify-telemetry     # @dokod/telemetry boundaries, build, and tests
make verify-client-api-boundaries
make verify-sdk-generated
```

### Web & Cloudflare Worker (`web/`, `deployment/web-worker/`)

```sh
make web-check            # typecheck/lint for web (builds @dokod/sdk first)
make verify-web           # voice-input tests plus full web verification and build
make verify-web-tests     # supports WEB_TESTS=shared or WEB_TESTS=workbench
make verify-web-ui-release
make verify-web-worker    # Cloudflare Worker unit tests
```

### macOS Desktop (`desktop/`)

`desktop/` maintains an isolated workspace and links to in-repo `@dokod/auth` (`file:../clients/auth`). Build `@dokod/auth` from the repository root first:

```sh
make build-auth
cd desktop && pnpm install --frozen-lockfile
```

Run Tier 1 source checks from the repository root (no external native artifacts required):

```sh
make verify-desktop-source
```

For Tier 2 daemon integration tests and local ad-hoc `.app` packaging (pulls public artifacts from `ghcr.io/dokod-ai/*` via `oras`):

```sh
cd desktop
pnpm run setup:workspace
pnpm run test:daemon
pnpm run package:dir
```

## Contribution Hygiene

- **Keep changes concise and focused**: avoid unnecessary abstractions, over-defensive boilerplate, or unrelated edits.
- **English by default**: write user-facing copy, code comments, and documentation in English (except localized i18n or persona locale files).
- **Respect client API boundaries**: declare dokod and Account HTTP routes only inside `@dokod/sdk` (`make verify-client-api-boundaries`).
- **Verify before committing or opening a PR**: run the relevant `make verify-*` targets locally, always including `make verify-oss-hygiene` and `make verify-docs`. When Git hooks are installed (`pnpm run prepare`), `scripts/pre-push.mjs` automatically runs affected `make verify-*` targets on push.
- **Governance**: see [`CONTRIBUTING.md`](CONTRIBUTING.md), [`SECURITY.md`](SECURITY.md), and [`LICENSE`](LICENSE).
