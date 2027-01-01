# Checklist for extreme data, layout shift (CLS), and mobile

Load this only when you stress-test UI boundaries, fix shifts during loading or interaction, or adapt to native mobile feel.

## 1. Long text truncation decisions (choose per field, no single rule for all)

- **Wrap**: Content that the user must see in full to recognize (people's names, detail titles). More than 4 lines means the column is not wide enough.
- **End truncation (Ellipsis)**: Secondary information whose prefix carries the meaning (role, bio, last message preview). You must provide a way to see the full text (Tooltip / details).
- **Middle truncation**: Strings that differ at the end (file names such as `Q3-report…v12.pdf`, emails on the same domain, paths, hashes).
- **Multi-line Clamp**: Previews with a fixed number of lines on cards (`line-clamp-2`).
- **Never truncate**: Values that need side-by-side comparison, such as amounts, counts, and dates.

## 2. Quick reference for common failures with extreme data

| Symptom | Common root cause | Fix |
| --- | --- | --- |
| Avatar / icon squashed into an ellipse | Flex children shrink by default | `flex-shrink: 0` |
| Text stretches the container and does not truncate | Flex/Grid child has `min-width: auto` | `min-width: 0` on the text column (`minmax(0, 1fr)` for Grid) |
| Long email / URL runs past the edge | No break opportunity | `overflow-wrap: anywhere` (not `word-break: break-all`) |
| Trailing action button pushed off screen | The middle area takes all the space and the button can shrink | `min-width: 0` in the middle, `flex-shrink: 0` on the trailing action |
| Badge breaks into two lines | The badge may wrap or shrink | `white-space: nowrap; flex-shrink: 0` |
| Avatar floats centered beside multi-line text | `align-items: center` | Change rows that wrap to `align-items: flex-start` |
| Numbers jump / columns misalign | Proportional figures | `font-variant-numeric: tabular-nums` |
| A missing optional field leaves a lone `—` | An empty placeholder is still rendered | Omit the row when the value is missing, or reserve the height on purpose |
| English plural shows `1 members` | Hard-coded copy | `Intl.PluralRules` or separate copy per plural form |
| Broken avatar image | No `onError` fallback | Fall back to an initials avatar + `object-fit: cover` |

## 3. Principles for fixing layout shift (CLS) at its root

- **Fix the cause, do not hide it**: Fix the final size before the content arrives (reserved size, explicit width and height, a skeleton of equal height, a fallback `@font-face` with matching font metrics, `tabular-nums`). **Do not cover the shift with a fade-in, delayed rendering, or a mask**.
- **Do not look only at the first load**: Focus on shifts after interaction: a form error pushes the submit button down, a change in button copy (`Save` → `Saving…` / `Copied!`) changes its width, `9` turning into `10` pushes neighboring elements, or a dialog hides the scrollbar and the background jumps sideways. Verify at both 390px and 1440px widths on a slow network with a cold cache.

## 4. Baseline for native mobile feel

- `touch-action: manipulation` removes the 300ms tap delay. Set `touch-action: pan-y` on horizontal carousels (set `touch-action: none` on custom drag surfaces).
- Add `user-select: none; -webkit-touch-callout: none` to controls (buttons, Tabs, Chips, drag handles). Keep body content selectable.
- For full-screen pages on devices with a notch or Dynamic Island, pair `viewport-fit=cover` + `env(safe-area-inset-*)`, and provide `<meta name="theme-color" media="(prefers-color-scheme: ...)">` for both light and dark.
- On the root scroll container, use `overscroll-behavior: none` as needed to stop pull-to-refresh from stealing the scroll. Use `overscroll-behavior: contain` on inner scroll areas.
