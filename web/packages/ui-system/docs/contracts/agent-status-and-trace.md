## Component Family: AgentWorkingIndicator, ReasoningTrace, StatusBadge, Empty

- **Status**: Stable
- **Owner**: dokod Frontend / `@dokod/ui-system`
- **Exports**: `agent-working-indicator`, `reasoning-trace`, `status-badge`, `empty`
- **Showcase**: `/workbench/ui-showcase` (AI Workbench Status & Trace section)

### Purpose & Non-Use Cases
- `AgentWorkingIndicator`: 3x3 precision pixel matrix (`drive`, `dots`, `orbit`) + sweeping shimmer status label + optional `tabular-nums` elapsed time. Pure React + CSS (no `framer-motion`). Replaces ad-hoc spinner/shimmer rows during active Agent execution.
- `ReasoningTrace`: Controlled collapsible thinking thread with shimmering active title, vertical 1px hairline connecting ordered steps, highlighted active step, and smooth `0fr -> 1fr` height collapse.
- `Empty` + `EmptyIllo`: Flat 1px `--card-edge` architectural tile backed purely by semantic tokens (zero hardcoded pastel hex gradients, zero dashed wireframe borders).

### Accessibility & Reduced Motion
- `AgentWorkingIndicator` uses `role="status"` + `aria-live="polite"`; under `prefers-reduced-motion: reduce`, freezes the matrix on a legible static pattern and renders static secondary ink instead of animated shimmer.
- `ReasoningTrace` toggle uses a native `<button>` with `aria-expanded` and keyboard focus ring.
- All labels, step text, and time suffixes are caller-owned (localized by host).
