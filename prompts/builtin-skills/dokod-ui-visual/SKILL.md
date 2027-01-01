---
name: dokod-ui-visual
description: Improve a UI's visual craft, motion feel, touch experience, and resistance to layout breakage. Use when building or polishing UI components, adjusting layout, styles, border radius, shadows, or motion, or fixing mobile feel or long-text overflow. To explore prototypes in several directions, use dokod-prototype.
---

# UI visuals and craft polish

Prefer the project's existing components, design Tokens, and theme variables, and follow the project's consistent visual conventions. When you need to confirm the real picture, check the actual rendering through `dokod-browser`, and honestly label anything you did not test.

Read [references/motion.md](references/motion.md) for complex motion, gestures, or dropped-frame investigation. Read [references/edge-and-mobile.md](references/edge-and-mobile.md) for stress tests with extreme data, layout shift (CLS), or adapting to native mobile feel. Read [references/figma.md](references/figma.md) for reading Figma design links.

## Surfaces, icons, and typography

- **Concentric corners**: When a nested container has even padding of ≤24px, `outer radius = inner radius + padding` (including the border width).
- **Optical centering**: When something looks off-center, adjust it by eye (2px less padding on the icon side of a button with an icon, and a play triangle nudged toward its tip).
- **Shadows and borders**: Express elevation with layered transparent `box-shadow`, and reserve borders for dividers, form inputs, and selected states. Keep `border: 1px solid transparent` under a shadow ring to support high contrast mode. Give content images a `1px` inner stroke of `oklch(0 0 0 / 0.1)` (`oklch(1 0 0 / 0.1)` in dark mode), and do not use a tinted gray.
- **Icons**: Use a single SVG with `currentColor` so that it changes color with the state, and match its stroke width to the weight of nearby text. Use only one icon library on the same surface.
- **Typography and layout safety**: Use `font-variant-numeric: tabular-nums` for changing numbers. Set `flex-shrink: 0` on avatars, icons, and trailing action buttons. Set `min-width: 0` on Flex/Grid text columns (`minmax(0, 1fr)`). Use `overflow-wrap: anywhere` for long emails and URLs. Tighten letter spacing on large headings (such as `-0.02em`), and keep long body text to a width of about `65ch`.

## Motion and interaction

- **Restrain by frequency**: Use zero animation for high-frequency actions (keyboard shortcuts, opening and closing the command palette). Keep motion for regular interactions within **300ms**, and allow up to **500ms** for dialogs and drawers.
- **Curves and starting points**: Use a strong `ease-out` for enter and exit (such as `cubic-bezier(0.23, 1, 0.32, 1)`), and do not use `ease-in` for UI interactions. Start an entrance from `scale(0.95)` + `opacity: 0`, and do not pop in from `scale(0)`. Align a Popover's `transform-origin` with its trigger (a centered dialog keeps `center`).
- **Feedback and performance**: Add `transform: scale(0.97)` on `:active` to buttons and clickable controls (100–160ms). Animate only `transform` and `opacity`, and name the properties explicitly instead of `transition: all`. Use CSS transitions, not keyframes, for interactions that can be interrupted. Respect `prefers-reduced-motion` (remove movement animation and keep fades that help understanding).

## Touch and overlays

- Wrap `:hover` styles in `@media (hover: hover) and (pointer: fine)` to prevent sticky hover on touch screens (Tailwind v4 already handles this by default). Pair a custom pressed state with `-webkit-tap-highlight-color: transparent`.
- Use a font size ≥16px for mobile inputs (this prevents iOS auto-zoom; do not rely on `user-scalable=no`). Use `100dvh` for a full-screen app shell and `100svh` for the first screen.
- Add `overscroll-behavior: contain` to scrollable dialogs, drawers, and menus, so that scrolling does not pass through to the page underneath.
