# @dokod/ui-system Component Contracts

Each contract in this directory covers: purpose, non-use cases, variants/sizes, combinable states, keyboard/focus semantics, theme/width adaptation, long copy/error boundaries, and verification evidence.

## Index

| Contract | Components Covered | Status |
| --- | --- | --- |
| [button-and-actions.md](./button-and-actions.md) | `Button`, `BareIconButton`, `CopyStateIcon`, `showCopiedPop` | Stable |
| [form-and-selection.md](./form-and-selection.md) | `FormField`, `Input`, `Select`, `Checkbox`, `Switch`, `ThemeSwitch`, `SegmentBar`, `FilterChips`, `Progress`, `Separator` | Stable |
| [agent-status-and-trace.md](./agent-status-and-trace.md) | `AgentWorkingIndicator`, `ReasoningTrace`, `StatusBadge`, `Empty` | Stable |
| [error-state.md](./error-state.md) | `ErrorState`, `ErrorStateAction`, `ErrorIllo` | Stable |
| [reasoning-level-picker.md](./reasoning-level-picker.md) | `ReasoningLevelPicker` (`RP-01` to `RP-13`) | Stable |
| [motion-and-sound.md](./motion-and-sound.md) | `@dokod/ui-system/motion`, `@dokod/ui-system/sound` | Stable |
| [expressive-and-motion.md](./expressive-and-motion.md) | `StackedNotifications` | Stable |

## Live Verification Surface

Start the local web dev server (`pnpm dev:web --whistle --port 8080`) and open `/workbench/ui-showcase` to test all contracts interactively across Dark/Light themes, all 10 brand palettes (including `white`), tactile Web Audio sounds, 360px/768px/Full viewports, and keyboard navigation.
