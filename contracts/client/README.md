# Client Contract Snapshots (`contracts/client/`)

Single-direction handoff boundary exported from Web (`web/`) for downstream consumers.

## Contents

| Path | Producer (`web/`) |
| --- | --- |
| `inline-html-theme.css` | `web/scripts/generate-inline-html-theme.py` |
| `im-turn-failure-messages.json` | `web/scripts/export-im-copy.mjs` |
| `im-working-status-copy.json` | `web/scripts/export-im-copy.mjs` |

## Verify

```sh
python3 web/scripts/generate-inline-html-theme.py --check
node web/scripts/export-im-copy.mjs --check
```
