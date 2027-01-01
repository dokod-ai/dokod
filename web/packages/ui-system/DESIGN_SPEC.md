# @dokod/ui-system Design & Maintenance Specification

`@dokod/ui-system` is the single source of truth for dokod frontend design tokens, theme stylesheets, icons, motion utilities, optional Web Audio cues, and React primitives. Every application page (`web/apps/*`) must consume this package rather than introducing a second token layer, copying shared controls into feature CSS, or inventing a second interaction style for an existing pattern.

For package boundaries, shadcn/Radix sourcing, and promotion gates, also see [`ui-system.md`](./ui-system.md) and [`AGENTS.md`](./AGENTS.md). For Workbench layout width tiers, drawer header slots, list/card patterns, anti-jump motion, and Landing guidelines, see `.agents/skills/ui-system/SKILL.md`.

---

## 1. Core Design Philosophy (Precision Editorial Surface)

dokod Workbench pairs a calm, high-legibility **Precision Editorial Surface** with tactile **Bencho-grade motion**. The visual system uses **one canonical dual-theme specification** (`light`, `dark`, and `system` via `data-theme`) with no configurable brand color presets:

1. **Single Canonical Dual-Theme Calibration (Apple Pure White Light & ChatGPT Graphite Dark)**:
   - Light Mode and Dark Mode are independently calibrated for long-horizon reading comfort and crisp plane separation rather than mechanically inverted:
   - **Light Mode (Apple Pure White `#FFFFFF` Shell + ChatGPT Neutral `#F5F5F5` Thread + Calm Blue)**:
     - Pure white (`#FFFFFF`) primary stage, borderless topbar, right companion rail, cards, composer, popovers, and drawers (full-height top-aligned right-rail vertical divider on the Assistant home screen).
     - Soft light gray (`#FAFAFB` / `#F5F5F7`) left navigation rail and inset specification wells (`--surface-inset`).
     - Auxiliary text and placeholders use the ink ladder in §2.1. Chat uses `#5d5d5d` for secondary text.
     - Crisp 1px hairlines: `rgb(0 0 0 / 8%)` subtle (`--border-1`), `#D2D2D7` strong (`--border-2`), `#B8B8BF` hover (`--border-3`).
     - Calm desaturated dokod blue (`#3B6CC8` fill, `#305DB4` hover, `#2F5DB5` link ink).
     - Management page actions use `--radius-button-action` (8px). Primary actions use a blue fill and white text. Agent conversations, dialogs, plan pages and the composer send button use the same primary fill.
   - **Dark Mode (ChatGPT Graphite)**
     - The left navigation rail frames a lighter reading canvas and right companion panel. A full-height divider separates the conversation from the panel. The Assistant reading canvas uses the conversation palette in section 2.2.
     - Cards and menus use a raised surface. Translucent hairlines and interaction fills preserve boundaries on nested surfaces. The field and segmented track sit below the card in luminance. See §2.1.
     - Calm dokod blue (`#3A66BD` Task Thread user bubbles and active thread signal, `#4874C9` hover; `#8AB0F2` links inside assistant bubbles).
     - Clean control surfaces: primary CTAs (`Button variant="default"`) use the same calm blue in every surface (`#3A66BD` -> `#4874C9` hover, `#FFFFFF` ink, `--radius-button-action: 8px`), while checked `Switch` uses dark calm blue (`#4874C9` track / `#FFFFFF` thumb) over `#3A3C40` unchecked tracks; dokod blue (`#3A66BD`) is also used for dialogue user bubbles, links, and active thread signals.
2. **Flat Tonal Planes & Uniform 1px Hairlines (Zero Skeuomorphism)**:
   - No sunken cavity shadows (`--surface-well-shadow: none`), no top inner catchlight bevels (`--button-primary-bevel: none`), no vertical glossy button/thumb gradients (`--control-surface-sheen: none`, `--button-primary-sheen: none`, `--surface-segment-active-sheen: none`), no card drop shadows (`--shadow-card-subtle: none`), and no colored washes or corner glows on cards.
   - Cards separate cleanly from the canvas through flat surface contrast and uniform 1px hairlines (`--border-1` resting -> `--border-2` hover). Only floating overlays (`Popover`, `MenuSurface`, `Dialog`, `Drawer`, `Toast`) and the Light-mode composer/active-pill carry diffuse elevation rings.
   - Outline and secondary controls use calm tonal hover (`--control-soft-hover` + `--control-border-hover`) rather than jarring color inversions.
3. **Three-Step Chat Surface Ladder**:
   - Assistant replies default to bubble mode (`data-assistant-message-style="bubbles"`, aligned across `index.html`, `boot-prefetch.inline.js`, and `defaultPreferences`) for new users, with an opt-in plain canvas mode (`plain`) in Appearance settings that preserves existing users' saved preference. Tables and code blocks have a separate surface and a 1px outline at 5% black in light mode and 9% white in dark mode. Section 2.2 defines the palette.
4. **Two-Layer Component Architecture & Bencho Data Chroma**:
   - **Foundation Layer (`@dokod/ui-system/components/*`)**: Radix UI + shadcn primitives with flat surfaces, 1px hairlines, restrained concentric geometry, keyboard navigation, and IME safety.
   - **Expressive Layer (`@dokod/ui-system/expressive/*`)**: Powered by `motion` (MIT, `motion/react`), unified `DOKOD_SPRINGS`, monochrome container washes (`--ink-wash-*`), vivid cool-to-warm data chroma (`--chroma-*`, `--viz-1..8`), and optional `@dokod/ui-system/sound` cues (default OFF). High-chroma tokens appear exclusively on segmented data bars, 8px swatch dots inside monochrome chips, and bare semantic icons.
5. **Swiss Editorial Typography & Zero Middle-Dot Separators**:
   - `Inter` (Latin and numerals) + native system CJK face (`PingFang SC` / `Hiragino Sans GB` / `Microsoft YaHei`) + `JetBrains Mono` / `Geist Mono` for identifiers, metrics, keycaps, schedules, and code.
   - All numeric readouts, counters, timestamps, and progress meters use `tabular-nums`. Section eyebrows use `.type-eyebrow` (`10.5px / 14px`, mono uppercase, `+0.08em` tracking); numeric KPIs use `.type-metric`.
   - **Zero Middle-Dot Separators (`U+00B7`)**: Never separate metadata fields with middle dots. Use layout gaps, distinct badges, hairline dividers, spaces, commas, or dashes.
6. **One Capability, One Interaction Style**:
   - The same user task must always use the same control primitive across all pages, tabs, dialogs, and states. Never swap widget types based on option count, loading state, or current value (except documented responsive rules such as `ReasoningLevelPicker`).

---

## 2. Token Architecture

Tokens live in two authoritative files inside `@dokod/ui-system`:

- `src/tokens/renderer-theme.json` -> synchronized 1:1 into `src/styles/generated/renderer-theme.css` (core renderer rail, canvas, card, and ink tokens).
- `src/styles/theme.css` (complete semantic surface, hairline, ink, button, switch, status, radius, spacing, motion, expressive data palette, and z-index tokens).
- Application stylesheets (`web/apps/workbench/src/styles.css`, `surfaceTheme.css`) must **never** re-declare conflicting root surface tokens (`--background`, `--background-panel`, `--card`, `--popover`, `--border-1`).

> **3-Block Theme Sync Rule**: Every theme-dependent CSS variable in `theme.css` must be defined identically across **all three** blocks: `:root` (Light), `:root[data-theme="dark"]` (Explicit Dark), and `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ... } }` (System Dark).

### 2.1 Dual-Theme Surface, Hairline, Control & Ink Matrix

