# Reading template

Align the title, filters, metrics, charts, and tables to the same left edge. Decide the number of columns by the readable width of the content, and put a wide table in `.scroll` so that only the table scrolls horizontally. Keep `data-dokod-layout` on the root node, because the host uses it to switch between the inline and standalone layouts.

```html
<!doctype html>
<html lang="en" data-dokod-layout="report">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>Report</title>
  <style>
    * { box-sizing: border-box; }
    :root { color-scheme: light dark; }
    :root[data-theme="light"] { color-scheme: light; }
    :root[data-theme="dark"] { color-scheme: dark; }
    body {
      margin: 0;
      background: var(--background-session-flow, light-dark(#fff, #18191b));
      color: var(--text-primary, light-dark(#1d1d1f, #f6f6f6));
      font: 14px/1.5 var(--font-ui, system-ui, sans-serif);
    }
    main {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 24px;
      padding: 12px;
      overflow-wrap: anywhere;
      container-type: inline-size;
    }
    [data-dokod-surface="inline"] body { background: transparent; }
    [data-dokod-surface="inline"] main { padding: 0; }
    [data-dokod-surface="inline"] main > :first-child { min-height: 32px; padding-right: 112px; }
    .metrics { display: grid; gap: 12px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
    @container (max-width: 416px) { .metrics { grid-template-columns: minmax(0, 1fr); } }
    .scroll { overflow-x: auto; }
    h1, h2, figure { margin: 0; }
    svg, img { display: block; max-width: 100%; height: auto; }
  </style>
</head>
<body>
  <main>
    <header><!-- Title, period, and filters --></header>
    <section class="metrics"><!-- Metrics --></section>
    <figure><!-- Responsive chart --></figure>
    <div class="scroll"><!-- Keep table semantics. A wide table scrolls horizontally only here. --></div>
  </main>
</body>
</html>
```

## Summary

When a report needs a summary at the start, use the styles below. In each sentence, bold 2–3 key terms, and put parameters and values in `<code>`. When the page is opened standalone, the host does not inject the variables used in these styles. Write the styles into the file together with the fallback variables from the [basic skeleton](theme-and-template.md#2-basic-skeleton).

```css
.summary { margin: 0; color: var(--text-secondary); font-size: 13px; line-height: 1.6; }
.summary strong { color: var(--text-primary); font-weight: 600; }
.summary code {
  padding: 0 5px;
  border: 1px solid var(--border-1);
  border-radius: 4px;
  background: var(--muted);
  color: var(--text-primary);
  font-size: 0.9em;
}
```

```html
<p class="summary"><strong>Weekly active users grew</strong> <code>12%</code>, mainly from <strong>new users</strong>, while retention of existing users stayed flat.</p>
```
