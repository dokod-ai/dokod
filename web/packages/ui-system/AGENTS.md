# Working rules for `web/packages/ui-system`

## Scope

This file applies to `web/packages/ui-system/*`.

`web/packages/ui-system` is the source package of `@dokod/ui-system` and the shared dokod UI component library. It owns the shared CSS tokens, theme styles, icon exports, and presentation primitives, as well as reusable, host-agnostic business display components.

Before you change a component, an icon, a style, or interaction motion, you must first read the ui-system Skill (and the matching files in `references/`), [DESIGN_SPEC.md](DESIGN_SPEC.md), and [ui-system.md](ui-system.md).

UI-system design compliance is a release gate for this package, not a task to handle later. You must not report a promoted component as complete until it conforms to the shared token model, surface language, and primitive vocabulary.

## Public API

Stable public imports:

- `@dokod/ui-system/components/<family>` (Foundation base primitives and business display components, for example `button` and `dialog`)
- `@dokod/ui-system/expressive/<family>` (Expressive components with high craft and Bencho-grade motion, for example `stacked-notifications`)
- `@dokod/ui-system/motion` (the `motion/react` spring presets `DOKOD_SPRINGS`, `DokodMotionProvider`, OKLCH palette helpers, and the spring tracker)
- `@dokod/ui-system/sound` (a zero-dependency Web Audio engine for precise micro sound cues, off by default)
- `@dokod/ui-system/icons/<family>` (for example `system-icons`)
- `@dokod/ui-system/icons`
- `@dokod/ui-system/styles.css`
- `@dokod/ui-system/utils`

Rules:

- Import components, Expressive motion components, and icons through the narrow public entries declared in the package exports. `@dokod/ui-system/icons` stays as the public aggregate entry for icons.
- Do not expose the `src/*` directory layout as public API.
- `@dokod/ui-system/components/<family>`, `@dokod/ui-system/expressive/<family>`, and `icons/<family>` are explicitly declared, stable public entries. Never import the implementation files beneath them.

## Component library rules

- Keep `base` components low-level, generic, and focused on the frontend foundation.
- `business` components are limited to reusable, host-agnostic, side-effect-free business display components.
- A business component may expose domain display props such as workspace, file, task, agent, status, permission, and callback. It must not own daemon, Electron, router, store, query, filesystem, persistence, or workflow calls.
- Before you promote a business component, first scan the source usage and build a state matrix from code evidence, then define the public props boundary from that matrix. When this is done, promote the component directly into `web/packages/ui-system`.
- Business components should compose `base` primitives. Do not rebuild buttons, fields, dialogs, cards, icons, or overlays.
- Promoted components must use UI-system semantic tokens and approved shared CSS variables. The final UI-system implementation must not contain raw `hex`, `rgb(...)`, or `rgba(...)` values, ad hoc gradients, or app-local palette values, unless they come from an approved shared token.
- On promoted surfaces, migrated consumers must all end up on the same UI-system visual implementation. A temporary bridge may be used only for wiring and must not become a second long-term token or styling system.
- This package is the shared host package for shadcn and Radix.
- When a primitive already exists in the shadcn registry, get it through the shadcn CLI targeted at this package. Do not hand-write the component body.
- Keep `components.json` and the package aliases working, so that the CLI download stays the default path for shared primitives.
- After you get a primitive through the CLI, make only narrow package-specific adaptations, such as icon routing, import aliases, and stable exports.
- CSS variables are the only source of truth for token values.
- In public APIs, prefer semantic token names and avoid leaking the raw palette.
- Keep helper exports to a minimum. They serve only primitive support and do not become general-purpose convenience helpers.
- **CJK / Chinese IME and keyboard safety**: Every component that intercepts `Enter` / `Escape` / navigation keys or shortcuts always uses `isImeKeyboardEvent` (it covers `isComposing`, `keyCode === 229`, and the Safari `compositionend`→`keydown` race). A `<form>` that contains a single-line text input always attaches `preventImeSubmit`; a form with only a `<textarea>` does not. Both helpers are exported from `#lib/utils`. Every overlay primitive that Escape can close (`Dialog`, `Popover`, `Drawer`, `DropdownMenu`, `ContextMenu`, `ViewportMenuSurface`, and so on) intercepts Escape during composition at the `onEscapeKeyDown` / `keydown` boundary. Shared controls that contain a search or filter input (such as `SearchInput` and `Combobox`) must buffer the draft locally during composition. Never destructively clean up or truncate a controlled value in `onChange` during composition. For the full rules, see ime-and-keyboard-input.md.
- **How the two component layers divide the work (Foundation + Expressive)**:
  - `components/*` (the Foundation layer) serves the calm, stability, and high legibility of long-term Workbench use. It is based on Radix UI + the shadcn CLI, and keeps flat 1px hairlines, restrained concentric radii (5/7/8/10/12px), and complete accessibility and IME semantics.
  - `expressive/*` (the Expressive motion layer) serves high-craft micro-interactions, data breakdowns, visualization of AI state, and visual appeal. It is based on `motion` (MIT, imported from `motion/react` or `#motion`), the Bencho color grammar, and optional `#sound` effects. In the Bencho color grammar, containers, cards, chips, and secondary buttons use the pure monochrome ink ladder of `--card` and `--ink-wash-4/6/10/16` and drop extra container strokes. High-saturation `--chroma-*` / `--viz-1..8` colors appear only on data bars, 8px color dots, and bare colored icons. Do not use rotating-stroke `conic-gradient` animation.
