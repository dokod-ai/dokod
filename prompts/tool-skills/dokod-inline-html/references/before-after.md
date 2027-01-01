# Before-and-after comparison

Also give a concise conclusion in the reply text that matches the labels or numbers in the page.

## 1. Comparing flows and states

- On a wide screen, place the two side by side, with before on the left and after on the right. Below `640px`, stack them vertically.
- Narrow the core nodes to the affected scope, and mark module and process boundaries.
- When the nodes are dense, add a "Side by side / Before / After" [toggle control](controls.md#1-toggle-controls-and-buttons).
- Show each difference with color and also with a line style or a symbol:

| Meaning of the change | Badge / line style | Theme token |
| --- | --- | --- |
| Unchanged (context) | Solid line, subdued background | `--surface-inset` + `--border-1` + `--text-secondary` |
| Added | `+`, emphasized solid line | `--surface-success-subtle` + `--success` |
| Removed / deprecated | `-`, dashed line / strikethrough | `--surface-danger-subtle` + `--danger` |
| Changed / switched | `~`, highlighted border | `--dokod-brand-soft` + `--brand-primary` |
| Risk notice | `!`, warning emphasis | `--surface-warning-subtle` + `--warning` |

## 2. Techniques for UI changes and comparing options (optional reference)

- **Side-by-side or toggled views**: When the overall layout, the visual hierarchy, or the feel of an interaction changes, provide a side-by-side view or a "Before / After" toggle. When you need to collect the user's preference between options or further comments, you can combine this with [click-to-reply](controls.md#2-click-to-prefill-or-send-feedback) and put feedback buttons at the bottom of the cards.
- **Highlighted differences and side notes**: When the changes are concentrated in a few areas, frame each changed area with a soft outline or a light background, and write one sentence in the white space that gives the reason for the change. No extra numbering is needed.
- **Numbered callouts `① ② ③`**: When one screen has several small, scattered changes and you want one click to hide the explanations, you can adapt the snippet below and place it in the [basic skeleton](theme-and-template.md#2-basic-skeleton). Put each badge in the empty space beside its control, clear of text and clickable areas, and provide a switch that hides the callouts.

A prototype that explores an all-new option usually does not need change callouts.

```html
<style>
  .change { margin-block: 8px; }
  .prototype:has(#show-notes:checked) .change {
    outline: 1px dashed var(--text-secondary);
    outline-offset: 2px;
  }
  .badge {
    color: var(--text-primary); background: var(--surface-inset);
    border: 1px solid var(--border-1); border-radius: var(--radius-control);
    cursor: pointer;
  }
  .reasons, .detail { font-size: .875em; color: var(--text-secondary); }
  .reasons { display: flex; flex-wrap: wrap; gap: 4px 12px; }
  .detail { display: none; }
  .badge:is(:hover, :focus) + .detail, .detail.open { display: block; }
  .prototype:has(#show-notes:checked) .show-label,
  .prototype:has(#show-notes:not(:checked)) :is(.hide-label, .badge, .detail, .reasons) {
    display: none;
  }
</style>
<section class="prototype">
  <header><label><input id="show-notes" type="checkbox" checked>
    <span class="hide-label">Hide callouts</span><span class="show-label">Show change callouts</span>
  </label></header>
  <div class="change">
    <label>Search <input type="search"></label>
    <button type="button" class="badge" aria-label="Change 1" aria-describedby="reason-1">①</button>
    <div class="detail"></div>
  </div>
  <div class="change">
    <button type="button">Save draft</button>
    <button type="button" class="badge" aria-label="Change 2" aria-describedby="reason-2">②</button>
    <div class="detail"></div>
  </div>
  <div class="reasons">
    <span id="reason-1">① <strong>The search box is always visible</strong>, which saves the step of expanding it.</span>
    <span id="reason-2">② <strong>Save draft</strong> states what saving does, so nobody thinks it publishes immediately.</span>
  </div>
</section>
<script>
  for (const badge of document.querySelectorAll('.prototype .badge')) {
    const reason = document.getElementById(badge.getAttribute('aria-describedby'));
    const detail = badge.nextElementSibling;
    detail.innerHTML = reason.innerHTML;
    badge.onclick = () => detail.classList.add('open');
    badge.onblur = () => detail.classList.remove('open');
  }
</script>
```
