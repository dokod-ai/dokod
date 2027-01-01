# Recipes for motion, gestures, and animation performance

Load this only when you implement or investigate complex motion, gesture dragging, staggered entrances, or dropped animation frames.

## 1. Quick reference for curves and durations

```css
--ease-out: cubic-bezier(0.23, 1, 0.32, 1);        /* Default for enter, exit, and interaction */
--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);    /* Movement within the screen */
--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);     /* Drawer / Sheet */
```

- Press feedback `100–160ms`; Tooltip / small Popover `125–200ms`; Dropdown `150–250ms`; Modal / Drawer `200–500ms`.
- **Exit faster than you enter** (for example, 250ms in and 200ms out). A long press that needs the user's confirmation is slow (for example, long press to delete at `2s linear`), and the spring back on release is fast (`200ms ease-out`).
- **Consecutive Tooltips**: Delay the first one to prevent accidental triggers. Switch to later adjacent Tooltips in the same group instantly with zero animation (for example, `[data-instant] { transition-duration: 0ms }`).

## 2. Springs and gestures

- **When to use a spring**: Dragging with momentum, and interactions that need a smooth mid-way interruption that keeps velocity (interrupted CSS keyframes restart from zero). Prefer parameters that are easy to reason about, `{ type: "spring", duration: 0.5, bounce: 0.2 }`, and keep very low or zero bounce for ordinary UI.
- **Drag to dismiss**: Besides the distance threshold, also judge by velocity (`Math.abs(distance) / elapsedMs > 0.11` means a quick flick dismisses). Past the boundary, add damping friction instead of a hard stop. After the drag starts, capture pointer events and ignore additional touch points to prevent jumps.

## 3. Practical CSS techniques

- **CSS-only entrance**: Declare the initial entrance state with `@starting-style` to avoid a second mount through `useEffect`.
- **Smooth transitions between states**: When a text or icon swap still feels stiff however you tune it, layer a light `filter: blur(2px)` during the transition (keep it strictly <20px, because it is expensive in Safari) to hide the double image of the two states.
- **`clip-path: inset(...)`**: Suits seamless switching of a selected Tab background, long-press fill, scroll reveals, and comparison sliders. It avoids changing width or height, which triggers reflow.
- **Staggered entrance (Stagger)**: Space adjacent items `30–80ms` apart without blocking interaction. Run only one entrance group per container.

## 4. Avoid dropped frames and main-thread traps

- **Animate only `transform` / `opacity`**, and use the percentage `translateY(100%)` instead of a hard-coded pixel height.
- **Do not change CSS variables on a parent container at high frequency**: CSS variables inherit and trigger a style recalculation in every child node. While dragging, write directly to the target element's `element.style.transform`.
- **Prefer CSS / WAAPI under heavy load**: When the browser is loading a page or running heavy scripts, animations that depend on `requestAnimationFrame` (including Motion `layout` / `layoutId`) drop frames. Pure CSS and `element.animate()` run on the compositor and are steadier.
- **Check in slow motion**: When you investigate, slow the duration down 2–5 times, or step through frames in the DevTools Animations panel, and check the start and end points, the origin, and whether multiple properties stay in sync.
