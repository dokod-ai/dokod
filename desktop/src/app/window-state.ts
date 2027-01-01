import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const defaultWindowBounds: WindowBounds = {
  x: 200,
  y: 200,
  width: 1280,
  height: 860,
};

/**
 * The window is on screen before the workbench has drawn anything. It fills
 * that moment with the colour the page had the last time it was open: the theme
 * is the page's own setting, so the system's appearance says nothing about it.
 */
export interface WindowState extends WindowBounds {
  background: string;
}

/** What the workbench draws until the user picks another theme. */
export const defaultWindowBackground = "#ffffff";

const hexColor = /^#[0-9a-f]{6}$/iu;
const opaqueRgb = /^rgb\((\d{1,3}), (\d{1,3}), (\d{1,3})\)$/u;

/**
 * Turns the background a page computed for itself into a window colour. Only a
 * plain opaque `rgb()` counts; anything else leaves the window as it was.
 */
export function pageBackground(computed: unknown): string | undefined {
  const channels = typeof computed === "string" ? opaqueRgb.exec(computed)?.slice(1).map(Number) : undefined;
  if (!channels || channels.some((channel) => channel > 255)) return undefined;
  return "#" + channels.map((channel) => channel.toString(16).padStart(2, "0")).join("");
}

function isBounds(value: unknown): value is WindowBounds {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  const numbers = ["x", "y", "width", "height"].every((key) =>
    Number.isFinite(candidate[key]),
  );
  if (!numbers) return false;
  return (candidate.width as number) >= 800 && (candidate.height as number) >= 600;
}

export function loadWindowState(file: string): WindowState {
  const initial = { ...defaultWindowBounds, background: defaultWindowBackground };
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isBounds(parsed)) return initial;
    // A file from before the colour was kept has none.
    const { background } = parsed as { background?: unknown };
    return {
      x: parsed.x, y: parsed.y, width: parsed.width, height: parsed.height,
      background: typeof background === "string" && hexColor.test(background) ? background : defaultWindowBackground,
    };
  } catch {
    return initial;
  }
}

export function saveWindowState(file: string, state: WindowState): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state));
}

/**
 * A saved position can point at a display that is no longer attached, or at one
 * that got smaller since. Keeping it would leave nothing the user can grab, so
 * a window with less than a usable strip on screen returns to the top-left of
 * the first visible display.
 */
const minVisibleWidth = 120;
const minVisibleHeight = 80;

function visibleWidth(bounds: WindowBounds, area: WindowBounds): number {
  return Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
}

function visibleHeight(bounds: WindowBounds, area: WindowBounds): number {
  return Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
}

export function clampBounds(
  bounds: WindowBounds,
  visible: readonly WindowBounds[],
): WindowBounds {
  if (visible.length === 0) return bounds;
  const usable = visible.some(
    (area) =>
      visibleWidth(bounds, area) >= minVisibleWidth &&
      visibleHeight(bounds, area) >= minVisibleHeight,
  );
  if (usable) return bounds;
  const area = visible[0];
  return { ...bounds, x: area.x + 24, y: area.y + 24 };
}