| Role | Token | Light Mode (Apple Pure White) | Dark Mode (ChatGPT Graphite) |
| --- | --- | --- | --- |
| Primary Stage / Canvas | `--background` / `--background-session-flow` | `#ffffff` | `#18191b` |
| Left Navigation Rail / Topbar | `--background-panel` / `--background-rail` / `--background-topbar` | `#f5f5f7` / `#fafafb` / `#ffffff` | `#0f0f10` / `#0f0f10` / `#18191b` |
| Right Companion Rail | `--background-thread-sidepanel` | `#ffffff` | `#18191b` |
| Elevated Card / Dialog / Popover | `--card` / `--popover` / `--background-fronted` | `#ffffff` | `#27282b` |
| Card Hover Surface | `--card-hover-bg` | `#fafafc` | `#2e3034` |
| Inset Spec Well / Quiet Surface | `--surface-inset` / `--surface-quiet` | `#f5f5f7` | `#141517` |
| Static Fill / Skeleton | `--transparency-block` | `rgb(0 0 0 / 4%)` | `rgb(255 255 255 / 5%)` |
| Subtle Hover / Active Surface | `--background-hover` / `--background-active` | `rgb(0 0 0 / 4.2%)` / `rgb(0 0 0 / 12%)` | `rgb(255 255 255 / 9%)` / `rgb(255 255 255 / 16%)` |
| Nav Active Pill & Shadow | `--nav-active-bg` / `--nav-active-shadow` | `rgb(0 0 0 / 9%)` / `none` | `rgb(255 255 255 / 13%)` / `none` |
| Input / Well Surface | `--field-bg` / `--surface-well` | `#ffffff` / `#f5f5f7` | `#1e1f22` / `#141517` |
| Segmented Track / Active Thumb | `--surface-segment-track` / `--surface-segment-active` | `#f0f0f3` (flat borderless track) / `#ffffff` | `#141517` (flat borderless track) / `#3a3c43` (flat, zero border/bevel) |
| Hairline Subtle / Strong / Hover | `--border-1` / `--border-2` / `--control-border-hover` | `rgb(0 0 0 / 8%)` / `#d2d2d7` / `#b8b8bf` | `rgb(255 255 255 / 9%)` / `#343538` / `#54565a` |
| Primary Ink / Strong Ink | `--text-primary` / `--text-primary-strong` | `#1d1d1f` / `#1d1d1f` | `#ececf1` / `#ffffff` |
| Secondary / Tertiary / Disabled Ink | `--text-secondary` / `--text-tertiary` / `--text-disabled` | `#59595e` / `#6e6e73` / `#a1a1a6` | `#d1d1d1` / `#a4a5a9` / `#5e6168` |
| Placeholder | `--text-placeholder` | `#737378` | `#94979e` |
| Primary CTA Button Fill / Hover / FG | `--button-primary-bg` / `-hover` / `-fg` | `#3b6cc8` / `#305db4` / `#ffffff` | `#3a66bd` / `#4874c9` / `#ffffff` |
| Outline Button Fill / Hover / Border | `--control-surface-bg` / `--control-soft-hover` / `--control-border` | `#ffffff` / `#f5f5f7` / `#d2d2d7` | `#27282b` / `#2e3034` / `#424449` |
| Switch Off Track / Thumb | `--switch-unchecked-bg` / `--switch-unchecked-thumb` | `#d2d2d7` / `#ffffff` | `#3a3c40` / `#d1d1d1` |
| Switch On Track / Thumb | `--switch-checked-bg` / `--switch-checked-thumb` | `#3b6cc8` / `#ffffff` | `#4874c9` / `#ffffff` |

### 2.2 Chat Conversation Surface Ladder

The main Assistant transcript maps the `@dokod/ui-system` palette to local chat
variables in `assistant.css`. New users default to bubble mode
(`assistantMessageStyle: "bubbles"`), while existing users' saved `plain`
preference is preserved; bubble and plain modes share the same reading ink.
In dark mode, paragraphs and list items use `0.01em` letter spacing
(`--transcript-prose-tracking`). Code, tables and tabular numbers retain their native spacing.
Task detail shares the main transcript's line height, `text-autospace` and inline code geometry (at least 12.5px, no border). Tables fill the reading width and wrap long cells at 13px or larger; a 6.5em minimum cell width makes tables with many columns scroll.

| Chat Layer | Token | Light Mode | Dark Mode |
| --- | --- | --- | --- |
| Reading Canvas | `--chat-canvas-bg` | `#ffffff` | `#18191b` |
| User Message Bubble / FG | `--transcript-prompt-bg` / `--transcript-prompt-fg` | `#3a66bd` / `#ffffff` | `#405f96` / `#f1f4fa` |
| Assistant Message Bubble | `--chat-assistant-bubble-bg` | `#f5f5f5` | `#262626` |
| Assistant Prose / Bold Ink | `--transcript-prose` / `--transcript-strong` | `#292b30` / `#1d1d1f` | `#f6f6f6` / `#ffffff` |
| Task Metadata / Choices | `--transcript-meta` / `--transcript-choice` | `#696b70` / `#51545b` | `#a4a5a9` / `#bfc3cb` |
| Origin Band | `--transcript-origin` | `#f1f2f4` | `#292a2d` |
| Top Reasoning Trace Band | `--chat-task-band-bg` / `--chat-surface-quiet` | `#f5f5f5` | `#27282b` |
| Nested Deliverable Card / Hover | `--chat-card-bg` / `--chat-card-hover-bg` | `#ffffff` / `#fafafa` | `#191b1e` / `#2b2c30` |
| Nested Action Chip / Hover | `--chat-control-fill` / `--chat-control-fill-hover` | `#ffffff` / `#f7f7f7` | `#27282b` / `#1e1f22` |
| Thread Primary CTA / FG | `--button-primary-bg` / `--button-primary-fg` | `#3b6cc8` / `#ffffff` | `#3a66bd` / `#ffffff` |
| Inline Code / Underlined Link | `--transcript-inline-code` / `--chat-link` | `#34363b` / `#2c54a3` | `#ffffff` / `#8ab0f2` |
| Code Block Background | `--transcript-block-bg` | `#ffffff` | `#222326` |
| Composer Field | `--chat-field-bg` | `#f6f6f6` | `#27282b` |

### 2.3 Canonical Brand Signal & Semantic Status Palette

| Role | Light Value / Tint | Dark Value / Tint | Tokens |
| --- | --- | --- | --- |
| Calm dokod Blue Signal | `#3b6cc8` (hover `#305db4`, ink `#2f5db5`) / `rgb(59 108 200 / 9%)` | `#3a66bd` (hover `#4874c9`, ink `#7ca3e8`) / `rgb(58 102 189 / 16%)` | `--dokod-brand`, `--dokod-brand-hover`, `--dokod-brand-ink`, `--dokod-brand-soft`, `--dokod-brand-border` |
| Success / Online | `#2f7249` (dot `#3f8c5e`) / `#eef5f0` | `#82b890` (dot `#74ae84`) / `rgb(130 184 144 / 12%)` | `--status-ok-fg`, `--status-success-strong`, `--status-online`, `--status-ok-bg`, `--status-ok-border` |
| Warning / Pending | `#9a5b1e` / `#faf3ea` | `#c99b4f` (text `#d4a962`) / `color-mix(in srgb, #c99b4f 15%, transparent)` | `--state-warning`, `--status-warning-strong`, `--surface-warning-subtle` |
| Danger / Destructive | `#b5383c` / `#f9eeee` | `#c96b67` (text `#df8884`) / `color-mix(in srgb, #c96b67 16%, transparent)` | `--state-danger`, `--status-danger-strong`, `--on-danger` |
| Info / Link | `#2f5db5` / `rgb(59 108 200 / 9%)` | `#7ca3e8` / `rgb(124 163 232 / 14%)` | `--status-info-strong`, `--text-link`, `--surface-info-subtle` |

