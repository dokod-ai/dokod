# Theme variables and basic skeleton

When a page is inline, the host injects the variables below and sets the transparent background, font, font size, line height, and text color. Pages in the sidebar, in a cover, or opened after download do not get this injection, so the file must carry fallback variables.

## 1. Theme variables

The tables below give the default values. When the page sits in a bubble or in the conversation flow, the host adjusts the background, block, and footnote colors among them to the actual background.

<!-- BEGIN GENERATED: inline-html-theme-tokens (scripts/sync-inline-html-theme.py) -->
### Text (4)

| Token | Light (`:root`) | Dark (`:root[data-theme="dark"]`) | Use |
| --- | --- | --- | --- |
| `--text-primary` | `#1d1d1f` | `#f6f6f6` | Main body text, titles |
| `--text-secondary` | `#59595e` | `#d1d1d1` | Secondary descriptions, labels |
| `--text-tertiary` | `#6e6e73` | `#a4a5a9` | Supporting footnotes, chart axes |
| `--text-link` | `#2f5db5` | `#8ab0f2` | Link text |

### Surfaces and borders (10)

| Token | Light (`:root`) | Dark (`:root[data-theme="dark"]`) | Use |
| --- | --- | --- | --- |
| `--background-session-flow` | `#ffffff` | `#18191b` | Background the page sits on (when inline, the same as the bubble or conversation flow background) |
| `--card` | `#ffffff` | `#27282b` | Card background |
| `--popover` | `#ffffff` | `#27282b` | Background of floating layers and dropdown menus |
| `--surface-inset` | `#f5f5f7` | `#141517` | Inset blocks, backing for code and charts |
| `--muted` | `#f5f5f7` | `#2e3034` | Background of table headers and secondary buttons |
| `--border-1` | `rgb(0 0 0 / 8%)` | `rgb(255 255 255 / 9%)` | Light dividers, thin card borders |
| `--border-2` | `#d2d2d7` | `#343538` | Emphasized borders, control boundaries |
| `--floating-edge` | `rgb(0 0 0 / 9%)` | `#343538` | Outer outline of floating layers |
| `--shadow-floating` | `0 2px 6px rgb(0 0 0 / 5%), 0 12px 32px -4px rgb(0 0 0 / 10%)` | `0 18px 44px rgb(0 0 0 / 56%)` | Shadow of floating layers |
| `--transparency-hover` | `rgb(0 0 0 / 4.2%)` | `rgb(255 255 255 / 9%)` | Transparent overlay for the hover state |

### Brand and status (9)

| Token | Light (`:root`) | Dark (`:root[data-theme="dark"]`) | Use |
| --- | --- | --- | --- |
| `--brand-primary` | `#3b6cc8` | `#3a66bd` | Main accent color, focus ring |
| `--brand-foreground` | `#ffffff` | `#ffffff` | Text on a brand background |
| `--dokod-brand-soft` | `rgb(59 108 200 / 9%)` | `rgb(58 102 189 / 18%)` | Highlight with a light brand background |
| `--success` | `#2f7249` | `#82b890` | Success / positive |
| `--warning` | `#9a5b1e` | `#c99b4f` | Warning / needs attention |
| `--danger` | `#b5383c` | `#c96b67` | Error / risk |
| `--surface-success-subtle` | `#eef5f0` | `rgb(130 184 144 / 12%)` | Light success background |
| `--surface-warning-subtle` | `#faf3ea` | `color-mix(in srgb, #c99b4f 15%, transparent)` | Light warning background |
| `--surface-danger-subtle` | `#f9eeee` | `color-mix(in srgb, #c96b67 16%, transparent)` | Light error background |

### Data visualization palette (8)

