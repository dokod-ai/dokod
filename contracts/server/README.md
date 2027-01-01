# Server Contract Snapshots (`contracts/server/`)

Single-direction handoff boundary from dokod Server to client packages (`clients/`, `web/`, `desktop/`).

Clients and Web only read published server contracts from this directory.

## Contents

| Path | Consumer |
| --- | --- |
| `http.generated.ts` | `clients/sdk/scripts/sync-ts-contracts.mjs` |
| `errors.generated.ts` | `clients/sdk/scripts/sync-ts-contracts.mjs` |
| `conversation.generated.ts` | `clients/sdk/scripts/sync-ts-contracts.mjs` |
| `realtime-events.generated.ts` | `clients/sdk/scripts/sync-ts-contracts.mjs` |
| `openapi.yaml` | External API documentation only (not an SDK codegen input) |
| `realtime-events/*.json` | `clients/sdk/tests/contracts/realtime-events.test.mjs` |
| `builtin-tools.json` | `web/scripts/check-tool-presentation.py` |
| `agent-catalog.json` | `web/apps/workbench/src/modules/agent-management/domain/modelSourceCompatibility.test.ts` |

## Verify

```sh
make verify-sdk-generated
```