### 2.4 Bencho Monochrome Washes, Data Chroma & Variable Bridge

Expressive data visualizations and Bencho-derived widgets keep 95% of surface area monochrome and concentrate chroma strictly on data bars, 8px legend dots, and bare status icons (3-block synced in `theme.css`):

- **Monochrome Container Washes**: `--ink-wash-4`, `--ink-wash-6`, `--ink-wash-10`, `--ink-wash-16`, `--ink-solid` (`#1d1d1f` Light / `#ffffff` Dark), and `--ink-on-solid` (`#ffffff` Light / `#171717` Dark).
- **Bencho Cool-to-Warm Data Chroma (`--viz-1..8`)**:

| Role / Hue | Token | Light Value | Dark Value | Primary Usage |
| --- | --- | --- | --- | --- |
| Cobalt Blue | `--chroma-blue` | `#3b6cc8` | `#5a87d6` | `--viz-1`, primary series |
| Muted Orchid | `--chroma-orchid` | `#9d70b5` | `#b38cc9` | `--viz-2`, files and models |
| Terracotta Orange | `--chroma-orange` | `#c77542` | `#cf8a5e` | `--viz-3`, tools and actions |
| Muted Amber | `--chroma-amber` | `#c2933f` | `#c99b4f` | `--viz-4`, queues and warnings |
| Sage Green | `--chroma-green` | `#3f8c5e` | `#74ae84` | `--viz-5`, memory and success |
| Muted Brass | `--chroma-lemon` | `#c2ae4e` | `#c9bc6b` | `--viz-6`, highlights |
| Muted Crimson | `--chroma-red` | `#c24d4f` | `#c96b67` | Error bars and bare error icons |
| Signal / Pick / Guide | `--chroma-signal` / `-pick` / `-guide` | `#2f5db5` / `#3b6cc8` / `#b85c77` | `#99bdff` / `#5a87d6` / `#c97b92` | Focus cue, `--viz-7`, `--viz-8` |

- **Official Bencho Variable Bridge**: `theme.css` maps `--ink`, `--ink-2`, `--on-ink`, `--fill-on`, `--fill-slab`, `--pane-edge`, and `--signal` directly to canonical dokod tokens across all three theme blocks.
- **Compact Reasoning Effort Bayer Slider Tokens (`--reasoning-slider-*`)**: Three-block synced Cobalt to Soft Periwinkle Iris ramp (`--reasoning-slider-left-low/mid/peak`, `--reasoning-slider-right-low/mid/peak`, `--reasoning-slider-highlight-a/b`, `--reasoning-slider-spark-primary/secondary`, `--reasoning-slider-accent`, `--reasoning-slider-accent-deep`, `--reasoning-slider-accent-ink`, `--reasoning-slider-brain-from/to`, `--reasoning-slider-thumb-shadow`). Keeps Low through High in pure dokod Cobalt and introduces a restrained low-saturation periwinkle-iris transition toward the leading thumb edge on Extra High through Max/Persistent.

### 2.5 Adaptive Radii, Geometry, Motion & Typography Scale

| Category | Token / Class | Value | Usage |
| --- | --- | --- | --- |
| Action Button Radius | `--radius-button-action` | `8px` | Primary (`default`), outline and `brand-soft` buttons in both themes |
| Radius | `--radius-badge` | `5px` | `Badge`, `StatusBadge`, `<kbd>`, `Checkbox`, micro tags |
| Radius | `--radius-avatar-sm` | `6px` | Small square avatars and glyph tiles |
| Radius | `--radius-control` | `8px` | Icon buttons and compact ghost/secondary controls |
| Radius | `--radius-input` | `8px` | `Input`, `Textarea`, `SearchInput`, `SelectTrigger`, `Combobox` |
| Radius | `--radius-row` | `10px` | `SegmentBar` and `ThemeSwitch` flat tracks (`p-[3px]` -> `7px` concentric inner thumb), list rows |
| Radius | `--radius-card` | `12px` | `Card`, `MenuSurface`, connector rows, Cloud Computer cards, workspace cards, popovers |
| Radius | `--radius-composer` | `14px` | Conversation prompt composer shell |
| Radius | `--radius-dialog` | `14px` | `Dialog`, `Drawer` |
| Height | `--control-xs` / `-sm` / `-md` / `-lg` / `-xl` | `24px` / `28px` / `32px` / `36px` / `40px` | Dense toolbar icons, compact actions, default buttons & form controls (`Input` / `SearchInput` / `SelectTrigger` / `Combobox` / `DatePicker`), large form controls, large standalone inputs |
| Motion | `--duration-micro` / `-tactile` / `-press` / `-overlay` / `-overlay-exit` / `-surface` / `-expand` / `-split` / `-split-exit` | `100ms` / `120ms` / `150ms` / `160ms` / `110ms` / `200ms` / `240ms` / `240ms` / `180ms` | Instant state cues, hover/border transitions, press & tab fade, overlay open/close, surface settle, height reveal & split drawer glide |
| Easing | `--ease-mechanical` / `--ease-out` / `--ease-out-quart` / `--ease-drawer` / `--ease-detent` / `--ease-spring` | `cubic-bezier(0.2,0,0,1)` / `(0.23,1,0.32,1)` / `(0.22,1,0.36,1)` / `(0.32,0.72,0,1)` / `(0.23,1,0.32,1)` / `(0.22,1.04,0.36,1)` | Crisp snap, standard settle, smooth settle, drawer glide, zero-bounce detent, restrained spring (`<= 1.04` overshoot) |
| Grid | `--grid-columns` / `--grid-gutter` / `--grid-margin-x` | `12` / `16px` / `24px` | Standard 12-column editorial page grid (`--layout-content-max-width: 1136px`) |
| Type | `.type-eyebrow` | `10.5px / 14px`, mono, uppercase, `+0.08em` | Group headings and rail section eyebrows |
| Type | `.type-metric` | `tabular-nums`, `-0.025em`, weight `500` | KPI counts, durations, credits, percentages |

---

## 3. Base Workbench Layout & Navigation Architecture

All dokod Workbench screens share one calm **Three-Pane Precision Studio Shell** with uniform 1px hairline boundaries (`--border-1`):

