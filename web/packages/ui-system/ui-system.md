# UI System

This document defines the responsibility boundary for the shared visual-system package `web/packages/ui-system`.

## Purpose

The shared UI system package exists to hold product-facing visual foundations that are reused across renderer surfaces.

The current package is:

- `web/packages/ui-system`

It is organized into three public component layers:

- `base` (`components/*`)
  Basic visual primitives and foundations such as tokens, icons, Button,
  Input, Dialog, Select, Card, Badge, and Toast.
- `business` (`components/*`)
  Multi-end reusable dokod business display components. These components may
  expose domain display props such as workspace, file, task, or agent state, and
  should compose `base` primitives instead of recreating them.
- `expressive` (`expressive/*`)
  High-craft motion and chromatic interactive components powered by `motion`
  (MIT), `@dokod/ui-system/motion`, optional `@dokod/ui-system/sound`, and the
  Bencho color grammar (pure monochrome `--ink-wash-*` containers paired with
  high-chroma `--chroma-*` / `--viz-1..8` data marks and `--fx-*` optical cues).
  Follows the open-source Bencho MCP sourcing workflow documented below and in
  ADR 0001.

The package owns:

- design tokens
- shared theme styles
- icon exports
- presentation primitives
- reusable business display components

It does not own:

- business logic or host-side side effects
- app-specific workflows
- daemon, Electron, router, or host adapter calls

## Canonical Dual-Theme Palette (Apple Pure White Light & ChatGPT Graphite Dark)

dokod uses one canonical dual-theme palette (`light`, `dark`, and `system` via `data-theme`) with calm desaturated dokod blue (`#3B6CC8` Light / `#3A66BD` Dark) and no configurable brand color presets:

