import type { WorkspaceFileViewerVariant } from "./workspaceFileViewerHostOptions.ts";

const CARD_VIEWER_CHROME_CSS = `
/* Card renderers live in a shadow root; suppress their internal scrollbars too. */
:host, * {
  scrollbar-width: none !important;
}
*::-webkit-scrollbar {
  display: none !important;
}

.excel-wrapper .toolbar,
.fv-audio-control,
.fv-audio-meter,
.fv-video-heading,
.fv-video-hint,
.fv-video-software-controls,
.iwork-nav,
.ofd-toolbar,
.pdf-nav-pane,
.pdf-toolbar,
.pptx-slideshow-button {
  display: none !important;
}
.iwork-viewer {
  grid-template-columns: minmax(0, 1fr) !important;
}
`;

// Flyfish 2.3.0 renders both a decorative progress meter and the native
// <audio controls> timeline. Full previews keep the native player as the sole
// interactive timeline until the renderer exposes a public control-mode option.
const SINGLE_AUDIO_PROGRESS_CSS = `
.fv-audio-meter {
  display: none !important;
}
`;

const FLAT_EMBEDDED_VIEWER_CSS = `
.markdown-viewer,
.flyfish-rtf-viewer,
.odf-viewer {
  padding: 0 !important;
  background: var(--file-viewer-render-surface-background, transparent) !important;
}
.markdown-body,
.flyfish-rtf-paper,
.odf-shell,
.odf-page {
  width: 100% !important;
  max-width: none !important;
  min-height: 100% !important;
  margin: 0 !important;
  border: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
}
`;

// The renderer paints dark Markdown on its own blue-black page, which ends with
// the text and leaves a seam above the panel. Use the panel surface and derive
// code, table and quote colors from it. Light Markdown already matches.
const DARK_MARKDOWN_CSS = `
[data-viewer-theme='dark'] .markdown-body {
  --bgColor-default: var(--file-viewer-render-surface-background, var(--background-fronted)) !important;
  --bgColor-muted: var(--ink-wash-4) !important;
  --bgColor-neutral-muted: var(--ink-wash-10) !important;
  --borderColor-default: var(--ink-wash-16) !important;
  --borderColor-muted: var(--border-1) !important;
  --borderColor-neutral-muted: var(--border-1) !important;
  --fgColor-default: var(--text-primary) !important;
  --fgColor-muted: var(--text-secondary) !important;
  --fgColor-accent: var(--text-link) !important;
}
`;

// Card crops stay flat; full PDF previews retain a distinct reading canvas.
const CARD_PDF_CSS = `
.pdf-wrapper,
.pdf-shell {
  background: var(--file-viewer-render-surface-background, transparent) !important;
}
.pdfViewer {
  padding: 0 !important;
}
.pdfViewer .page {
  border: 0 !important;
  border-image: none !important;
}
`;

const PDF_LOADING_CSS = `
.pdf-state:not(.pdf-state--error) {
  min-width: 0 !important;
  min-height: 0 !important;
  max-width: calc(100% - 32px);
  padding: 0 !important;
  border: 0 !important;
  border-radius: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  color: var(--text-secondary) !important;
  font-size: 14px;
  text-align: center;
}
`;

// Keep Markdown readable in the narrow asset crop instead of using the
// full document's heading scale and page gutters.
const CARD_MARKDOWN_CSS = `
.markdown-body {
  font-size: 14px !important;
  padding: 12px !important;
  min-width: 0 !important;
}
.markdown-body h1,
.markdown-body h2,
.markdown-body h3 {
  font-size: 14px !important;
  margin-top: 6px !important;
  margin-bottom: 6px !important;
  line-height: 1.4 !important;
}
`;