| Region | Width / Height | Light Surface | Dark Surface | Responsibilities & Rules |
| --- | --- | --- | --- | --- |
| **Left Navigation Rail** | `192px` (`<=1366px`) / `208px` (`1367–1919px`) / `220px` (`>=1920px`) expanded; `62px` collapsed | `#FAFAFB` (`1px` right hairline) | `#0f0f10` (`1px` right hairline) | Primary navigation capsules (`doko` and `Computers & Agents`, then below a divider `Chat Channels`, `Automations`, `Extensions`); a collapse handle on the right edge; bottom footer with the Account avatar row, and the global search entry and settings button to its right. Every entry except `doko` and `Computers & Agents` can move between the rail and the Account Popover. Active capsule defines the global navigation/section selected-state standard (`--radius-pill`, `--nav-active-bg`, `--nav-active-shadow: none`, `--text-primary-strong`, weight `500`, sliding indicator). |
| **Account Popover** | `288px` wide, bottom-left anchored | `#FFFFFF` (`--border-2` + shadow) | `#282828` (`--border-2` + shadow) | User identity header with the `Sign out` button, inset Credits balance card (`--surface-inset` + flat full-width primary CTA), the navigation entries that are not in the rail (`Drive` and `Usage` by default), and community and website links. |
| **Quiet Topbar** | `56px` height | `#FFFFFF` (borderless bottom, full-height right divider on Assistant home) | `#18191b` (borderless bottom, full-height right divider on Assistant home) | Left: contextual thread tabs (with execution status dots and trailing unread counts) or page title; Right: contextual actions, such as the voice call, browser activity and the opened-content toggle. Zero floating glass pill bars. |
| **Primary Stage** | Fluid (`min-width: 0`) | `#FFFFFF` | `#18191b` | Assistant transcript and composer share the reading width defined in [ui-system.md](ui-system.md). Management pages (`Computers & Agents`, `Chat Channels`, `Automations`, `Extensions`, `Drive`) render within the 12-column editorial container (`max-width: 1136px`, `24px` outer padding, `16px` gutter). |
| **Minimal Composer** | Centered in stage | `#ffffff` | `#27282b` | The main prompt uses 24px corners at rest and 18px for multiline or attached content. A single button press accompanies message insertion. |
| **Right Companion Panel** | `300–360px` default (`max: 480px`, resizable; main conversation reserve `>= 520px` default / `440px` drag hard floor) | `#FFFFFF` (`1px` left hairline) | `#18191b` (`1px` left hairline) | Docked contextual companion toggling between `Tasks` (running/recent Agent tasks) and `Inbox` (triaged items with priority left bar), with an optional `Outputs` tab that is off by default. When the panel has no room to dock, its toggles sit above the conversation. See workbench-layout-and-panels.md. |
| **Detail Drawer** | Tiered width (`narrow`: `480px`, `min: 360px`, main `≥520px`; `conversation`: `clamp(600px, 52%, 760px)`, overlay `720px`, `min: 420px`, main `≥480px`; `code-preview`: `clamp(640px, 54%, 920px)`, overlay `840px`, `min: 440px`, main `≥460px`; `web-preview`: `clamp(768px, 60%, 1080px)`, overlay `960px`, `min: 440px`, main `≥440px`) | `#FFFFFF` (`1px` left border + `--shadow-side-panel`, no scrim) | `#18191b` (`1px` left border + `--shadow-side-panel`, no scrim) | Non-modal (`modal={false}`, `withOverlay={false}`) docked split or right-sliding inspection drawer (`.dokod-detail-drawer`, square corners, `14px 20px` header, `--z-panel`) reusing the same tier width across split/overlay modes, with per-tier width persistence (`dokod.right-panel.width.<tier>`) and 3-slot topbar controls (2–4 visible icon buttons, `CollapseLinedIcon` to collapse). See workbench-layout-and-panels.md. |

HTML previews use the full available viewport. The host owns themed chrome and the divider. Authored layouts own content insets and scrolling. Keep website breakpoints, file routing and device frame geometry intact. See preview layout and acceptance cases.

### Surface Card & Unified Functional Page Grid Standards

All non-Assistant functional pages (`Computers & Agents`, `Chat Channels`, `Automations`, `Extensions`, `Drive`) follow one **8px modular (`u = 8px`) 12-column editorial grid** (`max-width: 1136px`, `12 × 80px + 11 × 16px`, outer `1184px`) inside a named container (`container: page-stage / inline-size`):

- **Vertical Modular Rhythm (`3u : 8u : 3u` header frame)**:
  - Outer page frame padding: `24px` (`3u`) top, `24px` (`3u`) inline, `48px` (`6u`) bottom (`16px / 16px / 32px` at `<= 679px`).
  - `PageHeader` (`variant="editorial"`): `md:items-start` locking the `32px` (`4u`) title row (`size-8` icon + `22px / 32px` heading) flush with `32px` (`--control-md`) `SegmentBar` and primary `Button` controls (`0px` height delta), followed by an `8px` (`1u`) gap and `24px` (`3u`) subtitle line (`64px` = `8u` total header height) and `24px` (`3u`) bottom margin (`--page-header-gap`). `PageHeaderTrailing` puts shell entries, such as the browser activity icon, at the right end of the title row.
  - **`PageHeader` Spatial Stability (`controls` + `actions`)**: Never conditionally mount or unmount `actions` beside a `SegmentBar` across tab switches or empty states, which shifts the switcher horizontally beneath the pointer. Keep global page CTAs permanently mounted across every tab (e.g. `Automations`), and place view-scoped actions that only apply to one tab (e.g. `Drive` `+ New`) inside that view's secondary toolbar so the header `SegmentBar` stays anchored at a fixed position.
  - **Page content** uses one `.dokod-page-content` container after the editorial `PageHeader`. Place page-level suggestions, alerts and the list, loading or empty state together as direct children. The parent owns the `24px` (`3u`, `--page-content-gap`) row gap between visible blocks. Keep the header outside this container so its own bottom margin applies once. Omit hidden blocks and empty wrappers from the layout. Avoid spacer elements and extra child margins.
  - **Within the page**, secondary toolbars and section headings use `16px` (`2u`, `--page-toolbar-gap`, `--page-section-head-gap`) before their content. Put major groups and their loading placeholders in `.dokod-page-sections` for a `32px` (`4u`, `--page-section-gap`) gap. Page search inputs use `240px` (`--page-search-width`) and boxed empty states use `320px` (`--page-empty-min-height`, `.dokod-page-empty`).
  - Check the distance between adjacent block edges with a notice present, wrapped, dismissed and followed by an error. Let the action and optional dismiss control wrap together below the message. At `page-stage` widths up to `679px`, let header controls wrap even on desktop. Dismissing the last notice restores the normal header-to-content gap.
- **Container-Driven 12-Column Grids**:
  - **Computers & Agents**: one full-width unit per computer, stacked with a `24px` gap. Each unit lays out its Agents in `.dokod-agent-grid` (cards at least `200px` wide, `10px` gap, equal-height stretch). At full width all 4 native Agents on a computer sit on one row, and they drop to 3, 2 and 1 columns as the unit narrows.
  - **Chat Channels**: 2-column 6-span grid (`.dokod-page-grid-2`, 1 column at `<= 679px`), `16px` gutter, cards aligned to the top.
  - **Automations Templates**: 3-column 4-span grid (`.dokod-page-grid-3`, `368px` cards at `>= 960px`, 2 columns at `600px–959px`, 1 column at `<= 599px`), `16px` gutter, equal-height stretch.
  - **Extensions (Connectors & Skills)**: 2-column 6-span horizontal row grid (`.dokod-connector-grid`, `560px` rows at `>= 680px`, 1 column at `<= 679px`), `16px` gutter, full 12-column container width.
  - **Drive** uses full 12-column width (`1136px`) toolbars, tables and lists. Use a boxed `Empty` with a single `EmptyMedia` icon for the drive root, folder, trash, empty search and load failure. Give each state a distinct heading. Keep localized guidance short, balance lines within the available width and keep the mention symbol with its phrase. Pair a primary upload button with an outline link action when adding is available. Stack the actions at narrow container widths and preserve keyboard focus when the link dialog closes.
  - **Automations split pane** aligns left rule rail and right detail pane on identical `24px` top padding under a shared 1px divider.

### Row alignment and disclosure spacing

