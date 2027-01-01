# ADR 0001: dokod UI System Architecture — International Style Foundation, OKLCH Expressive Palette & Open-Source Bencho Motion Layer

- Date: 2026-12-03
- Status: Accepted (Rev. 2 — Two-Layer Foundation + Expressive Model)

## Context

`web/packages/ui-system` (`@dokod/ui-system`) is the shared UI foundation for the open-source `dokod-ai/dokod` repository.

The product design vision combines three pillars:
1. **Contemporary International Style (Post-Apple Neo-Rams) Foundation**: pure flat architectural neutral surfaces, crisp 1px hairlines, and independent Apple HIG Light/Dark calibration for long-horizon reading stability and zero visual fatigue.
2. **Bencho-Grade Tactile & Expressive Motion Layer**: rich physics, shared-layout morphing, rubber-band elasticity, interactive AI status visualizers, and optional micro-sound craft so the product feels alive, memorable, and tactile.
3. **Rich OKLCH Expressive Color System**: perceptually uniform multi-hue palettes, harmonized data-visualization sequences, and restrained chromatic FX tokens that give dokod strong visual attraction while keeping reading surfaces calm.

Because `dokod-ai/dokod` is an **open-source repository**, copying Bencho Pro source blocks verbatim would violate the Bencho Pro license (*"use it in anything you build, but do not redistribute the block itself"*). At the same time, an earlier overly narrow rule ("pure CSS only, zero theatrics") made it difficult for engineers and agents to introduce expressive motion components at Bencho quality.

## Decisions

1. **Two-Layer Open-Source Component Architecture (`Foundation` + `Expressive`)**
   - `@dokod/ui-system` remains the sole UI package (`private: true` in Phase 1).
   - **Layer 1 — Foundation (`src/components/*`, exported via `@dokod/ui-system/components/<family>`)**:
     - Powered by **Radix UI 1.4.2 + shadcn source model + Tailwind CSS v4**.
     - Owns everyday workbench controls (forms, inputs, dialogs, menus, settings, buttons, cards, status indicators).
     - Enforces flat non-skeuomorphic surfaces (`--control-surface-sheen: none`, `--surface-well-shadow: none`, etc.), 1px hairlines, restrained concentric radii (`5/7/8/10/12px`), keyboard navigation, and IME safety.
   - **Layer 2 — Expressive (`src/expressive/*`, exported via `@dokod/ui-system/expressive/<family>`)**:
     - Powered by **`motion` (MIT, `motion/react`)** + `@dokod/ui-system/motion` physics presets (`DOKOD_SPRINGS`, `DokodMotionProvider`) + optional `@dokod/ui-system/sound`.
     - Owns Bencho-grade high-craft interactive & visual components (such as spring-fanned notification stacks).
     - Expressive cards drop container border strokes and never use rotating conic-gradient rim sweeps, while honoring 3 engineering invariants:
       1. Consume `theme.css` semantic/expressive/FX tokens (zero raw `#hex`/`rgb`/`rgba` literals; automatic Light/Dark parity).
       2. Caller-owned copy via props/children (zero hardcoded product copy; zero `U+00B7` middle dots).
       3. Full `prefers-reduced-motion: reduce` degradation and keyboard accessibility.

2. **Open-Source Safe Bencho MCP Ingestion Rules (Route 1)**
   - **Bencho MCP** is an official design & interaction reference channel alongside shadcn CLI:
     - **MIT-licensed Bencho blocks** (e.g. `ToastStack`, `Palette`): may be adapted directly into `@dokod/ui-system`, wired to dokod semantic/expressive tokens, stripped of demo copy, and attributed in `web/packages/ui-system/NOTICE`.
     - **Bencho Pro blocks**: **never** copied or redistributed verbatim in source form. Engineers and agents use Bencho MCP to inspect the interaction state machine, spring dynamics, choreography, and color relationships, then build a clean-room open-source implementation in `src/expressive/` using `motion/react` + dokod tokens to match or exceed the tactile craft.
   - **Official Bencho Variable Bridge**: `theme.css` defines `--ink`, `--ink-2`, `--on-ink`, `--fill-on`, `--fill-slab`, `--pane-edge`, and `--signal` across all 3 theme blocks so MIT adaptations and Expressive styles align automatically with Light/Dark and active brand presets.

