# Component Contract: Expressive Motion & Chromatic Layer (`@dokod/ui-system/expressive/*`)

## Purpose & Positioning

The Expressive layer pairs the calm Contemporary International Style foundation (`components/*`) with Bencho-grade tactile physics (`motion/react` + `DOKOD_SPRINGS`), optional Web Audio micro-sound (`@dokod/ui-system/sound`), and Bencho's authentic **95% monochrome slabs + 5% vivid chromatic accents** color grammar (`--ink-wash-*`, `--chroma-*`, `--viz-1..8`, `--fx-*`).

Use Expressive components where visual attraction, spatial continuity, or physical tactile feedback materially improves comprehension and delight:
- Stacked transient activity decks (`StackedNotifications`)

## Non-Use Cases

- Do not replace routine CRUD form inputs, modal confirmations, or dense settings rows with Expressive components; keep those on Foundation primitives (`components/*`).
- Do not use rotating `conic-gradient` border/rim sweeps or container border strokes on Expressive slabs.
- Do not tint cards, neutral chips, or secondary containers with colored backgrounds, colored borders, or corner glow gradients. Keep slabs strictly monochrome (`--card`, `--ink-wash-4/6/10/16`) and concentrate pure Bencho chroma (`--chroma-*`, `--viz-1..8`) on data marks, 8px chip dots, and bare icons.
- Do not hardcode `#hex`, `rgb(...)`, or `rgba(...)` inside any `src/expressive/*` file. All color and FX tokens must resolve through `theme.css`.

## Components & Contracts

| Export Path | Component | Motion Engine / Provenance | Key Props & Accessibility |
| --- | --- | --- | --- |
| `@dokod/ui-system/expressive/stacked-notifications` | `StackedNotifications` | Adapted from MIT-licensed Bencho `ToastStack` (attributed in `NOTICE`) + `motion/react` `DOKOD_SPRINGS.detent` | Controlled `items`, `maxVisible`, `peek`, `gap`, `onDismiss`, `onAction`; fans out on pointer hover or keyboard focus inside the region |

## Adding New Bencho-Grade Components (Checklist)

1. Query Bencho MCP (`list_categories` / `search_blocks` / `get_block`) and verify license.
2. MIT block -> adapt into `src/expressive/<family>/` and record MIT attribution in `web/packages/ui-system/NOTICE`.
3. Pro block -> never copy source; clean-room implement equivalent motion and feel with `motion/react` and dokod tokens.
4. Confirm zero raw colors, zero hardcoded product copy, zero middle dots (`U+00B7`), keyboard reachability, and `prefers-reduced-motion` fallback.
5. Export via `./expressive/<family>` in `web/packages/ui-system/package.json` and add a live preview in `web/apps/workbench/src/dev/UiShowcasePage.tsx`.
6. Run `python3 web/scripts/check-web-ui-system.py`, `cd web && pnpm verify`, and verify Light + Dark + 360px in a real browser.