- Measure clearance from the edge of the trigger (including its hover fill) to the first line box or control, and from the last one to the inside of the next divider or card edge. Use one owner for each gap and each 1px divider. Keep text aligned to its reading edge. Check glyphs optically after measuring line boxes.
- For Workbench questions, give the answer body 8px at both ends, inside the clipped reveal. Use zero outer paragraph/list margins. Settings keeps 10px between answer blocks and 8px between list items. The question starts 20px in, the subordinate answer 32px in, and the right inset is 20px. The account center uses a common left edge. Compact PR actions and computer usage details have 6px at both ends. Align nested actions with the parent label after its leading icon.
- Count existing whitespace on continuous, unfilled surfaces such as Landing disclosures. Preserve deliberate grouping, timelines, list markers and first-line icon alignment on wrapped questions. The reveal grid owns motion alone. Closed panels occupy zero height. Hover, focus and animation leave the trigger in place.
- Keep neighboring controls on a common centerline. Use one control size per field group (36px in the schedule editor). In Settings a 15rem field needs 10rem of readable label space plus the 1.5rem desktop gutter. Below 26.5rem of usable row width stack it at full width with a 12px gap. Reserve the same slot during loading. Keep small switches beside descriptions when they fit. Constrain long identifiers to the text column and wrap them clear of actions. Scope vertical separators to horizontal tab lists.
- Check the first, middle and last rows in light and dark, at desktop and 320–390px widths. Exercise hover and pointer exit, keyboard focus, touch targets, opening and closing, reduced motion, error and loading states, long words, multiple paragraphs, lists and optional footers. Compare both clearances, left edges and hit areas before and after wrapping. Allow for subpixel rounding. Check the rendered interface alongside the component tests.

### Unified Navigation & Section Selected-State Standard

All single-line navigation lists, dialog sidebars, topbar tabs/toggles, drawer tabs, and single-select category/filter strips share one borderless capsule standard anchored to the primary Left Navigation Rail (`doko`):

- **Geometry & Tokens**: Full capsule (`border-radius: var(--radius-pill)` / `rounded-full`), tonal active fill (`background: var(--nav-active-bg)`), zero border and zero inset/drop shadow (`border: 0; box-shadow: var(--nav-active-shadow)`), active ink `var(--text-primary-strong, var(--text-primary))` at `font-weight: 500` (inactive `var(--text-secondary)` at `400`), and unselected hover `background: var(--background-hover)` with `color: var(--text-primary)`.
- **Concentric Accents & Motion**: Trailing count badges and nested icon controls inside a capsule tab/nav item use `border-radius: var(--radius-pill)` so inner curves remain concentric with the pill end. Single-selection lists and tab strips use `useSlidingIndicator` (`.dokod-sliding-indicator` styled with `--radius-pill` and `--nav-active-bg`) and clear the static active fill while the indicator is mounted so fills never double-stack.
- **Applies To**: Left primary navigation rail and bottom rail tool buttons, Settings and Assistant Settings dialog sidebars (`.dokod-settings-nav-item`), topbar Assistant thread tabs (`.dokod-assistant-thread-tab`), Workspace detail drawer tabs (`.dokod-ws-tab`), Extensions category bar (`.dokod-cat-pill`), Automations template scene bar (`.automation-scene-pill`), Companion rail filter pills (`.dokod-filter-pill`), shared `WorkbenchTabs`, and detail-drawer pin toggles.
- **Bounded Exceptions**:
  - **Multi-line selectable list rows** (Tasks/Inbox cards `.dokod-inbox-card`, Automations sidebar rules `.automation-rule-row`): use the same borderless tonal active fill (`var(--nav-active-bg)`, zero border/shadow) while keeping `border-radius: var(--radius-row)` (`10px`) so pill curves do not clip multi-line text.
  - **Distinct interaction families** keep their own canonical primitives from §4: borderless segmented track switches (`SegmentBar`, `.dokod-muse-pill-bar`, `ModelSourceTabs`, `ThemeSwitch` — flat borderless `#f0f0f3` track in Light, deep borderless `#0a0b0d` recessed groove via `--surface-segment-track-shadow` in Dark; flat borderless concentric active thumb `--surface-segment-active` + `--surface-segment-active-shadow` with zero hairlines or skeuomorphic bevel/gradient, and `--surface-segment-inactive-fg` inactive labels), inline underline tabs (`UnderlineTabs`), multi-select toggle chips (`FilterChips`), form choice cards, and floating menu items inside `--popover` surfaces (`.dokod-account-menu`, `MenuSurface`, which use concentric `--radius-control` geometry and `--transparency-active` for contrast on elevated popovers).

### Split-Pane & Conversation Responsive Rules

When any right companion panel, preview panel, or task drawer expands on a desktop viewport (`>= 1280px`), `.chat-pane` narrows to `360px`–`560px` while the browser viewport stays wide. Conversation UI must stay legible and unclipped across this entire range:

- **Container-Query First**: `.chat-pane` establishes a named inline-size container (`container: chat-pane / inline-size`) and `.chat-editor` establishes `chat-composer`. Narrow conversation adaptations must query `@container chat-pane` / `@container chat-composer` rather than relying solely on viewport `@media` breakpoints. Never place `container-type: inline-size` on descendants inside a `width: fit-content` bubble container (`.chat-markdown`).
- **Reading Width & Inline Actions (`<= 560px` / `<= 520px`)**: Reclaim horizontal reading space by dropping side-mounted hover action bars (`.chat-message-footer`) below bubbles (`position: static`), widening assistant bubbles to `100%` and user bubbles to `88%` (`92%` at `<= 440px`), and tightening pane gutters and `--reading-gutters` / `--reading-min-gutters` to `12px` / `24px`.
- **Two-Row Task & Metadata Headers (`<= 520px`)**: Task trace headers (`.dokod-origin-header` / `.dokod-task-footer__row`), subtask rows, and automation cards must keep titles readable on a full-width first line and wrap progress counters, elapsed duration, stop buttons, and status pills onto a secondary row rather than squeezing titles vertically.
- **Deliverables, Uploaded Attachments, Media, Typography & Inline Cards**: Collapse deliverable grids to one column at `<= 560px`; stack artifact card action controls onto a hairline-separated bottom bar and allow preview-card footers to wrap at `<= 520px`; scale user-uploaded image tiles to `72px` and video posters to `200×152px` at `<= 520px`, and expand multi-file attachment cards to `100%` flush with the user bubble at `<= 400px`; enforce `max-width: 100%; height: auto` on Markdown images/diagrams; cap prose table cell widths inside scrollable tables while compacting headings, blockquotes, lists, code headers, inline request cards, and composer chips.

#### Conversation spacing

Measure CSS pixels between layout boxes, including the full button target. Line height belongs to typography. Each boundary has one owner, independent of Markdown streaming, hover and focus.

| Boundary | Owner and baseline | Exceptions |
| --- | --- | --- |
| Text and a block card within a paragraph | Shared chat styles give the card one `--space-2` (8px) gap per adjoining line. Adjacent cards share one gap. Use Markdown link edges to clear outer margins on standalone links. | The paragraph owns the gap between separate paragraphs, including card-only paragraphs. Inline pills, compact quotes, attachment grids and turn deliverables keep their own rhythm. |
| Assistant paragraph and top-level list | The list owns 8px above and one paragraph gap below. Clear the preceding paragraph margin even across streaming blocks. A paragraph that is only a bold run of up to 20 characters, with an optional trailing colon, and has content after it takes 20px above. Adjoining margins collapse. Trim the first and last outer margins. | Preserve paragraph / list-item gaps (15 / 7px in the main conversation, 13 / 6px in task replies), nested lists and heading rhythm. User and queued prompts use compact 4 / 2px gaps. |
| Finished work in task detail | Interim replies (`narration`) drop the bubble fill, use 3px block padding and no inline padding, and sit 6px above the next row. | The kept replies, running, failed and interrupted Runs keep their bubbles. |
| Bubble and actions | Main and task assistant bubbles reserve 6px before the in-flow footer. Count the footer and clearance within the main timeline's 40px reply gap. | Continuous task replies use 3px within 29px. Plain main replies retain 2px. User actions sit alongside wide bubbles and 4px below narrow text or attachments. Queued prompts keep 5px. |
| Quick replies | The suggestion group owns 10px above and 3px below in bubble mode, including wrapped rows. Give the footer zero additional margin. Hand the clearance back as the group collapses. | Outline buttons use `--radius-control`, 1.35 line height, symmetric vertical padding and automatic height (28px minimum, 38px for coarse pointers). Keep the trailing send icon, setup chevron or selected checkmark in the same slot. Opening suggestions without a footer retain their own spacing. |
| Footer controls and feedback | Below messages use 4px between controls, at least `--control-xs` (24px) per target. Reserve the row while hidden. Show tooltips and copy feedback beside the group in the reserved timestamp space. Allow collision handling at the viewport edge. | Wide user side controls keep 2px between buttons. Queue controls use 28px targets. |

