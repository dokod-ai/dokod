## Component Family: Button, BareIconButton, CopyStateIcon, showCopiedPop

- **Status**: Stable
- **Owner**: dokod Frontend / `@dokod/ui-system`
- **Exports**: `@dokod/ui-system/components/button`, `bare-icon-button`, `copy-feedback`
- **Showcase**: `/workbench/ui-showcase` (Actions & Feedback section)

### Purpose & Non-Use Cases
- `Button` supports primary (`default`), outline (`outline`), soft brand emphasis (`brand-soft`), secondary (`secondary`), quiet (`ghost`/`chrome`), destructive (`destructive`, `destructive-secondary`) and inline link (`link`) actions.
- `default`, `outline` and `brand-soft` share `--radius-button-action` (8px). The default size uses `--control-md` (32px), 14px horizontal padding and `type-small-strong`. Other controls use `--radius-control`.
- `brand-soft` uses `--brand-ink` over `--dokod-brand-soft` with a 1px `--dokod-brand-border`. Hover deepens the fill. Pressed and expanded controls also strengthen the border. Disabled controls use neutral disabled text and a subtle border.
- `CopyStateIcon`: Cross-fading icon state for copy buttons paired with optional `showCopiedPop` (`1500ms` reset, single confirm sound).

### Anchored copy confirmation

Workbench calls `useCopyFeedback` after a copy action. Pass the persistent button as `anchor`, use `messageCopyFeedback` for a message action group, or pass a point if the trigger will disappear. The hook shows `showCopiedPop` only after the clipboard write succeeds.

- The shared label is 28px tall with an 8.5px corner radius (`--radius-control` plus 0.5px) and a continuous curve (`superellipse(1.13)` where supported). Its width follows the check and localized text. Keep the inverse theme colors and `--shadow-copied-pop`.
- Use one short rounded tip on all four edges. Its 12px base blends into the body on both sides and its point extends about 4px into the 8px gap. Mirror it for opposite message groups and rotate it for placement above or below. Keep this geometry local to `showCopiedPop`.
- In `/workbench/ui-showcase`, try copying a message, code and the install command. Check both themes at normal size and inspect the shoulders at 5× for gaps or protrusions. Verify the same outline when the label flips near the viewport edge.

### States & Combinable States
- Default, hover, active (standard buttons `scale(0.98)`, compact icon buttons `scale(0.95)`, excluding `aria-haspopup` triggers), focus-visible (`--border-focus` + `--focus-halo`), disabled, `aria-expanded`, `aria-invalid`.
- Focus ring and selected/expanded states remain simultaneously distinguishable.
- `Button` callers own submission guards (`disabled` + `Spinner` while pending).

### Keyboard, Accessibility & Sound
- Native `<button>` semantics; `Space`/`Enter` activation.
- Optional `sound` prop triggers `@dokod/ui-system/sound` (`press` / `tick` / `confirm` / `off`) only when the user enables tactile sounds in Settings (default off).

### Theme, Width & Long Copy
- Preserve button geometry in both themes. Use the shared theme tokens and allow translated labels to grow beyond the minimum width.
- Caller provides localized labels and `aria-label` for icon-only buttons; zero middle dots (`U+00B7`).
