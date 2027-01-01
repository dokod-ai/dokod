# Single-screen template

Keep the status, the scene, and the actions in the same group. After you start from the template, adjust it to the piece:

- Set `--ratio` to the actual aspect ratio of the scene, and set `--playable` to the narrowest scene width at which it can still be operated.
- When you omit the top bar, the top-right corner of the scene must stay clear of the host's floating buttons.
- When space gets narrower, let text wrap, shorten the descriptions, and always keep the key buttons.
- When the size changes, update only the display size, and keep the progress, focus, and selection. When the layout reflows, do not call the game's initialization or clear the canvas state.

Keep `data-dokod-layout` on the root node and the script at the end of the file, because the host uses them to switch between the inline and standalone layouts.

```html
<!doctype html>
<html lang="en" data-dokod-layout="stage">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>Single-screen interaction</title>
  <style>
    * { box-sizing: border-box; }
    :root { color-scheme: light dark; --gutter: 12px; --ratio: calc(672 / 458); --playable: 304px; }
    :root[data-theme="light"] { color-scheme: light; }
    :root[data-theme="dark"] { color-scheme: dark; }
    body {
      margin: 0;
      background: var(--background-session-flow, light-dark(#fff, #18191b));
      color: var(--text-primary, light-dark(#1d1d1f, #f6f6f6));
      font: 14px/1.5 var(--font-ui, system-ui, sans-serif);
    }
    main { display: flex; min-block-size: var(--available, auto); padding: var(--gutter); }
    [data-dokod-surface="inline"] body { background: transparent; }
    [data-dokod-surface="inline"] main { padding: 0; }
    .group {
      margin: auto;
      min-inline-size: 0;
      inline-size: 100%;
      max-inline-size: max(var(--playable), calc(var(--room) * var(--ratio)));
      container-type: inline-size;
    }
    .scene { aspect-ratio: var(--ratio); }
    .scene > :is(svg, canvas, img) { display: block; width: 100%; height: 100%; object-fit: contain; }
    header, footer { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
    header { padding-bottom: 16px; }
    [data-dokod-surface="inline"] header { min-height: 44px; padding-right: 112px; }
    footer { padding-top: 12px; }
  </style>
</head>
<body>
  <main>
    <div class="group">
      <header><!-- Status and score --></header>
      <div class="scene"><!-- Change the ratio and the minimum operable width to fit the actual scene --></div>
      <footer><!-- Actions and hints --></footer>
    </div>
  </main>
  <script>
    (() => {
      const surface = document.documentElement.dataset.dokodSurface;
      // Inline, the content determines the height first. Measure the window only in the standalone preview or in a downloaded copy.
      if (surface === "inline" || (!surface && window !== window.parent)) return;
      const main = document.querySelector("main");
      const group = main.querySelector(".group");
      const scene = group.querySelector(".scene");
      function fit() {
        const style = getComputedStyle(main);
        const inset = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
        const controls = group.getBoundingClientRect().height - scene.getBoundingClientRect().height;
        main.style.setProperty("--available", innerHeight + "px");
        main.style.setProperty("--room", Math.max(0, innerHeight - inset - controls) + "px");
      }
      fit();
      const observer = new ResizeObserver(() => requestAnimationFrame(fit));
      group.querySelectorAll("header, footer").forEach(row => observer.observe(row));
      window.addEventListener("resize", fit);
    })();
  </script>
</body>
</html>
```
