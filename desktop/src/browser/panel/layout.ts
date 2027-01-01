export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Chrome lives inside the bounds the shell is given, so both surfaces agree on one number. */
export const browserToolbarHeight = 48;

/**
 * Stacks the toolbar above the page inside a rect. The browser view is a native
 * child of the window, so every layout has to be expressed in pixels relative to
 * the window's content view — there is no CSS to fall back on.
 */
export function layoutBrowser(rect: PixelRect): {
  readonly toolbar: PixelRect;
  readonly page: PixelRect;
} {
  const width = Math.max(0, Math.round(rect.width));
  const height = Math.max(0, Math.round(rect.height));
  const toolbarHeight = Math.min(browserToolbarHeight, height);
  return {
    toolbar: { x: rect.x, y: rect.y, width, height: toolbarHeight },
    page: {
      x: rect.x,
      y: rect.y + toolbarHeight,
      width,
      height: Math.max(0, height - toolbarHeight),
    },
  };
}

/**
 * Bounds the page reports are CSS pixels relative to its viewport; a native
 * child view is placed in the window's content coordinates. They coincide at
 * 100% zoom with a standard title bar and diverge the moment either changes, so
 * the conversion is one function with one test rather than arithmetic sprinkled
 * through the IPC handler.
 */
export function panelRectToContentRect(
  rect: PixelRect,
  options: { readonly zoomFactor: number },
): PixelRect {
  const zoom = options.zoomFactor > 0 ? options.zoomFactor : 1;
  return {
    x: Math.round(rect.x * zoom),
    y: Math.round(rect.y * zoom),
    width: Math.round(rect.width * zoom),
    height: Math.round(rect.height * zoom),
  };
}

export const DEFAULT_BACKGROUND_WIDTH = 1280;
export const DEFAULT_BACKGROUND_HEIGHT = 800;

/**
 * Where a tab sits on the offscreen stage. A tab that only stepped aside for a
 * dialog — or a user tab that already rendered in the panel — keeps the panel's
 * size, so switching tabs or opening a dialog does not reflow the page.
 */
export function backgroundViewRect(input: {
  readonly covered: boolean;
  readonly keepPanelSize?: boolean;
  readonly panelRect: PixelRect | null;
  readonly zoomFactor: number;
}): PixelRect {
  if ((input.covered || input.keepPanelSize) && input.panelRect) {
    const { width, height } = panelRectToContentRect(input.panelRect, { zoomFactor: input.zoomFactor });
    return { x: 0, y: 0, width, height };
  }
  return { x: 0, y: 0, width: DEFAULT_BACKGROUND_WIDTH, height: DEFAULT_BACKGROUND_HEIGHT };
}

/**
 * Shows a page of a fixed size in the panel as a picture: as large as it fits, in the middle. The page
 * keeps its layout whatever the panel does, as the picture of a cloud tab does.
 */
export function fitPage(
  page: { readonly width: number; readonly height: number },
  panel: PixelRect,
): { readonly rect: PixelRect; readonly scale: number } {
  const scale = Math.min(panel.width / page.width, panel.height / page.height);
  const width = Math.max(1, Math.round(page.width * scale));
  const height = Math.max(1, Math.round(page.height * scale));
  return {
    rect: {
      x: panel.x + Math.floor((panel.width - width) / 2),
      y: panel.y + Math.floor((panel.height - height) / 2),
      width,
      height,
    },
    scale,
  };
}

/** A panel the page reports hides; the views it covers must not stay on screen. */
export function isPanelRectUsable(rect: PixelRect): boolean {
  return (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    rect.width >= 240 &&
    rect.height >= 160
  );
}

/** The largest even size inside the box with the shape of the page, without enlarging it. */
export function recordingSize(
  page: { readonly width: number; readonly height: number },
  box: { readonly width: number; readonly height: number },
  deviceScale: number,
): { width: number; height: number } {
  const scale = Math.min(box.width / page.width, box.height / page.height, deviceScale);
  const even = (length: number) => Math.max(2, 2 * Math.round((length * scale) / 2));
  return { width: even(page.width), height: even(page.height) };
}
