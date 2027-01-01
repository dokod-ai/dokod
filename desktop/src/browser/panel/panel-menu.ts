import { panelRectToContentRect, type PixelRect } from "./layout.ts";

/** One entry of the panel's overflow menu, as the workbench describes it. */
export interface BrowserPanelMenuCommand {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly separatorBefore: boolean;
}

/**
 * The workbench sends the labels because it owns the language; the shell only
 * draws them. Anything malformed is dropped rather than handed to Menu, which
 * rejects an item without a label.
 */
export function parseBrowserPanelMenu(raw: unknown): BrowserPanelMenuCommand[] {
  if (!Array.isArray(raw)) return [];
  const commands: BrowserPanelMenuCommand[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const { id, label, enabled, separatorBefore } = entry as Record<string, unknown>;
    if (typeof id !== "string" || id === "") continue;
    if (typeof label !== "string" || label === "") continue;
    commands.push({
      id,
      label,
      enabled: enabled !== false,
      separatorBefore: separatorBefore === true,
    });
  }
  return commands;
}

/**
 * A native menu opens where the page says its button is. Page rectangles are
 * CSS pixels; the menu is placed in window content pixels, like the panel rect.
 */
export function panelMenuPoint(
  anchor: PixelRect | null,
  options: { readonly zoomFactor: number },
): { readonly x: number; readonly y: number } | null {
  if (!anchor) return null;
  const { x, y, width, height } = anchor;
  if (![x, y, width, height].every(Number.isFinite)) return null;
  if (width <= 0 || height <= 0) return null;
  const scaled = panelRectToContentRect({ x, y, width, height }, options);
  return { x: scaled.x, y: scaled.y + scaled.height };
}