**Copy confirmation.** Keep the button check and the [shared copy label](docs/contracts/button-and-actions.md#anchored-copy-confirmation) beside the action group. Point the tip toward the group and preserve the timestamp slot when the label flips above or below.

**Acceptance.** Check light and dark at narrow, split and wide pane widths. Measure plain text, mixed and standalone cards, consecutive paragraphs, ordered and unordered lists, attachments and queued prompts. Compare no suggestions, one row and wrapped suggestions through dismissal and reduced motion. Verify keyboard focus, touch without hover, pinned state, copy feedback and viewport collisions. Revealing actions must preserve the bubble and next row positions. Preserve the source punctuation and Markdown.

---

## 4. Interaction Decision Matrix ("One Capability, One Pattern")

When building or updating a screen, select the single canonical pattern from this table. Do not invent local alternatives.

| User Task | Canonical Primitive | Import Path | Strict Rules |
| --- | --- | --- | --- |
| **Primary page or dialog CTA** | `Button` (`variant="default"`) | `@dokod/ui-system/components/button` | Flat `--button-primary-bg` and `--button-primary-fg` with `--radius-button-action`. Use the default 32px height for page actions. |
| **Connector card actions** | `Button` or `buttonVariants` (default size) | `@dokod/ui-system/components/button` | Use `outline` for Connect and `brand-soft` for Manage. Both use 32px height, 8px corners, 14px horizontal padding and a 60px minimum width. Allow longer labels to expand. Keep the same geometry when a menu opens or an action is disabled. |
| **Compact card action** | `Button` (`variant="outline"`, `size="sm"`) | `@dokod/ui-system/components/button` | Flat `--control-surface-bg` with a 1px `--control-border` and `--radius-button-action`. |
| **Quiet secondary action** | `Button` (`variant="secondary"`, `size="sm"`) | `@dokod/ui-system/components/button` | Use `--control-border-subtle` with `--control-soft-hover` fill on hover and `--radius-control`. |
| **Destructive / risky action confirmation** | `ConfirmationDialog` (`tone="destructive"`) or Workbench `ConfirmPopover` | `@dokod/ui-system/components/confirmation-dialog` / `shared/ConfirmPopover` | Two-tier rule: `ConfirmationDialog` for irreversible/high-impact actions (delete, destroy, uninstall, disconnect, overwrite, revoke/remove); anchored `ConfirmPopover` for reversible/lightweight confirmations (archive, discard draft, close idle tab, wake confirm). Stopping a running task on its own is the one exception: it uses Workbench `StopTaskConfirmPopover` beside the pressed control. Archiving that also stops a task keeps `ConfirmationDialog`. |
| **Toolbar / chrome icon action** | `Button` (`variant="ghost"` or `"chrome"`, `size="icon-sm"`) or `BareIconButton` | `@dokod/ui-system/components/button` / `bare-icon-button` | `8px` radius (`--radius-control`), transparent resting background, calm `--background-hover` fill, compact press `scale(0.95)`. |
| **Copy text feedback** | `CopyStateIcon` + `showCopiedPop` (via Workbench `useCopyFeedback`) | `@dokod/ui-system/components/copy-feedback` / `shared/useCopyFeedback` | Default `1500ms` reset, `execCommand("copy")` fallback, one confirmation sound. Use the [rounded copy label](docs/contracts/button-and-actions.md#anchored-copy-confirmation) for element or point anchors, `toast.success` for unanchored actions unless success is announced inline, and `toast.warning` on failure. |
| **Page top header (operational view)** | `PageHeader` (`variant="bar"`) | `@dokod/ui-system/components/page-header` | Flat sticky `1px` bottom hairline bar, left-aligned title + `controls` + right-aligned `actions`. |
| **Page top header (editorial / settings view)** | `PageHeader` (`variant="editorial"`) | `@dokod/ui-system/components/page-header` | 24px title + 13px subtitle + right-aligned controls over a 1px bottom hairline; keep `actions` beside a `SegmentBar` mounted across tabs, or place view-scoped actions in the secondary toolbar. |
| **Management page suggestion or cross-link** | `PageHint` (`variant="default" \| "subtle"`) | `@dokod/ui-system/components/page-hint` | `default`: full-width `--card` surface, 1px `--border-1`, `--radius-control`, 10px vertical and 14px horizontal padding, `type-small` copy in `--text-secondary` without a leading icon, outline `Button` (xs) and optional `BareIconButton` (sm) with `CloseIcon` (46px single-line height). `subtle` (for quiet cross-navigation strips): recessed `--surface-inset` surface with subtle 1px dashed boundary, 7px vertical and 12px horizontal padding (~36px single-line height), `12.5px` copy in `--text-tertiary`, and a borderless `--text-link` text link with `ArrowForwardIcon`. Keep warnings and errors visually distinct. |
| **Single-line navigation / dialog sidebar / drawer tabs / single-select filter strip** | Primary nav capsule pattern or `WorkbenchTabs` | `@dokod/ui-system/components/workbench-tabs` (or shared `.dokod-settings-nav-item` / `useSlidingIndicator`) | Full capsule (`--radius-pill`), `var(--nav-active-bg)`, zero border or inset shadow (`--nav-active-shadow`), `--text-primary-strong` at `font-weight: 500`, `var(--background-hover)` unselected hover, concentric pill badges, and gliding `useSlidingIndicator` on single-select lists. |
| **View switch / tab switch / 2-4 option preference** | `SegmentBar` (`width="auto" \| "equal"`, `size="default" \| "compact"`) | `@dokod/ui-system/components/segment-bar` | Borderless `10px` track (`--surface-segment-track` + `--surface-segment-track-shadow`, `p-[3px]`, zero track outline: flat `#f0f0f3` in Light, deep recessed `#0a0b0d` groove in Dark) with a concentric `7px` flat borderless active thumb (`--surface-segment-active` + `--surface-segment-active-shadow`: pure `#ffffff` with subtle `6%` lift in Light; flat `#3a3c43` slab grounded in the dark groove in Dark, zero outlines/bevels/gradients; calm `--surface-segment-inactive-fg` inactive labels), damped spring glide, full keyboard ARIA, instant snap under reduced motion. |
| **Form option picker (finite choices)** | `Select` or `DropdownMenu` + `fieldTriggerClassName` | `@dokod/ui-system/components/select` / `form-field` | `32px` default (`--control-md`, `size="lg"` `36px`) flat tonal field trigger (`8px` radius, 1px hairline). Stays a dropdown regardless of option count. |
| **Reasoning effort popover slider (model bar / task config)** | `ReasoningDialPicker` | `shared/chat/ReasoningDial` | Compact `288px` flat `--popover` (`--radius-card: 12px`, `1px solid var(--border-1)`, zero skeuomorphic rotary knob, radial ticks, or colored outer glows). Uses `12 / 9 / 7 / 5.5px` concentric squircle track (`28px` height), `ThinkingIcon` (`16px`) + `24px` continuous vertical drum title (`transform: translateY`, `230ms --ease-out-quart`, zero overlapping/blurred text swaps) + compact `Auto` follow-model button in a header with equal side columns, continuous 120fps GPU-composited pointer drag (`clip-path` + `translate3d`, subtle magnetic detent pull, bounded `±2.5px` rubber-band overdrag, closed-form critically damped release settle), and a `1.45px` Bayer 8x8 weave with drifting micro-pixels driven strictly by `--reasoning-slider-*` tokens (static under `prefers-reduced-motion`). Inline form/settings rows continue using `ReasoningLevelPicker`. |
| **Searchable or custom-entry picker** | `Combobox` | `@dokod/ui-system/components/combobox` | Same `32px` default (`size="lg"` `36px`) flat tonal trigger + `SearchInput` query-filtered popover listbox (`12px` radius). |
| **Labeled form field** | `FormField` | `@dokod/ui-system/components/form-field` | Consistent label, optional right `labelAction`, `hint`, and smooth `0fr -> 1fr` error reveal. |
| **Search / filter input** | `SearchInput` (`size="default" \| "sm"`) | `@dokod/ui-system/components/search-input` | Flat `Input` (`8px` radius) + leading `SearchIcon` + accessible clear button. |
| **Boolean on/off toggle** | `Switch` | `@dokod/ui-system/components/switch` | Consumes `--switch-unchecked-bg/thumb` and `--switch-checked-bg/thumb` (Light: calm blue `#3B6CC8` / `#FFFFFF` on `#D2D2D7`; Dark: calm blue `#4874C9` / `#FFFFFF` on `#3A3C40`). |
| **Determinate progress / quota / resource meter** | `Progress` (`variant="default" \| "ticks"`) | `@dokod/ui-system/components/progress` | Flat hairline bar or 20-step calibrated meter with tabular mono readout. |
| **User-uploaded conversation attachments** | `ComposerAttachmentCard` (draft) + `UserFileAttachmentCard` / visual thumbnails (transcript) + queued file chips | `@dokod/ui-system/components/composer-attachment-card` / `modules/agent/presentation/HistoricalUserInput` | Two-tier visual grammar across draft, uploading/optimistic, queued, and historical states (zero plain-text fallback, `0px` transition jump): (1) visual media (`88×88` square image tiles, `72×72` narrow; aspect-aware video poster cards with play badge and duration, falling back to file card if decode fails), and (2) unified horizontal file cards (`--chat-card-bg`, `1px solid var(--border-1)`, `--radius-card`, 32×32 semantic icon tile, truncated name with `OverflowTooltip`, human-readable `Type, Size` subtitle with `tabular-nums`, zero raw MIME, zero middle dots) for all non-visual types (PDF, Office, Markdown, text, HTML, code, audio, archives, non-vision images, unknown binaries). Group mixed uploads stably into right-aligned wrap rows `[images] → [videos] → [files] → [text]` (single file `216–300px` fit-content; `2+` files `256px` wrap grid; `100%` at `<= 400px`). Whole card opens preview; never place inline download buttons on user-uploaded cards or video posters (download lives in the preview panel / lightbox header and unsupported fallback, reserving inline download/save actions for AI deliverables in `RunDeliverableCards`). Right-side card action is reserved exclusively for retry on load failure (`RetryLinedIcon`) or a subtle loading `Spinner`. |
| **Structured card / panel** | `Card` (`interactive?`, `padding?`) + compound parts | `@dokod/ui-system/components/card` | Flat `12px` radius (`--radius-card`), `1px solid var(--border-1)`, zero drop shadow, zero `:active` press scale (flat `--background-active` press feedback). Use `CardPrimaryAction` for click-anywhere cards. |
| **Settings / configuration list row** | `SettingRow` | `@dokod/ui-system/components/setting-row` | Hairline-separated row with `title`, `description`, optional `leading`, and right `control`. |
| **Operational status indicator** | `StatusBadge` (`tone="ok \| warn \| err \| info \| running \| idle"`) | `@dokod/ui-system/components/status-badge` | Shape-coded indicator + `5px` hairline tag + `tabular-nums`. Use `StatusDot` for bare micro-indicators. |
| **Static metadata / category tag** | `Badge` (`variant="outline" \| "emphasis" \| ...`) | `@dokod/ui-system/components/badge` | `5px` radius (`--radius-badge`). |
| **Empty state** | `Empty` (`variant="plain" \| "boxed"`) | `@dokod/ui-system/components/empty` | Solid 1px hairline border when `boxed` (`--border-1` + `--background-soft`), zero dashed wireframe borders. |
| **Blocking form / confirmation overlay** | `Dialog` / `ConfirmationDialog` | `@dokod/ui-system/components/dialog` / `confirmation-dialog` | `14px` radius (`--radius-dialog`), `--z-dialog`, mandatory standard scrim (never `withOverlay={false}`), unified `16px/24px font-semibold` `DialogTitle`, left `ghost` Cancel / right CTA, localized `closeLabel`, IME-safe Escape handling, mobile viewport support. |
| **Transient feedback** | `toast` (`sonner`) | `@dokod/ui-system/components/sonner` | Concise confirmation without trailing punctuation. |

---

## 5. Public Export Catalog (`@dokod/ui-system`)

Only subpaths declared in `web/packages/ui-system/package.json` are public. Never deep-import `src/*`.

### Foundations, Motion, Sound & Utilities
- `@dokod/ui-system/document-theme` exposes `isDocumentDarkTheme` and `subscribeDocumentDarkTheme` for document-bound surfaces. Explicit root appearance takes precedence over the system fallback.
- `@dokod/ui-system/styles.css` (import once in application entry; includes Foundation + Expressive stylesheets)
- `@dokod/ui-system/motion` (`motion`, `AnimatePresence`, `LayoutGroup`, `useReducedMotion`, `usePrefersReducedMotion`, `DokodMotionProvider`, `DOKOD_SPRINGS`, `DOKOD_EASE`, `EXPRESSIVE_HUES`, `getExpressiveHueTokens`, `prefersReducedMotion`, `animateSpringBox`)
- `@dokod/ui-system/sound` (zero-dependency Web Audio synthesizer; default OFF, controlled by Settings)
- `@dokod/ui-system/utils` (`cn`, `isImeKeyboardEvent`, `preventImeSubmit`, `type ImeKeyboardEventLike`)
- `@dokod/ui-system/icons` and family entries (`icons/system-icons`, `icons/linear-icons`, `icons/runtime-location-icons`, `icons/preview-viewport-icon`, `icons/icon-assets`, `icons/types`)

### Expressive Motion & Chromatic Components (`@dokod/ui-system/expressive/*`)
- `expressive/stacked-notifications`: `StackedNotifications`

### Layout, Chrome & Navigation
- `components/page-header`: `PageHeader` (`variant="bar" | "editorial"`)
- `components/page-hint`: `PageHint`
- `components/card`: `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`, `CardPrimaryAction`
- `components/setting-row`: `SettingRow`
- `components/segment-bar`: `SegmentBar`
- `components/underline-tabs`: `UnderlineTabs`
- `components/workbench-tabs`: `WorkbenchTabs`
- `components/scroll-area`: `ScrollArea`

### Actions, Forms & Pickers
- `components/button`: `Button`, `buttonVariants`
- `components/bare-icon-button`: `BareIconButton`
- `components/input`: `Input`
- `components/search-input`: `SearchInput`
- `components/textarea`: `Textarea`
- `components/form-field`: `FormField`, `fieldTriggerClassName`
- `components/select`: `Select`, `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem`
- `components/combobox`: `Combobox`
- `components/checkbox`: `Checkbox`
- `components/switch`: `Switch`
- `components/radio-indicator`: `RadioIndicator`
- `components/date-picker`: `DatePicker`
- `components/filter-chips`: `FilterChips`
- `components/separator`: `Separator`
- `components/theme-switch`: `ThemeSwitch`

### Display, Status & Loading
- `components/badge`: `Badge`
- `components/status-badge`: `StatusBadge`
- `components/status-dot`: `StatusDot`
- `components/avatar`: `Avatar`
- `components/empty`: `Empty`, `EmptyHeader`, `EmptyMedia`, `EmptyTitle`, `EmptyDescription`, `EmptyContent`, `EmptyIllo`
- `components/progress`: `Progress`
- `components/skeleton`: `Skeleton`
- `components/spinner`: `Spinner`
- `components/content-loading-skeleton`: `ContentLoadingSkeleton`
- `components/file-preview-loading-card`: `FilePreviewLoadingCard`
- `components/copy-feedback`: `CopyStateIcon`, `showCopiedPop`, `CopiedPopAnchor`
- `components/mention-pill`: `MentionPill`
- `components/soft-wrap-text`: `SoftWrapText`, `splitSoftWrapSegments` (paired with `.dokod-clamp-text` for clamped multi-line text)
- `components/highlighted-code`: `HighlightedCode`
- `components/image-with-fallback`, `components/themed-image`: `ImageWithFallback`, `ThemedImage`
- `components/composer-attachment-card`: `ComposerAttachmentCard`
- `components/agent-working-indicator`: `AgentWorkingIndicator`
- `components/reasoning-trace`: `ReasoningTrace`
- `components/reasoning-level-picker`: `ReasoningLevelPicker`
- `components/sortable`: `Sortable`, `SortableContent`, `SortableItem`, `SortableItemHandle`

### Overlays & Feedback
- `components/dialog`: `Dialog`, `DialogTrigger`, `DialogContent`, `DialogHeader`, `DialogTitle`, `DialogDescription`, `DialogFooter`, `DialogClose`
- `components/confirmation-dialog`: `ConfirmationDialog`
- `components/drawer`: `Drawer`
- `components/popover`: `Popover`, `PopoverTrigger`, `PopoverContent`, `PopoverClose`
- `components/dropdown-menu`: `DropdownMenu` family
- `components/context-menu`: `ContextMenu` family
- `components/menu-surface`, `components/viewport-menu-surface`: `MenuSurface`, `ViewportMenuSurface`
- `components/tooltip`: `Tooltip`, `TooltipTrigger`, `TooltipContent`, `TooltipProvider`, `QuickTooltip`, `OverflowTooltip`
- `components/sonner`: `Toaster`, `toast`

---

## 6. Hard Guardrails & Review Checklist

Before merging any frontend UI change, verify every item below:

1. **Single Canonical Dual-Theme Source**: Never re-declare core surface, hairline, or status tokens in app-level CSS, and never introduce configurable brand color presets or per-feature palette overrides.
2. **Zero Raw Colors in Shared Components (`components/*` & `expressive/*`)**: No hardcoded `#hex`, `rgb(...)`, or `rgba(...)` inside `web/packages/ui-system/src/components/*` or `web/packages/ui-system/src/expressive/*` (consume CSS variables from `theme.css`).
3. **Zero Skeuomorphic Bevels, Cavity Shadows, or Glossy Gradients on Foundation Controls**: `--control-surface-sheen`, `--control-surface-shadow`, `--surface-well-shadow`, `--surface-segment-active-sheen`, `--shadow-card-subtle`, `--button-primary-sheen`, `--button-primary-bevel`, and `--input-shadow` must remain `none` in `theme.css`.
4. **3-Block Theme Symmetry**: `:root[data-theme="dark"]` and `@media (prefers-color-scheme: dark)` in `theme.css` must define the exact same variable set.
5. **Zero Split-Personality Controls**: A single form field or switcher must never render two different widget types depending on item count, loading state, or value (except explicitly documented responsive components such as `ReasoningLevelPicker`).
6. **Zero Middle-Dot Separators in UI Copy**: Never separate labels, metadata, timestamps, or breadcrumbs with `U+00B7`. Use layout gaps, distinct badges, typography contrast, spaces, commas, dashes, or parentheses.
7. **Zero Product Copy in Shared Primitives**: Components inside `@dokod/ui-system` accept all user-visible labels, placeholders, and `aria-label` text via props or children.
8. **Unified Navigation & Section Selected State**: All single-line navigation items, dialog sidebars, topbar tabs/toggles, drawer tabs, `WorkbenchTabs`, and single-select category/filter strips must use the borderless capsule spec aligned with the primary navigation rail (`--radius-pill`, `var(--nav-active-bg)`, zero border/shadow, `--text-primary-strong`, `font-weight: 500`, `var(--background-hover)` hover, concentric pill badges, and `useSlidingIndicator` where applicable). Multi-line selectable rows share `var(--nav-active-bg)` with `--radius-row`.
9. **Modal Scrims, Elevated Dark Popovers & Non-Modal Drawers**: All modal `Dialog` / `ConfirmationDialog` instances must retain the standard overlay scrim (`withOverlay` defaults `true`; `check-web-ui-system.py` blocks `withOverlay={false}` on modals). Only `modal={false}` right-hand companion/detail `Drawer` panels pass `withOverlay={false}` and use `.dokod-detail-drawer`. Dark `--popover` stays elevated at `#27282b` alongside `--card`.
10. **Zero Press Scale on Large Containers & `:root` Reduced-Motion Coverage**: List rows, table cells, navigation items, and large cards never apply `:active` `scale()` transforms (standard buttons use `0.98`, compact icon buttons use `0.95`). `motion.css` enforces `:root`-level `prefers-reduced-motion: reduce` across all body-mounted Portals while preserving `<Spinner>`, and JS motion/scroll helpers honor `prefersReducedMotion()` / `usePrefersReducedMotion()`.
11. **CJK / IME Input & Keyboard Safety**: Every `onKeyDown` / global `keydown` handler intercepting `Enter`, `Escape`, `Tab`, arrows, or shortcuts must guard with `isImeKeyboardEvent` (covering `isComposing`, `keyCode === 229`, and the tight unmodified `Enter`/`Escape` Safari `compositionend` -> `keydown` single-event fallback); native `<form>`s with single-line text inputs must attach `onKeyDown={preventImeSubmit}` (pure `<textarea>` forms guard `Cmd/Ctrl+Enter` via `isImeKeyboardEvent` instead); overlay primitives (`Dialog`, `Popover`, `Drawer`, `DropdownMenu`, `ContextMenu`, `ViewportMenuSurface`) must block IME Escape dismissal at their native boundary; never run destructive transforms (`.trim()`, regex strip, case conversion, `.slice()`, numeric coercion) or async Valtio `useSnapshot` writebacks mid-composition (use `useComposedInputValue` with optional `normalize` or `useSnapshot(store, { sync: true })`).
12. **Container-Driven Conversation Responsiveness**: Any conversation message, typography block, task header, deliverable/artifact card, inline card, or composer control must adapt via `@container chat-pane` / `@container chat-composer` (never viewport-only `@media`) and never squeeze titles vertically or clip action buttons when a side panel narrows `.chat-pane` down to `360px`.
13. **Dual-Theme & Split-Pane Browser Verification**: Verify every modified screen in both Dark mode (`data-theme="dark"`) and Light mode (`data-theme="light"`) in a real browser—and for conversation UI, also with a side panel expanded (`360px`–`520px` `.chat-pane` on a desktop viewport)—checking card hairline visibility on `#FFFFFF` and `#212121`, text contrast, focus-visible outlines, calm hover states, disabled states, and zero horizontal overflow.
14. **Automated Gate Verification**: Run `cd web && corepack pnpm verify` (which executes `web/scripts/check-web-ui-system.py`, `web/scripts/check-tool-presentation.py`, `web/scripts/generate-inline-html-theme.py --check`, `web/scripts/export-im-copy.mjs --check`, `prepare-viewer-styles.mjs --check`, `turbo run check`, and `turbo run build`).