3. **Single Canonical Dual-Theme Grammar (Precision Editorial Surfaces + Bencho Data Chroma)**
   - Neutral reading surfaces follow one canonical dual-theme system with no configurable brand presets: Apple Pure White Light (`#FFFFFF` primary stage, topbar, companion rail, and cards; `#F5F5F7` left navigation rail, inset wells, and assistant bubble; `#1D1D1F` primary ink) and V4 Low-Glare Charcoal Dark (`#191919` unified rail, topbar, stage, companion, and inset wells; `#1F1F1F` elevated cards and composer; `#D4D4D4` primary ink).
   - Calm desaturated dokod blue (`#3B6CC8` Light / `#3A66BD` Dark) anchors dialogue user bubbles, links, active thread signals, and Light-mode capsule primary CTAs; Dark-mode primary CTAs and switches remain high-contrast monochrome (`#F1F3F5` / `#141416`).
   - Containers, cards, neutral chips, tracks, and secondary controls remain strictly achromatic (`--card`, `--surface-inset`, `--ink-wash-4/6/10/16`, `--ink-solid` / `--ink-on-solid`) — never colored card tints, colored borders, or neon corner gradients.
   - Vivid cool-to-warm Bencho chromatic tokens (`--chroma-blue`, `--chroma-orchid`, `--chroma-orange`, `--chroma-amber`, `--chroma-green`, `--chroma-lemon`, `--chroma-red`, mapped to `--viz-1..8`) are concentrated strictly on data bars, 8px square dots inside neutral chips, and bare status icons, with native `Colour / Mono` duality.

4. **Governance & Verification**
   - `web/scripts/check-web-ui-system.py` (invoked by `cd web && pnpm verify`) enforces:
     - Zero deep `@dokod/ui-system/src/*` imports.
     - Zero raw color literals in both `src/components/` and `src/expressive/`.
     - Full 3-block dark-theme variable symmetry (`:root[data-theme="dark"]` == `@media (prefers-color-scheme: dark)`), including all OKLCH Expressive tokens and the Bencho variable bridge.
     - Flat non-skeuomorphic Foundation tokens (`none`) and zero middle-dot (`U+00B7`) UI copy.
   - `/workbench/ui-showcase` (dev-only) serves as the live dual-theme, data spectrum, and Expressive Motion QA bench.

## Scope & Ownership Record (Spec §4)

| Dimension | Decision |
| --- | --- |
| Product | dokod Workbench |
| Frontend Stack | React 19, TypeScript, Vite, Tailwind CSS v4, Radix UI 1.4.2, `motion` (MIT), Valtio, DI Scope |
| Themes | Single canonical Apple Pure White Light, V4 Low-Glare Charcoal Dark, System (`data-theme` priority, 3-block sync in `theme.css`) |
| Color Systems | Canonical Neutral Reading Skeleton + Calm Desaturated dokod Blue (`#3B6CC8` / `#3A66BD`) + Bencho Monochrome Ink Washes (`--ink-wash-*`) + Data Chroma (`--chroma-*`, `--viz-1..8`) + FX Tokens + Bencho Bridge |
| Component Layers | `components/*` (Foundation: Radix/shadcn) + `expressive/*` (Motion/Bencho-grade tactile & chromatic craft) |
| Languages | `zh-CN`, `en` (caller-owned copy; zero hardcoded product copy in `@dokod/ui-system`; zero `U+00B7` middle dots) |
| Accessibility Target | WCAG 2.2 AA (keyboard navigation, visible focus + selected coexistence, >= 4.5:1 text contrast, 200% zoom, 320px reflow, `prefers-reduced-motion`) |