| Token | Light (`:root`) | Dark (`:root[data-theme="dark"]`) |
| --- | --- | --- |
| `--viz-1` | `#3b6cc8` | `#5a87d6` |
| `--viz-2` | `#9d70b5` | `#b38cc9` |
| `--viz-3` | `#c77542` | `#cf8a5e` |
| `--viz-4` | `#c2933f` | `#c99b4f` |
| `--viz-5` | `#3f8c5e` | `#74ae84` |
| `--viz-6` | `#c2ae4e` | `#c9bc6b` |
| `--viz-7` | `#3b6cc8` | `#5a87d6` |
| `--viz-8` | `#b85c77` | `#c97b92` |

### Corner radii and fonts (6)

| Token | Light / dark value | Use |
| --- | --- | --- |
| `--radius-card` | `12px` | Card corner radius |
| `--radius-control` | `8px` | Corner radius of buttons, tags, and controls |
| `--font-ui` | `"Inter Variable", "Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", system-ui, sans-serif` | Body font |
| `--font-mono-system` | `"Geist Mono Variable", "Geist Mono", "SF Mono", "IBM Plex Mono", "JetBrains Mono", monospace` | Monospace font |
| `--text-body` | `14px` | Body font size |
| `--text-body--line-height` | `21px` | Body line height |
<!-- END GENERATED: inline-html-theme-tokens -->

## 2. Basic skeleton

The fallback variables in the skeleton are written inside `:where()`, so they give way to the values that the host injects when the page is inline. Keep this wrapper when you make changes. When the page uses other theme variables, add both their light and dark values from the tables above.

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light dark" />
  <title>Title</title>
  <style>
    /* BEGIN GENERATED: inline-html-theme-fallback (scripts/sync-inline-html-theme.py) */
    :where(:root) {
      --text-primary: #1d1d1f;
      --text-secondary: #59595e;
      --text-tertiary: #6e6e73;
      --background-session-flow: #ffffff;
      --card: #ffffff;
      --surface-inset: #f5f5f7;
      --muted: #f5f5f7;
      --border-1: rgb(0 0 0 / 8%);
      --border-2: #d2d2d7;
      --transparency-hover: rgb(0 0 0 / 4.2%);
      --brand-primary: #3b6cc8;
      --radius-card: 12px;
      --radius-control: 8px;
      --font-ui: "Inter Variable", "Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", system-ui, sans-serif;
      --text-body: 14px;
      --text-body--line-height: 21px;
    }
    :where(:root[data-theme="dark"]) {
      --text-primary: #f6f6f6;
      --text-secondary: #d1d1d1;
      --text-tertiary: #a4a5a9;
      --background-session-flow: #18191b;
      --card: #27282b;
      --surface-inset: #141517;
      --muted: #2e3034;
      --border-1: rgb(255 255 255 / 9%);
      --border-2: #343538;
      --transparency-hover: rgb(255 255 255 / 9%);
      --brand-primary: #3a66bd;
    }
    @media (prefers-color-scheme: dark) {
      :where(:root:not([data-theme="light"])) {
        --text-primary: #f6f6f6;
        --text-secondary: #d1d1d1;
        --text-tertiary: #a4a5a9;
        --background-session-flow: #18191b;
        --card: #27282b;
        --surface-inset: #141517;
        --muted: #2e3034;
        --border-1: rgb(255 255 255 / 9%);
        --border-2: #343538;
        --transparency-hover: rgb(255 255 255 / 9%);
        --brand-primary: #3a66bd;
      }
    }
    /* END GENERATED: inline-html-theme-fallback */

    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: var(--font-ui);
      font-size: var(--text-body);
      line-height: var(--text-body--line-height);
      color: var(--text-primary);
    }
    .topbar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      min-height: 32px;
      padding-right: 112px;
      margin-bottom: 12px;
    }
    .topbar h1 { margin: 0; font-size: 16px; line-height: 1.4; }
    .chart {
      width: 100%;
      height: 280px;
    }
  </style>
</head>
<body>
  <header class="topbar"><h1>Title</h1></header>
  <div class="chart"><!-- SVG / Canvas chart --></div>
</body>
</html>
```
