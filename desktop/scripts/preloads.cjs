// Preload bundles the build emits and the packaged app must ship. Kept in one
// place so the build and electron-builder's file list cannot drift apart.
const preloads = [
  ["src/computer/disk-access-preload.ts", "disk-access-preload.cjs"],
  ["src/preload.ts", "preload.cjs"],
  ["src/browser/panel/toolbar-preload.ts", "browser-toolbar-preload.cjs"],
  ["src/browser/import/page-preload.ts", "browser-page-preload.cjs"],
  ["src/browser/import/import-preload.ts", "browser-import-preload.cjs"],
  ["src/browser/overlay/agent-overlay-preload.ts", "browser-agent-overlay-preload.cjs"],
  ["src/browser/recording/recorder-preload.ts", "browser-recorder-preload.cjs"],
];

module.exports = { preloads, preloadBundles: preloads.map(([, outfile]) => `dist/${outfile}`) };