const PDF_READING_CSS = `
.pdf-shell, .pdf-wrapper {
  background: var(--background-1) !important;
  color: var(--text-primary) !important;
}
.pdf-toolbar {
  background: var(--background-fronted) !important;
  border-color: var(--line-1) !important;
  box-shadow: none !important;
}
.pdf-nav-pane, .pdf-nav-tabs, .pdf-toolbar-group {
  background: var(--background-panel) !important;
  border-color: var(--line-1) !important;
}
.pdf-nav-head {
  display: none !important;
  background: var(--background-panel) !important;
  border-color: var(--line-1) !important;
}
.pdf-nav-head, .pdf-nav-head strong, .pdf-nav-tabs button,
.pdf-icon-button, .pdf-scale-button, .pdf-toolbar-group {
  color: var(--text-primary) !important;
}
.pdf-icon-button:disabled, .pdf-scale-button:disabled {
  color: var(--text-disabled) !important;
}
.pdf-icon-button--active {
  color: var(--text-primary) !important;
  border-color: var(--line-1) !important;
  background: var(--transparency-hover) !important;
}
.pdf-viewport {
  background: var(--background-1) !important;
}
.pdf-wrapper {
  inset: 24px !important;
  width: auto !important;
  height: auto !important;
}
.pdfViewer {
  padding: 0 !important;
}
.pdf-page-list {
  display: flex !important;
  flex-direction: column;
  gap: 16px !important;
  padding: 16px 12px !important;
}
.pdf-page-button {
  flex: 0 0 auto;
  grid-template-columns: minmax(0, 1fr) !important;
  justify-items: center;
  gap: 8px !important;
  padding: 0 !important;
  border: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  color: var(--text-secondary) !important;
}
.pdf-page-thumb {
  width: 100% !important;
  max-width: 140px;
  height: 200px !important;
  min-height: 200px;
  overflow: hidden;
  border: 0 !important;
  background: var(--white-stationary) !important;
  box-shadow: 0 0 0 1px var(--line-1), var(--shadow-card-subtle);
}
.pdf-page-thumb canvas {
  height: 100% !important;
  object-fit: contain;
  background: var(--white-stationary) !important;
}
.pdf-page-button--active .pdf-page-thumb {
  box-shadow: 0 0 0 2px var(--accent);
}
.pdf-page-button:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: 4px;
}
.pdf-page-label { text-align: center; }
.pdf-nav-tabs button.active, .pdf-nav-tabs button:hover {
  background: var(--transparency-hover) !important;
  border-color: var(--line-1) !important;
}
.pdfViewer .page {
  border: 0 !important;
  border-image: none !important;
  margin: 0 auto 16px !important;
  background: var(--white-stationary) !important;
  box-shadow: 0 0 0 1px var(--line-1), var(--shadow-card-subtle) !important;
}
`;

const CODE_WRAP_CSS = `
.code-viewer,
.code-area,
.code-area pre,
.code-area code {
  min-width: 0 !important;
  max-width: 100% !important;
}
.code-area {
  overflow-x: hidden !important;
}
.code-area pre,
.code-area code {
  width: 100% !important;
  white-space: pre-wrap !important;
  overflow-wrap: anywhere !important;
  word-break: break-word !important;
}
`;

const WRAPPED_CODE_FILE_PATTERN =
  /\.(?:css|html?|ini|js|json|json5|jsonc|jsx|log|mjs|sql|text|toml|ts|tsx|txt|vue|xml|ya?ml)$/iu;

export function createWorkspaceFileViewerChromeSuppressionCss(
  variant?: WorkspaceFileViewerVariant,
  fileName?: string
): string | null {
  const audioCss = isAudioFile(fileName) ? SINGLE_AUDIO_PROGRESS_CSS : "";
  const chromeCss =
    variant === "window"
      ? audioCss
      : variant === "card"
        ? `${FLAT_EMBEDDED_VIEWER_CSS}\n${CARD_PDF_CSS}\n${CARD_MARKDOWN_CSS}\n${CARD_VIEWER_CHROME_CSS}`
        : `${FLAT_EMBEDDED_VIEWER_CSS}\n${DARK_MARKDOWN_CSS}\n${audioCss}`;
  const codeCss = WRAPPED_CODE_FILE_PATTERN.test(fileName ?? "")
    ? CODE_WRAP_CSS
    : "";
  const readingCss =
    variant !== "card" && /\.pdf$/iu.test(fileName ?? "")
      ? PDF_READING_CSS
      : "";
  const loadingCss = /\.pdf$/iu.test(fileName ?? "") ? PDF_LOADING_CSS : "";
  const result =
    `${chromeCss}\n${readingCss}\n${loadingCss}\n${codeCss}`.trim();
  return result || null;
}

function isAudioFile(fileName?: string): boolean {
  return /\.(?:aac|flac|m4a|mp3|mpeg|oga|ogg|opus|wav|weba)$/iu.test(
    fileName ?? ""
  );
}

export function shouldSuppressWorkspaceViewerMediaControls(
  variant?: WorkspaceFileViewerVariant
): boolean {
  return variant === "card";
}
