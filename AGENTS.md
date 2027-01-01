# AGENTS.md

Guide for coding agents and contributors working in `dokod-ai/dokod`.

## Repository Layout

| Directory | Responsibility |
| --- | --- |
| [`web/`](web/README.md) | Web workbench (`app.dokod.ai`), Browser Live, landing site (`dokod.ai`), UI system, and file/Office preview packages. |
| [`desktop/`](desktop/README.md) | macOS (Apple Silicon, macOS 14+) Electron app, local daemon, `Virtualization.framework` VM host (`agent-host`), and built-in AI browser engine. Uses its own isolated `desktop/pnpm-workspace.yaml` and `desktop/pnpm-lock.yaml`. |
| [`clients/`](clients/README.md) | Reusable client packages in the root workspace: [`@dokod/sdk`](clients/sdk/README.md), [`@dokod/auth`](clients/auth/README.md), and [`@dokod/telemetry`](clients/telemetry/README.md). |
| `contracts/` | Read-only server contract snapshots ([`contracts/server/`](contracts/server/README.md)) and Web-exported client contracts ([`contracts/client/`](contracts/client/README.md)). |
| [`prompts/`](prompts/README.md) | Session policies, built-in skills, tool skills, voice/memory prompts, classifiers, channel hints, and multilingual persona presets. |
| `deployment/web-worker/` | Cloudflare Worker entrypoints, configs, and tests for `app.dokod.ai` and `dokod.ai`. |
| `tools/` | Shared asset caching and browser voice-input manifest tooling. |

## Read-Only & Generated Directories

- **Do not manually edit [`contracts/server/`](contracts/server/README.md) or [`prompts/`](prompts/README.md).** Both are automated, read-only snapshots synced from upstream releases.
- **Do not hand-edit generated artifacts** — regenerate them via repository scripts and verify they stay in sync:
  - `clients/sdk/src/**/*.generated.ts` (from `contracts/server/`): `node clients/sdk/scripts/sync-ts-contracts.mjs` (check: `make verify-sdk-generated`).
  - [`contracts/client/`](contracts/client/README.md) (from `web/`): `python3 web/scripts/generate-inline-html-theme.py` and `node web/scripts/export-im-copy.mjs` (pass `--check` to verify).
  - `desktop/voice-input.json`: `desktop/scripts/voice-input-manifest.mjs`.

## Development & Verification Commands

Requires **Node.js 24+**, **pnpm** (pinned in [`package.json`](package.json)), and **Python 3.9+**. macOS Desktop additionally requires Apple Silicon (macOS 14+), **Go 1.24+**, and Xcode Command Line Tools.

```sh
# Install root workspace dependencies & start local Web dev server
corepack pnpm install --frozen-lockfile --ignore-scripts
pnpm run dev:web

# Repository guardrails
make verify-oss-hygiene   # python3 scripts/check-oss-hygiene.py
make verify-docs          # python3 scripts/check-docs.py (Markdown links & anchors)
make verify-scripts       # repo script & pre-push hook unit tests
make verify               # hygiene, docs, scripts, clients, web, and web-worker

# Clients & SDK
make verify-clients       # boundaries, generated contracts, build, and tests for all client packages
make verify-sdk           # or verify-auth / verify-telemetry for a single package

# Web & Cloudflare Worker
make web-check            # API boundaries, UI/contract checks, and typecheck (no full build)
make verify-web           # voice-input tests, web checks, and production build
make verify-web-tests     # supports WEB_TESTS=shared or WEB_TESTS=workbench
make verify-web-ui-release
make verify-web-worker
```

For **`desktop/`**, build `@dokod/auth` from the repository root before installing its isolated workspace:

```sh
make build-auth
(cd desktop && pnpm install --frozen-lockfile)
make verify-desktop-source   # Tier 1: Go tests, app/daemon typecheck, unit tests, and build
```

For Tier 2 daemon integration tests and ad-hoc `.app` packaging (fetches public artifacts from `ghcr.io/dokod-ai/*` via `oras`), run `pnpm run setup:workspace`, `pnpm run test:daemon`, and `pnpm run package:dir` inside `desktop/` (see [`desktop/README.md`](desktop/README.md)).

## Contribution Hygiene

- **Keep changes concise and focused**: avoid unnecessary abstractions, over-defensive boilerplate, or unrelated edits.
- **English by default**: write user-facing copy, code comments, and documentation in English (except localized i18n or persona locale files).
- **Respect client API boundaries**: declare dokod and Account HTTP routes only inside `@dokod/sdk` (`make verify-client-api-boundaries`).
- **Verify before committing or opening a PR**: run affected `make verify-*` targets locally, always including `make verify-oss-hygiene` and `make verify-docs`. Installing Git hooks (`pnpm run prepare`) runs affected targets automatically on push via `scripts/pre-push.mjs`.