- **SOP for adding components through the Bencho MCP (open-source compliance Route 1, alongside the shadcn CLI)**:
  - When you add a regular accessible primitive, prefer the `shadcn` CLI (`pnpm dlx shadcn@latest add <component> -c web/packages/ui-system`).
  - When you add a high-craft or motion-heavy interactive component, search for references through the **Bencho MCP** (`list_categories` / `search_blocks` / `get_block`) and branch by license:
    1. **MIT blocks** (such as `ToastStack`, `ContextMeter`, `StackedBars`, and `Palette`): You may adapt the source directly into `src/expressive/<family>/`. Wire it to dokod semantics and the Bencho tokens (`theme.css` already provides `--ink`/`--card`/`--fill-on`/`--fill-slab`/`--pane-edge`/`--signal` and `--ink-wash-*`/`--chroma-*`), remove demo state and hardcoded copy, complete the accessibility support and `prefers-reduced-motion` handling, and record the MIT source in `web/packages/ui-system/NOTICE`.
    2. **Bencho Pro blocks**: Because this is an open-source repository, **never copy or redistribute the original source verbatim**. Instead, extract the block's interaction state machine, spring physics, choreography rhythm, and color grammar (a pure monochrome ink ladder with bright accents). Then use `motion/react` (`DOKOD_SPRINGS`) and dokod tokens to write a clean reimplementation in `src/expressive/<family>/` that is equally expressive.
    3. Every new Expressive component must meet 3 baseline requirements: (1) zero raw `#hex`/`rgb`/`rgba` (every color comes from the semantic, `--ink-wash-*`, `--chroma-*`, or `--fx-*` tokens in `theme.css`, so both themes adapt automatically); (2) zero hardcoded product copy and zero middle dots `·` (copy is passed in through props/children); (3) full keyboard support and lossless degradation under `prefers-reduced-motion: reduce`.
    4. Declare the narrow `./expressive/<family>` export in `web/packages/ui-system/package.json`, and add interaction acceptance in both the light and dark themes to the development-only `/workbench/ui-showcase`.

## Rules for splitting React components

- By default, give each component its own directory. Keep the component file, tests, stories, local styles, and tightly coupled implementation-detail helpers in that directory.
- By default, put one React component in each file. Several components may share a file only when they are small stateless helpers that are all tightly coupled implementation details of the exported component.
- Keep presentation components separate from host wiring. A component promoted into ui-system receives data, labels, status, and callbacks through props, and owns no side effects or app workflow.
- When a component needs no internal state or ref, prefer a plain function component. Introduce a heavier structure only when the component really needs state, a ref, or lifecycle-like coordination.
- Extract reusable but host-owned behavior into caller-owned hooks, adapters, or controller code. It must not be embedded in a ui-system component body.
- Never use mixin-style reuse or implicit component coupling. Compose explicitly with child components, slots, helper modules, or narrow wrappers.
- Component APIs must be semantic and stable. When you actually mean `variant`, `tone`, `status`, or `layout`, do not misuse DOM prop names such as `style` and `className` to carry business meaning.
- Use spread props sparingly in public components. Pass explicit props wherever possible, so that the boundary stays readable and host-agnostic.
- List and collection components must get a stable identity from caller data. Never use array index keys on promoted UI-system surfaces.
- When a component grows several visual regions or branches, first try to split it into local render helpers or child components before you add a mode boolean to the large component.
- Never let boolean props sprawl for mutually exclusive modes. When a state represents different rendering modes, use finite variants, a discriminated union, explicit slots, or separate subcomponents.
- By default, the caller owns user-visible copy. When text changes with the host, locale, or workflow, pass it in through props, labels, or children, and do not hardcode it in the shared component (including `closeLabel` on `DialogContent` / `DialogFooter`, `scrollLeftLabel` / `scrollRightLabel` on `UnderlineTabs`, and `searchClearLabel` on `Combobox`).
- The scrim prop on overlays is always named `withOverlay` (`DialogContent`, `ConfirmationDialog`, `DrawerContent`). Modal dialogs always keep the default scrim. Only the `modal={false}` right companion and detail drawers may pass `withOverlay={false}`.
- Form controls share one height ladder. `Input`, `SearchInput`, `SelectTrigger`, `Combobox`, `DatePicker`, and `fieldTriggerClassName` all default to `32px` (`--control-md`). The compact size is `28px` (`--control-sm`), and the large size is `36px` (`--control-lg`).
- All global notifications go through `@dokod/ui-system/components/sonner` (`Toaster` / `toast`). Risky-action confirmation is consolidated into `ConfirmationDialog` (high risk) and Workbench's anchored `ConfirmPopover` (lightly destructive actions) and `StopTaskConfirmPopover` (stopping a running task). Do not keep a second toast or inline confirmation primitive alongside them.
- Name each new file after its component in kebab-case, and export the component in PascalCase (`agent-working-indicator.tsx` exports `AgentWorkingIndicator`), so that file boundaries are clear during promotion, review, and migration.

## Verification

- Run `cd web && corepack pnpm verify`.
- In the handoff, state explicitly whether the tokens, primitives, and migrated consumers all meet the UI-system standard. If any of them still diverges, the work is not complete.

## Related documents

- UI System Skill
- [Design & Maintenance Specification](DESIGN_SPEC.md)
- [UI System](ui-system.md)
