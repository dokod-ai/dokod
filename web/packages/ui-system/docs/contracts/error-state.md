## Component Family: ErrorState, ErrorStateAction, ErrorIllo

- **Status**: Stable
- **Owner**: dokod Frontend / `@dokod/ui-system`
- **Exports**: `@dokod/ui-system/components/error-state`
- **Showcase**: `/workbench/ui-showcase`, or `/ui-showcase` directly on a local dev server (Errors section)

### Purpose

`ErrorState` is the one look for a failure: a pale blue line drawing, a short title, a quieter reason, outlined capsule actions, and technical detail that stays folded until asked for. The package owns no copy. The caller passes every string.

### Not For

- Field validation, which stays under its field in `FormField`.
- Warnings such as a used-up quota, progress, and empty results.
- A status of one or two words inside a table row or chip.

### Variants

| Prop | Values | Use |
| --- | --- | --- |
| `layout` | `inline` (default) | Part of a surface failed. Drawing on the left, text and actions on the right. |
| | `compact` | The same inside a dense row, form, menu or notice. Actions sit beside the text while they fit. |
| | `block` | The whole surface failed. Centered column that never outgrows a parent of fixed height and scrolls from its top instead. |
| `scene` | `mail`, `document` (default), `chat` | What the failed surface holds. |
| `live` | `alert` (default), `status`, `off` | `status` for a state that is not a failure yet, such as a slow page. `off` inside a parent that already announces. |

### Long Copy and Width

- Text wraps anywhere, so an unbroken URL never pushes the actions out.
- `ErrorStateAction` keeps its own width. When the row is too narrow, the actions move below the text as a group.
- `detail` needs `detailLabels`. It opens in a scrolling, focusable block with wrapped lines. `detailAction` holds a copy button.

### Accessibility

- The live role and `id` are on the title and reason only, so opening the detail announces nothing and `aria-describedby` reads just the message.
- The drawing is hidden from assistive technology.
- The detail toggle is a real button with `aria-expanded`.

### Theme

Colors come from `--error-illo-fill`, `--error-illo-line`, `--error-illo-paper` and `--error-action-shadow` in `theme.css`, for light and dark.

### Verification

Open the showcase section above. It switches language, theme, width, error length, case and drawing, and sends no request.
