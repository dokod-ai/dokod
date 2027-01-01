## Foundations: Motion (`@dokod/ui-system/motion`) & Sound (`@dokod/ui-system/sound`)

- **Status**: Stable
- **Owner**: dokod Frontend / `@dokod/ui-system`

### Motion Layer
- **Tokens** (`theme.css`): `--duration-tactile` (120ms), `--duration-press` (160ms), `--duration-surface` (220ms), `--duration-expand` (360ms), `--duration-overlay` (180ms); `--ease-mechanical`, `--ease-out-quart`, `--ease-detent`, `--ease-spring`.
- **Spring Engine** (`animateSpringBox` & `SegmentBar` multi-body thumb spring): Zero-dependency `requestAnimationFrame` harmonic spring kinematics (`mechanical`, `detent`, `elastic`; plus `SegmentBar`'s coordinated active-thumb glide `k: 360, ζ: 0.78` + per-slot position & width FLIP `k: 360, ζ: 0.86`). Automatically snaps when `prefers-reduced-motion: reduce` is active.
- **Reduced Motion**: Every CSS utility in `src/styles/motion.css` disables transitions and keyframes under `@media (prefers-reduced-motion: reduce)`.

### Sound Layer
- **Architecture**: Clean-room, zero-dependency Web Audio API synthesizer (`AudioContext` + filtered noise burst + pitched oscillator envelopes). Zero audio asset files, zero npm packages.
- **Default Off & Decoupled Channels**:
  - `uiSoundEnabled` defaults to `false` (`data-ui-sound="off"` on `<html>`), governing tactile interaction sounds via `playUiSound`.
  - `taskCompletionSoundEnabled` defaults to `false` (`data-task-completion-sound="off"` on `<html>`), independently governing background task completion chimes via `playTaskCompletionSound`.
- **Voice Palette**: `tick`, `lever`, `ratchet`, `detent`, `press`, `confirm`, `alert`, `off`, plus the dedicated three-note ascending task completion chime.
- **Safety**: Progressive enhancement only; catches Web Audio / autoplay errors silently so missing browser audio never disrupts UI interaction.