[The design specification](DESIGN_SPEC.md#21-dual-theme-surface-hairline-control--ink-matrix) lists both palettes. Use translucent hover, pressed and selected fills on each surface. Wallpaper chrome uses the contrast of the wallpaper itself.

The Assistant conversation uses the [reading palette](DESIGN_SPEC.md#22-chat-conversation-surface-ladder) in both modes.

Semantic success, warning, info, and danger tokens each define separate Light and Dark calibrated pairs across all three theme blocks in `src/styles/theme.css`.

## Button, card, and field surface geometry

Foundation surfaces use pure flat tonal layering, uniform 1px hairlines, and clean geometry across both themes:

- Badges, checkboxes, and `<kbd>` hints use `--radius-badge` (5px).
- Compact icon buttons and secondary/ghost controls use `--radius-control` (8px).
- Primary (`default`), `outline` and `brand-soft` actions use `--radius-button-action` (8px in both themes).
- Flat inputs, textareas, select triggers, and comboboxes use `--radius-input` (8px).
- `SegmentBar` and `ThemeSwitch` flat tracks (`p-[3px]` -> `7px` concentric inner thumb) and list rows use `--radius-row` (10px).
- Cards, menus, and dialogs use `--radius-card` / `--radius-dialog` (12px); prompt composer shells use `--radius-composer` (14px).

Surface hierarchy rules:

- **Cards** (`Card`) use a flat surface (`--card`) with a uniform 1px hairline border (`--border-1`), zero inner bevel, and zero drop shadow. Interactive cards highlight through `--card-hover-bg` and `--border-2`.
- **Action buttons** (`Button`) use flat fills in both themes. Choose `default` for the primary action, `outline` for a neutral action, `brand-soft` for light brand emphasis, and `secondary` for a quiet action. The [button contract](docs/contracts/button-and-actions.md) defines their interaction states.
- **Flat tonal fields & tracks** (`Input`, `Textarea`, `SearchInput`, `SelectTrigger`, `Combobox`, and `fieldTriggerClassName`) use flat `--surface-well` with a crisp 1px hairline (`--surface-well-border`) and zero inset shadow; `Input` and `Textarea` elevate cleanly to `--card` with `--border-focus` on focus. `SegmentBar` encloses all segments in a borderless `10px` track (`--surface-segment-track` + `--surface-segment-track-shadow`, `p-[3px]`, flat in both themes, zero outline hairlines) with a concentric `7px` flat borderless active thumb (`--surface-segment-active` + `--surface-segment-active-shadow`, zero outlines, bevels, or gradients) and `--surface-segment-inactive-fg` inactive labels.
- **Headers, rows, status badges, and empty states**: `PageHeader` provides the canonical `bar` and `editorial` flat hairline page headers; `SettingRow` standardizes hairline-separated preference rows; `StatusBadge` standardizes shape-coded status tags (`ok`, `warn`, `err`, `info`, `running`, `idle`); `Badge` provides transparent 1px `outline` metadata tags and `emphasis` tags; `Empty` supports `plain` and solid-hairline `boxed` variants with zero dashed wireframe borders.

Keep these rules in shared primitives and tokens rather than patching individual screens. New and updated surfaces must follow them.

## Scroll area geometry

Custom scrollbars measure after parent input changes and through their existing
viewport/content resize and scroll subscriptions. The parent input check also
covers intrinsic overflow changes that leave the observed boxes unchanged.
Local hover, focus and drag presentation changes reuse those geometry inputs;
pointer gestures retain their immediate scroll and thumb updates. Each scrollbar
owns and cancels its pending animation frame and resize observation.

## Phone menu presentation and navigation

At widths up to 640px, DropdownMenuContent, ContextMenuContent and PopoverContent default to a bottom
sheet. Account, thread and item controls opt into `mobilePresentation="anchored"` to stay next to
their trigger, without a backdrop or drag handle. Both presentations own their
descendant menus and dialogs. Anchored phone surfaces share a 36px radius,
a warm canvas-derived `--surface-menu-phone-fill` (opaque in light mode), 12px backdrop blur,
a subtle inset highlight and broad diffuse `--surface-menu-phone-shadow`, 14/20px
menu text and 44px rows. Labels use subdued 13/20px text; groups use inset
hairline separators. Sheets and desktop surfaces retain their own styling.
Select, viewport-positioned menus, and custom-positioned `MenuSurface` consumers
share that same phone surface. `MenuSurface` owns the `data-menu-surface` marker;
callers reuse the component rather than styling a separate floating card.
Anchored dropdown/context menus and Select have a 280px minimum width, clamped to the viewport.
Opening scales from 0.98 over 140ms; closing scales to 0.99 over 100ms, using
the existing easing and reduced-motion handling. These are screenshot-inspired
Web parameters, not extracted iOS animation constants. The filter stays constant
during opening/closing; only opacity and transform animate. Touch menus keep an
unhighlighted resting surface, with keyboard focus and pressed feedback retained.
Phone material, 8px surface padding, 20px row inset, 12px icon gap, 20px leading icons,
and 44px minimum rows are enforced by the shared stylesheet, including when
desktop feature styles supply a different radius or shadow. Indicator columns
retain their reserved trailing space. Menus grow with content up to their
viewport limit; Select retains its compact 320px/45dvh limit. Sheet and nested
page markers are excluded from this floating-card treatment.
Phone Select lists use native touch scrolling without hover-scroll controls, so
scrolling does not pull the list back to the selected option.
Dropdown/context submenus replace the current page in that same surface;
`SubContent.mobileNavigation` supplies the localized page title and back label.
Nested root dropdowns and popovers can opt into the same page navigation with
`Content.mobileNavigation` (title, backLabel, and onBack closing the owned control).
Back restores the previous page and trigger focus; selecting an item retains
Radix's existing selection/close contract. Parent search and selection state
remain mounted while hidden. Focus restored to an ancestor surface while a phone
submenu page is visible moves to that page's Back control; it does not dismiss
the active page. External focus and explicit Back retain their existing close
behavior.

Side navigation dialogs use `mobileMenuNavigation="independent"` so their
child menus can float outside the panel instead of becoming menu pages.
Independent menus and popovers inside a sheet expand within its content.
Child dialogs replace the current content, without another overlay. Compose
confirmations inside their owning sheet's content so they share its navigation
scope. Desktop menus, dialogs, and side drawers retain their existing behavior.

Phone sheets accept downward dismissal from their handle, header, or content at
its scroll top. A gesture starting within scrolled content stays with that content;
a fresh downward swipe at the top can dismiss. Inputs, text selection, horizontal
swipes and pinch retain their native interaction. Bottom Drawer surfaces use Vaul's
scroll-aware drag arbitration instead of forcing handle-only operation; callers
can still explicitly request `handleOnly`. Cancelled custom gestures never dismiss.
Lightweight phone menus dismiss on an outside swipe as well as a tap, without
requiring a synthetic click after scrolling. Nested controls and text editors keep
their own interaction boundary. Desktop dismissal is unchanged.

Portaled phone dialogs follow the visible viewport when the software keyboard
opens, resizes, or scrolls. Their bottom edge stays above the keyboard and their
content scrolls within the remaining height. Nested dialog pages inherit the
owning surface's geometry; desktop positioning and caller focus policy remain
unchanged.

## Keyboard actions and composition

Phone controls use a single focus border without the desktop's outer focus
halo. The shared responsive `--focus-halo` token applies to fields, buttons,
select triggers, tabs, toggles, and host controls that consume it, in both
themes. Scroll viewports retain their one-pixel keyboard outline without a
second ring. Focus behavior, invalid borders and checked/selected indicators
remain owned by their existing primitives.

`isImeKeyboardEvent` from `@dokod/ui-system/utils` recognizes native and React
IME key events primarily via `isComposing` and `keyCode`/`which === 229`, plus
a narrow single-event fallback (24ms window, unmodified `Enter` / `Escape` only)
for the macOS Safari / WebKit race where `compositionend` fires immediately
before the confirming or canceling `keydown` on the same target element.
Keyboard action owners check `isImeKeyboardEvent` before submitting, choosing a
candidate, moving selection, firing shortcuts, or dismissing a surface, without
hand-rolling partial `isComposing` checks. `Input` and `Textarea` continue
forwarding normal DOM events; they do not silently consume caller callbacks.
Form owners with single-line text inputs (`<input>` / `<Input>`) use
`onKeyDown={preventImeSubmit}` from the same public utility entry to cancel
implicit Enter submission for IME events (pure `<textarea>` forms do not attach
`preventImeSubmit` and only guard `Cmd/Ctrl+Enter` with `isImeKeyboardEvent`).
The helper preserves propagation, ordinary Enter, and other composition keys;
`onSubmit`, validation, and pending state remain caller-owned. Rich-text and
terminal owners retain their editor-specific composition lifecycle and default
editing behavior.

Dialog, Popover, Drawer, DropdownMenu (including submenus), ContextMenu, and
ViewportMenuSurface cancel IME Escape dismissal at their native Escape boundary,
before caller dismissal callbacks. `SearchInput` and `Combobox` buffer IME
composition drafts locally until commit, deduplicate Chrome/Safari
compositionend/input ordering, and guard Escape/Enter/Arrow keys during
composition. Other inputs that commit remote queries, perform value
normalization/clamping (such as length limits or numeric parsing), or write to
async stores use `useComposedInputValue` (with optional post-composition
`normalize`) from `@dokod/ui-react-hooks` so pre-commit text is never mutated
mid-composition; plain controlled inputs backed directly by a Valtio store
without transformation use `useSnapshot(store, { sync: true })` to prevent
microtask writebacks from aborting CJK composition. Inline rename inputs must
not commit or unmount synchronously while `compositionstart` is active and must
read `event.currentTarget.value` on blur so freshly committed text is never
dropped.

`DialogContent forceMount` retains the content subtree across closure. Persistent
non-modal panels use `Dialog modal={false}` and own closed visibility/inert state,
focus restoration and background interaction. Ordinary modal dialogs keep the
default delayed unmount; forcing a modal content subtree to remain mounted also
retains its modal accessibility isolation.

## Sortable foundation

`Sortable`, `SortableContent`, `SortableItem`, and `SortableItemHandle` are stable `base` primitives installed from the Dice UI
shadcn registry and narrowly adapted to dokod's input, accessibility, and
reduced-motion contracts. The primitive owns sensors, drag state, layout
strategies, handles, overlays, and caller-provided announcements. Consumers own
business ordering, persistence, optimistic updates, localized copy, and error
recovery.

The adopted Dice UI revision and the Radix/Lucide source-derived helpers are
recorded in the package `NOTICE`. Update that provenance whenever registry
source is refreshed.

## Avatar foundation

`Avatar` is the single high-level identity-image primitive. It owns decorative
image loading, rendered-box-aware image transformation, broken-image fallback,
initial or empty fallback modes, loading presentation, named or numeric sizing,
and a caller-owned overlay slot through `children`. Sources are requested
unchanged with a `no-referrer` request policy by default; callers may override
that policy through `imageProps` for a source that requires it. When the caller
passes `transform`, HTTP(S) sources
request a bucketed two-times-size WebP variant with `fit=inside`, while
preserving the original query string. A failed variant retries the original
source once. Consumers own identity resolution, directly consumable image URLs,
transformation capability, labels, fallback colors, presence semantics, and
overlay content. They never pass buckets or object keys to the component.
The underlying Radix/shadcn parts are intentionally not public. `fallbackColor`
is the narrow exception for caller-owned dynamic identity data; component
defaults still use semantic tokens. Initial fallback content appears only when
both the delivered image and its original fallback are unavailable, never
while a valid image URL is still loading.

## Empty-state foundation

`Empty` and its compound parts are the shared, shadcn-derived empty-state
composition. The primitive owns the centered layout, token-backed type
hierarchy, and `plain` vs solid-hairline `boxed` surface variants (zero dashed
wireframe borders); callers supply media, the correct semantic heading level,
localized copy, and recovery actions.

## Segmented and floating surfaces

`SegmentBar` is the controlled segmented-tab composition and canonical global
switcher primitive. It owns tab/radio roles, roving tab focus, automatic
horizontal ArrowLeft/ArrowRight plus Home/End activation, the 3-layer enclosed
flat track and concentric spring-tracked floating active thumb
(unobstructed glide across labels, mid-flight interruption continuity, and
drag-reorder slot shuffling), density, disabled items, and reduced-motion
instant-snap behavior; the host owns the selected value, labels, icons, and
view changes.
Icon-only items supply `ariaLabel` and an optional caller-owned `tooltip`.
Within the host's `TooltipProvider`, hints use the actual tab button as the hover
and keyboard-focus trigger; touch presentation keeps the accessible label and
suppresses desktop hints through the shared Tooltip primitive.
`MenuSurface` provides `default` and `floating` visual variants. The floating
variant uses shared border and elevation tokens for larger filter and command
menus, while trigger state, positioning, focus, and dismissal remain owned by
Radix wrappers or the caller. `DropdownMenuContent` exposes that visual choice
through `surfaceVariant`, and `DropdownMenuCheckboxItem` can render either the
compact check indicator or a persistent checkbox surface without changing its
native `menuitemcheckbox` semantics. Persistent indicators expose neutral and
accent tones as finite, token-backed variants.

## Interactive card composition

`Card` can delegate its root with `asChild`, allowing consumers to preserve an
`article` or another appropriate content landmark. `CardPrimaryAction` provides
the keyboard-accessible primary action as a sibling of secondary buttons, so a
click-anywhere card never nests buttons. `Card` delegates clicks from
non-interactive content to that primary action, while native controls, links,
form fields, common interactive ARIA roles, and focusable descendants retain
their own behavior. Custom interaction regions can opt out with
`data-card-interactive`; consumers do not need stacking or propagation rules.
When cards are nested, only the nearest card delegates the original click to
its primary action, so the outer card cannot double-activate.
Disabling `CardPrimaryAction` disables both delegated pointer activation and
keyboard activation, and its focus ring stays inside clipped card bounds.

`ComposerAttachmentCard` keeps its remove control independent of image preview
activation. On coarse pointers, a transparent 44px button contains a 24px
surface-colored close disc; the thumbnail cutout follows the visible disc.
The larger touch target stays inside the card and does not cover adjacent
attachments. Fine pointers retain the compact hover and focus control.
Pointer removal preserves editor focus through the click; keyboard activation
continues to use the native button contract.
At widths up to 640px, failed attachments use a bounded horizontal card with a
separate thumbnail, filename, and caller-owned reason/action region. Desktop
attachments retain their square preview and overlaid error/action region.
An attachment with a labelled `action` uses the same horizontal card at every
width, with the action button under the filename; the rest of the card still
opens the preview.
Upload state, retry, removal, and preview acquisition remain caller-owned.

## Current Package Role

`@dokod/ui-system` is the single source of truth for:

- CSS token definitions
- Tailwind-facing semantic theme variables
- shared SVG and icon APIs
- shadcn-derived React primitives

Web renderer code should consume this package instead of defining a second token or primitive layer in application code.

## Public API

`@dokod/ui-system` should expose a small, stable surface:

- `@dokod/ui-system/components/<family>`
  Foundation and reusable business component family entries, such as `@dokod/ui-system/components/button`
- `@dokod/ui-system/expressive/<family>`
  Expressive motion and chromatic component entries, such as `@dokod/ui-system/expressive/stacked-notifications`
- `@dokod/ui-system/motion`
  Shared `motion/react` spring presets (`DOKOD_SPRINGS`), `DokodMotionProvider`, OKLCH palette helpers, and rAF spring utilities
- `@dokod/ui-system/sound`
  Optional zero-dependency Web Audio tactile synthesizer (default OFF)
- `@dokod/ui-system/icons/<family>`
  Icon family entries, such as `@dokod/ui-system/icons/system-icons`
- `@dokod/ui-system/icons`
  Stable icon barrel for tooling and rare category-focused imports
- `@dokod/ui-system/styles.css`
  Shared stylesheet entry loaded by renderer shells
- `@dokod/ui-system/utils`
  Stable utility entry for shadcn CLI integration and primitive support code

Default consumption rules:

- application code should prefer component and icon family entries declared in package exports, such as `@dokod/ui-system/components/button` and `@dokod/ui-system/icons/system-icons`
- renderer entrypoints should import `@dokod/ui-system/styles.css` once
- shadcn aliases in `components.json` target the package-local `#components`, `#icons` and `#lib` imports
- consumers must not deep import `@dokod/ui-system/src/*` or component file
  paths; use the declared public family entries instead

## Component Promotion

Use this process when moving UI from an application or business package into
`@dokod/ui-system`.

The UI system follows a shadcn-like self-owned source model:

- Radix or equivalent headless primitives provide accessible interaction
  behavior where a proven primitive exists
- CVA-style variant definitions keep component variants explicit and typed
- Tailwind classes consume shared semantic tokens instead of local palettes
- dokod owns the checked-in source and public exports

Before extracting a component, decide whether the target is `base`, `business`,
or not suitable for UI-system promotion.

Promote to `base` when the component is a foundation primitive:

- it has no product workflow or domain noun in its public contract
- props describe presentation, interaction, accessibility, variants, refs,
  slots, class names, or children
- the component can be reused by unrelated surfaces without explaining a
  business concept
- a known shadcn or Radix primitive can provide the starting point, or the
  exception is documented in review

Promote to `business` when the component is a reusable business display unit:

- it represents a cross-surface dokod concept such as workspace, file, task,
  agent, run, project, or account display state
- it receives all business data, labels, statuses, permissions, and callbacks
  from the host through props
- it receives user-visible copy through props, labels, or children instead of
  introducing new hardcoded product strings inside the shared component body
- it composes `base` components for buttons, fields, dialogs, cards, icons, and
  overlays instead of rebuilding those primitives locally

Business promotion uses a copy-first workflow. Move the existing application
component structure into `@dokod/ui-system` as intact as possible, preserve
the source DOM hierarchy, visual states, and interaction layout, then remove
host-owned dependencies and standardize the API incrementally. Do not start by
inventing a cleaner abstraction or new visual treatment. Source/screenshot parity
comes first; only then should props be generalized into stable data, labels,
actions, variants, and slots.

Promotion is not a redesign. The promoted UI must preserve the original design
unless the user explicitly approves a visual change. Do not add decoration,
layout chrome, controls, icons, copy, motion, states, spacing, or hierarchy that
cannot be traced to the source component or source screenshot. UI-system tokens
and primitives should replace local styling only when they keep the same
observed design and interaction path.

Copy-first promotion includes the candidate's dependent display subcomponents
and third-party-library wrappers. Pure presentational helpers should migrate
with the business component. Reusable wrappers around Radix, floating UI,
resizable panels, drag/drop, virtualization, editor shells, or similar libraries
should become or reuse `base` primitives before the business component composes
them. Host-coupled children must be split into caller-owned data, labels,
callbacks, or slots rather than rewritten from memory inside the promoted
component.

Do not promote a component when it owns:

- daemon, Electron, filesystem, router, or host-adapter calls
- data fetching, cache mutation, persistence, or polling
- global app store ownership
- workspace registration, navigation, onboarding, or other app workflow
  orchestration
- product copy that cannot be supplied by props or children

For every promoted component, define this contract before editing code:

- component `layer`
- source usage being replaced
- intended reuse surfaces
- public props and callbacks
- host-owned state and side effects that remain outside the component
- stable export path
- validation commands

## API Shape And Composition

The public API must be derived from the source state matrix and intended reuse
surfaces, not from every conditional branch in the original component.

- Avoid boolean prop proliferation for rendering modes. Standard UI booleans
  such as `disabled`, `loading`, `selected`, `open`, `required`, or `invalid`
  are acceptable when they represent real state. Mode switches such as `isFoo`,
  `showBar`, and `withBaz` should usually become a finite variant,
  discriminated union, explicit component variant, slot, or composed child.
- Use explicit variants when combinations would otherwise create impossible
  states. Prefer a narrow discriminated union or named component variant over a
  component that accepts unrelated mode booleans.
- Prefer `children` and named slots for caller-owned visual regions. Use render
  props only when the shared component must pass data back to the caller.
- User-visible copy must stay caller-owned by default. Do not add hardcoded
  product strings inside `@dokod/ui-system` components when the text can be
  supplied by `labels`, `title`, `description`, `children`, or other explicit
  props.
- Use compound components and context only when the component is complex enough
  that consumers need to assemble subparts while sharing state. Do not add a
  provider for a simple card, row, badge, or button wrapper.
- If shared state is necessary, make the context contract narrow and
  injectable: `state`, `actions`, and `meta`. State implementation remains
  outside the visual subcomponents, and host-owned daemon, Electron, router,
  store, query, persistence, filesystem, or workflow behavior remains outside
  the UI-system package.
- For new components, follow the repository's React 19 baseline, including
  `ref` as a prop where a ref is part of the public contract. Do not rewrite
  shadcn or Radix-acquired components only to chase API style parity.

Document the API shape decision before promotion: which state axes became
variants, props, slots, children, compound subcomponents, provider state, or
host-owned caller logic.

## Token Rules

### Tokens shared with inline HTML

Inline HTML pages (`InlineHtml` in the glossary) style themselves with the
tokens listed in `web/scripts/generate-inline-html-theme.py`, which resolves their
light and dark values from this theme, plus the shifted surface values for a
chat bubble or the chat canvas (`InlineHtmlBackdrop`), into
`src/styles/generated/inline-html-theme.css` (exported as
`./inline-html-theme.css`), `contracts/client/inline-html-theme.css`, and the
workbench inline-HTML fade surface block (`scripts/sync-inline-html-theme.py`
then mirrors `contracts/client/inline-html-theme.css` into the
agent HTML preview renderer and the `dokod-inline-html` Skill reference;
`pnpm check` and CI `--check` fail
when any synced target is stale). Renaming or
removing a listed token breaks pages that already use it; changing a value only
reaches pages that take the host-injected copy.

### Status color roles

Status text consumes `--status-ok-fg`, `--state-success`, `--state-warning`, or
`--state-danger`. Corresponding icons and dots consume `--status-success-strong`,
`--status-warning-strong`, `--status-danger-strong`, or `--status-info-strong`;
they must not inherit the label's foreground. Presence uses `--status-online`,
while brand-accent running badges use `--dokod-brand` (`--dokod-brand-soft` /
`--dokod-brand-border`). `StatusDot` and `StatusBadge` own dot/indicator palette
and geometry (`blue` uses `--status-info-strong`, `brand` uses `--dokod-brand`);
consumers must not override indicator backgrounds with `currentColor`. A compact
status label uses a 6px dot within an 8px box and an 8px gap, or the shared 12px
Spinner for running activity. Consumers continue to own labels and status-to-tone
mapping.

### Priority badge color roles

Priority badges pair `--priority-{urgent,high,medium,low}-foreground` with the
matching `-background` token. Urgent is red, high is orange, medium is blue, and
low is neutral gray. The pairs support light, explicit dark, and system dark
themes. Keep priority numbers and labels alongside color; consumers own the
priority value and wording. These pairs are independent of task lifecycle status
and of the link color.

### Web workspace sizing

The shared geometry tokens in `src/styles/theme.css` use CSS pixels, not
physical display pixels. A 3840×2160 screen at 150% or 200% scaling can provide
approximately 2560×1440 or 1920×1080 CSS pixels; browser chrome reduces the
available height. Never infer a layout from `devicePixelRatio`, change browser
zoom, or multiply the font scale to detect a 4K display.

- The main Assistant conversation defaults to the medium type scale (15px/26px).
  Its medium reading column and composer share a 680px cap, rising to 720px
  at a pane width of 1180px and 740px at 1480px. Narrow and wide preferences
  keep the shared `--layout-reading-narrow` and `--layout-reading-wide` limits.
  The pane gutters constrain every width in split views.
- Bind `--transcript-*` ink, prompt, embedded surface and status tokens inside the
  Assistant reading column. Keep the composer and companion panels on their own
  surface palettes.
- `--layout-collection-max-width` bounds collection content and its toolbar
  at 1280px. Compute symmetric gutters against the collection container,
  including embedded/docked hosts, rather than the whole browser window.
- `--layout-settings-width` / `--layout-settings-height` start at 760×600px.
  Above 1920×1000 available pixels, they grow with the viewport up to
  880×800px. Short windows remain viewport-bounded and content scrolls;
  switching settings sections must not change the window's dimensions.
- Resizable companion-panel allocation belongs to its host layout. The Web
  Thread workspace allocates 20% of the pane to its companion, bounded at
  320–640px. After explicit resizing it preserves pixel width, with a
  260px minimum and the main panel's existing 360px minimum bounding expansion.
  Explicit pointer/keyboard resizing takes priority over automatic allocation;
  temporary viewport constraints must not overwrite that preference.

Navigation rails retain the viewer's saved widths/collapsed state. Icon,
control, typography, spacing, surface and color tokens stay on the existing
scale. Acceptance must include 3840×2160, 2560×1440, 1920×1080 and ordinary
desktop windows, both automatic allocation and manual resizing. Virtual
viewports prove layout; they do not prove physical monitor text comfort or
high-DPI media sharpness.

- `src/tokens/renderer-theme.json` is the single semantic-token manifest for
  the renderer variables in `src/styles/generated/renderer-theme.css`, which is
  generated from it. Do not duplicate these values in application code.
- Shared theme styles must support both host-managed
  `html[data-theme="light" | "dark"]` and embedded-surface CSS
  `prefers-color-scheme`; explicit `data-theme` values should override system
  preference when both are present.
- Tailwind utilities should consume the same token layer rather than defining a parallel color system
- prefer semantic token names such as `background`, `foreground`, `primary`, `muted`, and `destructive` over raw palette leakage in public APIs
- keep dokod-specific token extensions additive and minimal
- Keep Foundation primitives calm and structured for everyday workbench workflows; place high-craft motion, chromatic FX, and Bencho-grade interactive craft in the dedicated `expressive/*` layer.

### Foreground and background pairs

Use the foreground token belonging to the control's surface:
`--button-primary-fg` on `--button-primary-bg` for primary CTA buttons (`#FFFFFF` on `#3B6CC8` in Light, `#FFFFFF` on `#3A66BD` in Dark),
`text-inverted` on `text-primary` / `control-invert-fg` on `control-invert-bg`
for monochrome inverted surfaces, `accent-foreground` on `accent` for selected
controls and calendar dates, and `control-emphasis-foreground` on
`control-emphasis` for emphasized actions and counters. Primary CTAs are this blue on every page; never hardcode their colors or override `--button-primary-*` for one surface.

For cross-surface stacking, use shared semantic `z-index` tokens instead of
local magic numbers. Current global layer tokens live in
`src/styles/theme.css` and should be the default source of
truth for:

- workbench chrome overlays
- popovers and menus
- toasts
- full-panel overlays
- dialogs and their backdrops

When a surface needs a new global layer, add a responsibility-named token to the
shared theme rather than introducing another raw `z-[12345]` value in app code.
Small component-internal stacking such as `z-1` on a pseudo-element can stay
local when it does not participate in global overlay ordering.

### Z-Index Design Rules

Treat `z-index` as an ordering system, not as a per-component escape hatch.

Use these rules:

- use shared global tokens when a layer can overlap content owned by another component, feature, portal, or renderer surface
- use package-local or component-local variables when the layer only needs to order parts inside one isolated surface
- keep local decorative layering simple; values such as `0`, `1`, `2`, or `3` are acceptable when they never compete with global overlays
- do not introduce new raw high values such as `9999`, `10000`, or `z-[12345]` in app code
- prefer a new responsibility-named token over “one bigger number” when an existing global layer is not sufficient

Questions to ask before adding or changing a layer:

1. Can this element ever overlap a portal, popover, toast, dialog, or another feature-owned overlay?
2. Is this a global interaction layer or only internal ordering inside one component?
3. Would another engineer understand the layer’s purpose from its token name alone?

If the answer to the first question is yes, the layer should almost always use a
shared global token.

### Current Global Layers

The current shared global `z-index` tokens are:

- `--z-workbench-chrome`
  Top or bottom workbench chrome rendered above window content but below global popovers and dialogs.
- `--z-workbench-genie`
  The genie animation layer that must stay above ordinary workbench chrome.
- `--z-popover`
  Cross-feature floating UI such as menus, switchers, and layout popovers.
- `--z-panel`
  Full-panel overlays such as workspace settings surfaces.
- `--z-panel-popover`
  Popovers or menus that are portaled from within a full-panel overlay and must stay above the panel but below dialog backdrops.
- `--z-dialog-overlay`
  Dialog backdrops that should dim or block panel surfaces beneath them.
- `--z-dialog`
  Dialog content rendered above dialog backdrops.
- `--z-dialog-popover`
  Floating controls or host-owned preview windows that must stay above dialog content and backdrop while remaining below tooltips.
- `--z-toast`
  Toast notifications that must remain visible above dialogs and their portaled controls while staying below tooltips.
- `--z-tooltip`
  Short hover/focus guidance that should stay above panels, drawers, and their popovers so clipped text can be inspected across overlay boundaries.

These tokens are intentionally semantic and ordered by responsibility, not by
visual implementation detail.

### Local Layering Rules

Local layers should stay local when they only solve ordering inside one bounded
surface. Good examples:

- a selected tile border inside one settings grid
- a resize handle above adjacent pane content inside one file manager surface
- a tooltip above its own dock icon inside one workbench dock
- background decorations behind launcher content

For these cases:

- prefer package-local variables such as `--workbench-z-dock-tooltip` or `--workspace-file-manager-dialog-overlay-z-index`
- keep the numeric scale tight and relative to the owning surface
- do not promote a local layer into the global theme unless another surface needs to reason about it

### Migration Rules

When touching existing code:

- replace raw high `z-index` values with the nearest existing semantic token when the layer is globally meaningful
- if no existing token matches, add a new one in `src/styles/theme.css` and document it here
- if the layer is local-only, prefer a package or component variable instead of a new global token
- remove transitional duplicate declarations such as a Tailwind `z-*` class plus an overriding inline `style.zIndex`

## Reusable Package Styling Rules

Reusable packages other than `@dokod/ui-system` should not create their own visual
systems. They should consume `@dokod/ui-system` primitives, icons, tokens, and
token-backed Tailwind utilities as their default styling model.

For reusable packages that render Tailwind utility classes, consumers are
responsible for including the package's consumed code in Tailwind source
scanning. Private workspace packages export their source; for example, a consumer
of `@dokod/workspace-file-manager` should include its source directory in the
Tailwind entrypoint or equivalent build
configuration:

```css
@source "../node_modules/@dokod/workspace-file-manager/src";
```

Within this monorepo, reusable packages that require consumer Tailwind scanning
should declare that requirement in their `package.json`:

```json
{
  "dokod": {
    "tailwindSourceRoot": "src"
  }
}
```

Tailwind source troubleshooting checklist:

- if a reusable package introduces new utility classes but the Web UI does not change at runtime, confirm the package declares `dokod.tailwindSourceRoot` when it renders runtime Tailwind classes
- confirm the Web renderer Tailwind entrypoint includes the package source path through `@source`

Package-local CSS in reusable packages is an exception, not the default. Add it
only when the package needs selectors, keyframes, or structural behavior that is
awkward to express through UI system primitives and Tailwind utilities.

When package-local CSS is necessary:

- use UI system CSS variables or Tailwind-facing semantic tokens
- keep the CSS structural and package-responsibility-specific
- do not define raw palette values, a second token layer, or app-specific visual roles
- do not include product styling, product copy, or app-specific state concepts
- document the public stylesheet entrypoint in the package README and package release docs

If a reusable package repeatedly needs visual primitives or new semantic tokens,
prefer moving that foundation into `@dokod/ui-system` before adding more
package-local CSS.

## Design Foundation Compliance

All components promoted into `@dokod/ui-system` must fully follow the
existing design foundations owned by this package. Promotion must align with the
shared token model, theme variables, spacing rhythm, radius scale, typography,
surface language, focus states, disabled states, and the existing `base`
primitive vocabulary.

Do not introduce a second visual language during promotion. Avoid raw palette
values, ad hoc spacing scales, local radius conventions, duplicate button or
field treatments, or component-specific CSS that should be expressed through
existing tokens or primitives.

Current shared control contracts (full decision matrix in [`DESIGN_SPEC.md`](./DESIGN_SPEC.md)):

- [Button surfaces](docs/contracts/button-and-actions.md) use flat fills with no sheen, bevel or drop shadow. Keep the same size when switching between action variants.
- routine `Input`, `SearchInput`, `Textarea`, `SelectTrigger`, `Combobox`, and
  `fieldTriggerClassName` surfaces use `--radius-input` (8px; compact `size="sm"`
  uses `--radius-control`, 7px) and flat hairline tokens (`--surface-well`,
  `--surface-well-border`, zero inset shadow) with focus elevation to `--card`
  and `--border-focus`
- `SegmentBar` uses the canonical borderless track (`10px` `--radius-row`,
  `--surface-segment-track` + `--surface-segment-track-shadow`, `p-[3px]`,
  flat in both themes, zero track/thumb outlines) with a
  concentric `7px` (`--radius-control`) flat active thumb
  (`--surface-segment-active` + `--surface-segment-active-shadow`) and
  `--surface-segment-inactive-fg` inactive labels across all switchers, at 32px
  compact / 34px default heights
- `Card` surfaces use `--radius-card` (12px), flat `--card` fill, uniform 1px
  `--border-1` hairline, and zero drop shadow or top inner bevel, exporting
  `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`, and
  `CardPrimaryAction`
- `PageHeader` owns both `bar` and `editorial` page headers; `SettingRow` owns
  hairline preference rows; `StatusBadge` owns shape-coded status tags; `Badge`
  owns `outline` metadata and `emphasis` tags; `Empty` owns `plain` and solid
  1px `boxed` empty states (zero dashed borders)
- chrome icon buttons stay compact, transparent by default, and use the shared
  chrome text/hover states rather than app-local canvas colors
- destructive controls use semantic danger tokens such as `--state-danger` and
  `--state-danger-hover`
- `UnderlineTabs` labels and counts use `font-medium`, so English contexts
  render at `font-weight: 500`; CJK contexts remain aligned through the global
  CJK emphasis rule

After a component is promoted, start an independent design-foundation review
subagent before reporting completion. Give the subagent the promoted component
files, source usage, selected states, and this document. The subagent should verify that the component follows the design
foundation and report any drift. If a subagent cannot be started in the current
environment, report the verification as blocked instead of claiming full
design-foundation compliance.

## Component Rules

- `base` primitives should stay low-level and presentation-focused
- `business` components may include reusable business display semantics, but
  must stay host-agnostic and side-effect-free
- `web/packages/ui-system` is the repository's shared Radix and shadcn host package
- for primitives that exist in the shadcn registry, start from shadcn CLI output targeted at `web/packages/ui-system`; do not hand-author a fresh component body when the upstream primitive can be downloaded
- keep `web/packages/ui-system/components.json` healthy enough that `pnpm dlx shadcn@latest add <component> -c web/packages/ui-system` remains the default acquisition path
- treat CLI-generated source as the canonical starting point; repository-specific edits should stay narrow and mechanical, such as package import aliases, stable family exports, icon-layer routing, and token-backed class adjustments
- if a desired primitive is not available from shadcn, prefer composing directly from `radix-ui` inside `web/packages/ui-system` and document that exception in the change review or follow-up docs
- if the current package structure makes CLI acquisition awkward, fix the host package structure or configuration first instead of silently replacing the workflow with a handwritten primitive
- keep primitive APIs close to upstream shadcn patterns unless product-specific constraints require a deviation
- do not place app-specific workflows such as launcher flows, workspace
  registration, or route-owned panels in the shared package
- do not add new hardcoded user-visible copy inside `@dokod/ui-system`
  components when the text can be supplied by props, `labels`, `title`,
  `description`, or `children`; keep translation lookup and copy selection in
  the caller
- export UI-system components through explicit public family entries; do not expose implementation file paths
- only move a component into `@dokod/ui-system` when it is a real
  visual-system primitive or reusable business display component with more than
  one plausible consumer

### Primitive Sourcing Workflow

Use this workflow when adding or replacing a shared primitive:

1. Run shadcn CLI against `web/packages/ui-system` when the primitive exists in the registry.
2. Keep the downloaded component body as the baseline implementation.
3. Apply only the minimum package-specific adaptation required to satisfy repository rules.
4. Export the primitive through a declared family entry.

Repository-specific adaptation is allowed for:

- replacing direct third-party icon imports with `@dokod/ui-system` icon exports
- switching import aliases to package-local `#components`, `#icons`, or `#lib` paths
- aligning classes with shared CSS tokens or other repository-owned boundary rules

Repository-specific adaptation is not a reason to skip CLI acquisition. The rule of thumb is:

- download first
- adapt second
- do not handwrite the primitive body from scratch unless there is no upstream shadcn primitive to start from

### Expressive & Bencho MCP Sourcing Workflow

Use this workflow when adding Bencho-grade expressive motion or chromatic components under `src/expressive/<family>/`:

1. Search candidates via **Bencho MCP** (`list_categories`, `search_blocks`, `get_block`) and inspect the block's license header.
2. Branch strictly on open-source license compliance (ADR 0001 Route 1):
   - **MIT blocks** (e.g. `ToastStack`, `Palette`): may be adapted directly into `src/expressive/<family>/` and attributed in `web/packages/ui-system/NOTICE`.
   - **Bencho Pro blocks**: never copy or redistribute Pro block source in this open-source repository. Extract the interaction state machine, spring physics, and visual choreography, then write a clean-room implementation using `motion/react` (`DOKOD_SPRINGS`) and dokod's OKLCH/FX tokens.
3. Wire all styling exclusively to `theme.css` semantic, Bencho monochrome (`--ink-wash-*`, `--ink-solid`), chromatic (`--chroma-*`, `--viz-1..8`), FX (`--fx-*`), or Bencho bridge (`--ink`, `--fill-on`, `--fill-slab`, `--pane-edge`, `--signal`) tokens — zero raw `#hex`/`rgb`/`rgba` literals, and zero neon tinted card backgrounds.
4. Remove hardcoded demo state and English strings; accept data, labels, and callbacks via typed props and children; honor `prefers-reduced-motion: reduce` and keyboard navigation.
5. Export the component via `./expressive/<family>` in `web/packages/ui-system/package.json` and add a dual-theme interactive demo to `/workbench/ui-showcase`.

### Business Component Workflow

Use this workflow when promoting reusable business UI:

1. Reuse existing `base` and `business` components when they cover the need.
2. Keep host state, side effects, data loading, routing, and daemon calls in the
   original app or package.
3. Extract only the reusable display surface and typed callback contract.
4. Compose `base` primitives for controls, overlays, cards, icons, and layout
   affordances.
5. Replace the original duplicated UI with a stable public import from
   `@dokod/ui-system`.

Business components should look like controlled React components:

```tsx
<WorkspaceSummaryCard
  workspace={workspace}
  status={workspaceStatus}
  disabled={!canOpenWorkspace}
  onOpen={handleOpenWorkspace}
/>
```

They should not reach back into the host:

```tsx
useWorkspaceStore();
useNavigate();
invokeDaemon();
fetch("/api/workspaces");
localStorage.setItem("workspace", id);
```

## Promotion Review Gate

Use this gate for every base or business component promotion. It adapts
frontend design review practice to dokod's product standard; do not import
general marketing, portfolio, or decorative frontend heuristics into the shared
workbench system.

### Frictionless

- The migrated consumer preserves the original task path and interaction count
  unless the user approved a behavior change.
- Primary, secondary, destructive, cancel, and recovery actions keep their
  visual hierarchy and remain reachable by keyboard.
- The shared component does not introduce dead ends, hidden required steps, or
  new caller-owned state requirements.

### Quality Craft

- Selected states have before/after visual parity evidence from the source
  route or smallest reproducible view.
- The implementation uses existing `@dokod/ui-system` primitives and
  canonical tokens before adding component-local CSS.
- Light, dark, focus-visible, hover, disabled, invalid, selected, loading, and
  reduced-motion states are covered when they exist in the public contract.
- Layout, density, spacing, radius, typography, icon sizing, border, color,
  opacity, shadow, and responsive behavior have no unapproved drift.
- Any intentional delta is named, justified, and reported as approved rather
  than hidden inside the promotion.

### Trustworthy

- Loading, empty, disabled, error-like, and permission-limited states keep clear
  labels and actionable recovery where the source had them.
- AI-generated or inferred content keeps provenance, confidence, or disclaimer
  treatment host-owned and visible when applicable.
- Error copy and status labels are supplied by the caller or labels props; the
  shared component must not invent product policy or workflow meaning.
- New user-visible copy should enter the component boundary through props,
  labels, or children rather than new hardcoded strings inside the shared
  component.
- The component boundary leaves daemon, Electron, router, persistence, query,
  filesystem, polling, i18n lookup, and workflow orchestration in the host.

Report the promotion review in this structure:

- context: component layer, source usage, user task, selected states, and
  intended reuse surfaces
- summary: pass, needs work, or blocked
- pillar assessment: Frictionless, Quality craft, Trustworthy
- design-system compliance: tokens, primitives, stable exports, and public
  imports
- issues: blocking, major, and minor, with concrete file references
- validation: exact commands and results
- risks: uncovered states, unavailable visual evidence, unresolved subagent
  review, or approved visual deltas.

## Icon Rules

- renderer-visible icons should have a declared icon family entry and remain exported through the aggregate icon barrel
- promoted components must consume icons from
  declared `@dokod/ui-system/icons/<family>` entries; do not leave inline SVG/data URI icons,
  app-local icon assets, or direct third-party icon imports in promoted UI
- generic system icons may wrap a third-party icon set
- product marks and custom status glyphs should live as local SVG components in the package
- icons should default to `currentColor` unless a specific token-driven treatment is required

## Review Heuristics

When reviewing a change under `web/packages/ui-system`, prefer these checks:

- is the new export responsibility-named and stable enough to support for a while
- does the family entry reduce the development import graph without exposing implementation files
- is a proposed helper really part of primitive support, or should it stay local to one app
- does the change make the package easier to consume without exposing its folder layout

## Review Questions

When reviewing a change under `web/packages/ui-system`, ask:

1. Is this a visual-system concern or an app-specific component?
2. Does this change preserve CSS tokens as the source of truth?
3. Is the package API still narrow, stable, and responsibility-named?
4. Would this be clearer if it stayed local to one app instead?
5. Are consumers using declared public family entries?

`MentionPill.icon` is an optional caller-owned visual slot. Identity consumers
compose the shared `Avatar` through this slot so image sizing and delivery remain
owned by Avatar; omitted slots retain the existing URL and resource-icon behavior.

## Themed images and code

`ThemedImage` renders a native image and omits `src` when the source is empty.

`HighlightedCode` owns language loading, bounded tokenization caches, plain-text
fallback and dual-mode code/diff rendering. Agent transcripts and chat messages use
the same component. Canonical colors live in `styles/code-tokens.css`; the
generated Shiki palette and CSS consume those tokens. Unknown languages,
large blocks and failed highlighter loads retain readable plain text.

Model option submenus may opt into `DropdownMenuSubContent mobilePresentation="anchored"` to keep the parent sheet visible and use the existing floating menu surface. The default remains `page`; desktop presentation is unchanged. Anchored submenus retain Radix selection, focus and viewport collision handling.

For full-width phone setting rows, compose a nested root DropdownMenuContent with `mobilePresentation="anchored"`, `mobileNesting="floating"`, and vertical `side` placement. This retains the parent sheet while allowing viewport collision handling above or below the trigger. The default nesting remains `page`. Lateral SubContent is for triggers with space to their sides.
