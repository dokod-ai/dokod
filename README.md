# dokod

Open-source client applications, SDKs, contracts, prompts, and macOS desktop runtime for [dokod](https://dokod.ai).

[Website](https://dokod.ai) · [X](https://x.com/dokod_ai) · [Discord](https://discord.gg/5CGpY3y6Vt)

## Repository Layout

| Directory | Description |
| --- | --- |
| [`web/`](web/README.md) | Web workbench (`app.dokod.ai`), Browser Live, landing site (`dokod.ai`), UI system, and file/Office preview packages. |
| [`clients/`](clients/README.md) | Reusable client packages: [`@dokod/sdk`](clients/sdk/README.md), [`@dokod/auth`](clients/auth/README.md), and [`@dokod/telemetry`](clients/telemetry/README.md). |
| [`desktop/`](desktop/README.md) | macOS (Apple Silicon, macOS 14+) Electron desktop app, local daemon, Virtualization.framework VM host, and AI browser engine. |
| [`contracts/`](contracts/server/README.md) | Published API, realtime event, tool catalog, and client theme/copy contract snapshots. |
| [`prompts/`](prompts/README.md) | Session policies, built-in skills, core tool skills, voice prompts, memory prompts, and multilingual persona presets. |
| `deployment/web-worker/` | Cloudflare Worker entrypoints and tests for `app.dokod.ai` and `dokod.ai`. |
| `tools/` | Shared asset caching and voice-input manifest tooling. |

## Prerequisites

- **Node.js 24+** and **pnpm** (pinned by `packageManager` in [`package.json`](package.json))
- **Python 3.9+** (for repository hygiene, docs, and UI-system checks)
- **macOS Desktop development** additionally requires Apple Silicon (macOS 14+), Go 1.24+, Xcode Command Line Tools, and optionally [ORAS CLI](https://oras.land/) for Tier 2 daemon integration and full local `.app` packaging.

## Quick Start

### Web & Clients

Root [`pnpm-workspace.yaml`](pnpm-workspace.yaml) manages `web/` and `clients/*`:

```sh
corepack pnpm install --frozen-lockfile --ignore-scripts
make verify-oss-hygiene
make verify-docs
make verify-clients
make verify-web
make verify-web-tests
make verify-web-worker
```

To run the local Web development server:

```sh
pnpm run dev:web
```

### macOS Desktop (`desktop/`)

`desktop/` maintains its own isolated [`desktop/pnpm-workspace.yaml`](desktop/pnpm-workspace.yaml) (`nodeLinker: hoisted`) and [`desktop/pnpm-lock.yaml`](desktop/pnpm-lock.yaml), and links directly to the in-repo [`@dokod/auth`](clients/auth/README.md) package (`file:../clients/auth`).

Build `@dokod/auth` from the repository root first, then run Desktop Tier 1 source checks (zero external binary dependencies):

```sh
# 1. Install root workspace dependencies and build @dokod/auth
corepack pnpm install --frozen-lockfile --ignore-scripts
make build-auth

# 2. Install Desktop dependencies and run Tier 1 checks
cd desktop
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm exec tsc -p daemon
pnpm test
(cd agent-host && go test ./...)
(cd native/dokod-browser && go test ./...)
pnpm run build
```

For Tier 2 daemon integration tests and local ad-hoc `.app` packaging (pulls public native artifacts from `ghcr.io/dokod-ai/*` anonymously via `oras`):

```sh
cd desktop
pnpm run setup:workspace
pnpm run test:daemon
pnpm run package:dir
```

See [`desktop/README.md`](desktop/README.md) for full macOS development and packaging details.

## Governance & Legal

- **Issues & Policy**: Please read [`CONTRIBUTING.md`](CONTRIBUTING.md) — we welcome bug reports and feature requests via GitHub Issues and welcome community forks, while not accepting external pull requests directly.
- **Security**: Report vulnerabilities privately via [`SECURITY.md`](SECURITY.md).
- **Code of Conduct**: [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).
- **License & Notices**: Licensed under the [MIT License](LICENSE). Third-party attributions are documented in [`NOTICE`](NOTICE), [`LICENSES/`](LICENSES/Apache-2.0.txt), [`desktop/third_party/licenses/`](desktop/third_party/licenses/README.md), and `desktop/native/licenses/`.
