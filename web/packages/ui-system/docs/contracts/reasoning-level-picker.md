## Business Component: ReasoningLevelPicker

- **Status**: Stable
- **Owner**: dokod Frontend / `@dokod/ui-system`
- **Export**: `@dokod/ui-system/components/reasoning-level-picker`
- **Showcase**: `/workbench/ui-showcase` (ReasoningLevelPicker RP-01 to RP-13 Lab)

### Purpose & Data Ownership
- Single canonical selector for model reasoning effort across workbench forms and settings surfaces, keeping machine values (`value`) separate from localized display copy (`label`, `description`).
- Host service owns model capability fetching, persistence, invalid-value fallback on model change, and stale-response cancellation; `ReasoningLevelPicker` is strictly controlled and side-effect-free.

### Deterministic Presentation Rule (Spec §9.2)
- `presentation="auto"` observes its own container width via `ResizeObserver`:
  - Renders `SegmentBar` (`role="radiogroup"`) when container width `>= 320px`, option count is `2..4`, every label length `<= 10`, and no option carries a description.
  - Otherwise renders `Select` (`Combobox`/select semantics), preserving the active value without emitting `onValueChange`.
- `presentation="segmented"` or `"select"` allows an explicit documented override without changing data semantics.

### Edge States & Verification Matrix (`RP-01` – `RP-13`)
- `RP-01` / `RP-02` / `RP-03`: Same option order, machine values, and labels across segmented & select; switching layout/theme/language preserves valid selection without re-triggering save.
- `RP-04`: Host model switch validates current value and falls back cleanly.
- `RP-05`: Explicit rendering for 0 options (disabled empty notice), 1 option (read-only status row), and N options.
- `RP-06` / `RP-07`: Explicit error banner (`role="alert"`) with retry button; never fabricates placeholder levels; saving state renders inline spinner without claiming saved prematurely.
- `RP-08` – `RP-13`: Keyboard operable (`ArrowLeft`/`ArrowRight` in segmented, `Space`/`Enter`/`Arrows` in select), visible focus + selected coexistence, disabled options display `disabledReason`, never overflows narrow containers (`280px` / `320px`).
