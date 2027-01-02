import { text } from "../../app/i18n/current.ts";
import { messages, type Messages } from "../../app/i18n/messages.ts";
import { panelRectToContentRect, type PixelRect } from "../panel/layout.ts";
import type { AgentPointerKind as DrawnPointerKind, AgentPointerStep } from "./agent-pointer.ts";
import type { LocalBrowserTabSummary } from "../host.ts";
import type { AgentActivityEvent } from "../command/sock-rpc.ts";

export type AgentPointerKind = DrawnPointerKind | "clear";
export type AgentPointerBox = PixelRect;

/** A visible rounded box inside the pill view or glow viewport. */
export interface GlowCutoutRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
}

export interface GlowCutoutUpdate {
  readonly rects: readonly GlowCutoutRect[];
  readonly animateMs?: number;
}

export interface AgentPointerEvent {
  readonly tabId: string;
  readonly kind: AgentPointerKind;
  readonly x: number;
  readonly y: number;
  readonly box?: AgentPointerBox;
  readonly button?: "left" | "right" | "middle";
  readonly clickCount?: number;
  readonly deltaX?: number;
  readonly deltaY?: number;
  readonly durationMs?: number;
}

export type AgentOverlayMode = "hidden" | "agent-active" | "agent-idle" | "human";
export type AgentOverlayTheme = "light" | "dark" | "";

export type AgentOverlayStrings = Messages["overlay"];

const OVERLAY_STRING_KEYS = Object.keys(messages.en.overlay) as readonly (keyof AgentOverlayStrings)[];

/** What the user is told when a tab cannot go back to the Agent yet. */
export function handbackErrorText(reason: string | undefined, strings: AgentOverlayStrings): string | null {
  switch (reason) {
    case "page_not_responding":
      return strings.handbackNotRespondingError;
    default:
      return null;
  }
}

const KNOWN_AGENT_KEYS = new Set(["claude-code", "codex", "antigravity", "grok"]);

export interface AgentOverlayConfig {
  readonly theme?: AgentOverlayTheme;
  readonly lang?: string;
  readonly strings?: Partial<AgentOverlayStrings>;
  readonly agentKey?: string;
}

export interface AgentOverlayRenderState {
  readonly mode: AgentOverlayMode;
  readonly tabId: string | null;
  readonly glowVisible: boolean;
  readonly pillVisible: boolean;
  readonly actionText: string;
  readonly theme: AgentOverlayTheme;
  readonly lang: string;
  readonly strings: AgentOverlayStrings;
  /** The label of the button that closes an error. */
  readonly close: string;
  readonly agentKey: string;
  readonly bottomRightRadius: number;
  readonly maxPillWidth: number;
  readonly errorMessage: string | null;
}

export function sanitizeOverlayConfig(raw: unknown): AgentOverlayConfig {
  if (!raw || typeof raw !== "object") return {};
  const input = raw as Record<string, unknown>;
  let theme: AgentOverlayTheme | undefined;
  if (input.theme === "light" || input.theme === "dark" || input.theme === "") {
    theme = input.theme;
  }
  const lang = typeof input.lang === "string" && input.lang.trim().length > 0
    ? input.lang.trim()
    : undefined;
  let agentKey: string | undefined;
  if (typeof input.agentKey === "string") {
    const normalized = input.agentKey.trim().toLowerCase().replace(/[_\s]+/g, "-");
    const aliased = normalized === "claude" ? "claude-code" : normalized === "agy" ? "antigravity" : normalized;
    agentKey = KNOWN_AGENT_KEYS.has(aliased) ? aliased : "";
  }
  let strings: Partial<AgentOverlayStrings> | undefined;
  if (input.strings && typeof input.strings === "object") {
    const rawStrings = input.strings as Record<string, unknown>;
    const filtered: Partial<Record<keyof AgentOverlayStrings, string>> = {};
    let hasEntry = false;
    for (const key of OVERLAY_STRING_KEYS) {
      const value = rawStrings[key];
      if (typeof value === "string" && value.length > 0) {
        filtered[key] = value;
        hasEntry = true;
      }
    }
    if (hasEntry) strings = filtered;
  }
  return {
    ...(theme !== undefined ? { theme } : {}),
    ...(lang !== undefined ? { lang } : {}),
    ...(agentKey !== undefined ? { agentKey } : {}),
    ...(strings ? { strings } : {}),
  };
}

export function resolveOverlayStrings(
  overrides?: Partial<AgentOverlayStrings>,
): AgentOverlayStrings {
  return { ...text.overlay, ...overrides };
}

export function mapRpcMethodToActionText(
  method: string | null | undefined,
  strings: AgentOverlayStrings = text.overlay,
): string {
  switch (method) {
    case "tab new":
      return strings.actionNavigate;
    case "tab list":
      return strings.actionInspect;
    case "script run":
      return strings.actionScript;
    default:
      return "";
  }
}

export function doesActivityMatchTab(
  activity: AgentActivityEvent | null,
  activeTab: LocalBrowserTabSummary | null,
): boolean {
  if (!activity || !activeTab || activeTab.ownerKind !== "agent") return false;
  if (activity.pageId) {
    return activity.pageId === activeTab.tabId;
  }
  if (!activeTab.ownerLabel) return true;
  if (activeTab.ownerLabel.startsWith("Agent (")) {
    return activeTab.ownerLabel === `Agent (${activity.spaceId})`;
  }
  return true;
}

export interface ComputeAgentOverlayInput {
  readonly panelVisible: boolean;
  readonly occluded: boolean;
  readonly panelRect: PixelRect | null;
  readonly activeTab: LocalBrowserTabSummary | null;
  readonly activity: AgentActivityEvent | null;
  readonly activityActive: boolean;
  readonly strings?: AgentOverlayStrings;
}

export interface ComputedAgentOverlayState {
  readonly mode: AgentOverlayMode;
  readonly tabId: string | null;
  readonly glowVisible: boolean;
  readonly pillVisible: boolean;
  readonly actionText: string;
}

export function computeAgentOverlayState(
  input: ComputeAgentOverlayInput,
): ComputedAgentOverlayState {
  const strings = input.strings ?? text.overlay;
  const activeTab = input.activeTab;
  if (!input.panelVisible || input.occluded || !input.panelRect || !activeTab) {
    return {
      mode: "hidden",
      tabId: activeTab?.tabId ?? null,
      glowVisible: false,
      pillVisible: false,
      actionText: "",
    };
  }
  if (activeTab.ownerKind === "agent") {
    const isActive =
      input.activityActive && doesActivityMatchTab(input.activity, activeTab);
    return {
      mode: isActive ? "agent-active" : "agent-idle",
      tabId: activeTab.tabId,
      glowVisible: true,
      pillVisible: true,
      actionText: isActive
        ? mapRpcMethodToActionText(input.activity?.method, strings)
        : strings.agentWaiting,
    };
  }
  if (activeTab.ownerKind === "human") {
    return {
      mode: "human",
      tabId: activeTab.tabId,
      glowVisible: false,
      pillVisible: true,
      actionText: activeTab.pageCrashed ? strings.pageCrashed : activeTab.handoffReason ?? "",
    };
  }
  return {
    mode: "hidden",
    tabId: activeTab.tabId,
    glowVisible: false,
    pillVisible: false,
    actionText: "",
  };
}

function clampRectToSize(
  rect: PixelRect,
  size: { readonly width: number; readonly height: number },
): PixelRect {
  const x = Math.max(0, Math.min(rect.x, size.width));
  const y = Math.max(0, Math.min(rect.y, size.height));
  const right = Math.max(x, Math.min(rect.x + rect.width, size.width));
  const bottom = Math.max(y, Math.min(rect.y + rect.height, size.height));
  return {
    x,
    y,
    width: right - x,
    height: bottom - y,
  };
}

export function computeGlowScreenBounds(input: {
  readonly contentBounds: PixelRect;
  readonly panelRect: PixelRect;
  readonly zoomFactor: number;
  readonly isMac: boolean;
  readonly isFullScreen: boolean;
}): { readonly bounds: PixelRect; readonly bottomRightRadius: number } | null {
  const local = panelRectToContentRect(input.panelRect, {
    zoomFactor: input.zoomFactor,
  });
  const clamped = clampRectToSize(local, input.contentBounds);
  if (clamped.width < 40 || clamped.height < 40) return null;

  const touchesRight = local.x + local.width >= input.contentBounds.width - 2;
  const touchesBottom = local.y + local.height >= input.contentBounds.height - 2;
  const bottomRightRadius =
    input.isMac && !input.isFullScreen && touchesRight && touchesBottom ? 10 : 0;

  return {
    bounds: {
      x: Math.round(input.contentBounds.x + clamped.x),
      y: Math.round(input.contentBounds.y + clamped.y),
      width: Math.round(clamped.width),
      height: Math.round(clamped.height),
    },
    bottomRightRadius,
  };
}

const MAX_PILL_WIDTH_PX = 560;

export function computeMaxPillWidth(input: {
  readonly panelRect: PixelRect | null;
  readonly zoomFactor: number;
  readonly contentSize: { readonly width: number; readonly height: number };
}): number {
  if (!input.panelRect) return MAX_PILL_WIDTH_PX;
  const local = panelRectToContentRect(input.panelRect, {
    zoomFactor: input.zoomFactor,
  });
  const stage = clampRectToSize(local, input.contentSize);
  if (stage.width < 160) return MAX_PILL_WIDTH_PX;
  return Math.max(160, Math.min(MAX_PILL_WIDTH_PX, Math.floor(stage.width)));
}

/** The view of the pill without an error above it. It has 10px of room around the pill on every side. */
const PILL_VIEW_HEIGHT_PX = 58;
const PILL_PADDING_PX = 10;
const PILL_BAR_HEIGHT_PX = 38;
const PILL_RADIUS_PX = 12;
/** The pill goes to an edge that it is this close to. */
const PILL_SNAP_PX = 12;

export function defaultPillCutoutShapes(size: {
  readonly width: number;
  readonly height: number;
}): readonly GlowCutoutRect[] {
  const width = Math.max(0, size.width - PILL_PADDING_PX * 2);
  const height = Math.min(PILL_BAR_HEIGHT_PX, Math.max(0, size.height - PILL_PADDING_PX * 2));
  if (width < 2 || height < 2) return [];
  return [
    {
      x: PILL_PADDING_PX,
      y: Math.max(PILL_PADDING_PX, size.height - PILL_PADDING_PX - height),
      width,
      height,
      radius: PILL_RADIUS_PX,
    },
  ];
}

/** Maps visible pill shapes from main-window content coordinates into glow-window viewport coordinates. */
export function computeGlowCutoutRects(input: {
  readonly contentBounds: PixelRect;
  readonly glowBounds: PixelRect;
  readonly pillBounds: PixelRect;
  readonly shapes?: readonly GlowCutoutRect[];
}): readonly GlowCutoutRect[] {
  if (input.glowBounds.width < 2 || input.glowBounds.height < 2) return [];
  const source =
    input.shapes && input.shapes.length > 0
      ? input.shapes
      : defaultPillCutoutShapes(input.pillBounds);
  const originX = input.contentBounds.x + input.pillBounds.x - input.glowBounds.x;
  const originY = input.contentBounds.y + input.pillBounds.y - input.glowBounds.y;
  const result: GlowCutoutRect[] = [];
  for (const shape of source) {
    const localLeft = Math.max(0, Math.min(shape.x, input.pillBounds.width));
    const localTop = Math.max(0, Math.min(shape.y, input.pillBounds.height));
    const localRight = Math.max(localLeft, Math.min(shape.x + shape.width, input.pillBounds.width));
    const localBottom = Math.max(localTop, Math.min(shape.y + shape.height, input.pillBounds.height));

    const left = Math.max(0, Math.min(originX + localLeft, input.glowBounds.width));
    const top = Math.max(0, Math.min(originY + localTop, input.glowBounds.height));
    const right = Math.max(left, Math.min(originX + localRight, input.glowBounds.width));
    const bottom = Math.max(top, Math.min(originY + localBottom, input.glowBounds.height));
    const width = right - left;
    const height = bottom - top;
    if (width < 2 || height < 2) continue;
    const radius = Math.max(0, Math.min(shape.radius, width / 2, height / 2));
    result.push({
      x: Math.round(left * 2) / 2,
      y: Math.round(top * 2) / 2,
      width: Math.round(width * 2) / 2,
      height: Math.round(height * 2) / 2,
      radius: Math.round(radius * 2) / 2,
    });
  }
  return result;
}

/** Where the user put the pill of a tab: how much of the way that it can go across and down, from 0 to 1. */
export interface PillPlace {
  readonly x: number;
  readonly y: number;
}

const PILL_HOME: PillPlace = { x: 0.5, y: 1 };

interface PillStageInput {
  readonly panelRect: PixelRect;
  readonly zoomFactor: number;
  readonly contentSize: { readonly width: number; readonly height: number };
  readonly measuredSize: { readonly width: number; readonly height: number };
}

function measurePillStage(input: PillStageInput): {
  readonly stage: PixelRect;
  readonly width: number;
  readonly height: number;
  /** How far the pill can go from the top left. */
  readonly across: number;
  readonly down: number;
} | null {
  const local = panelRectToContentRect(input.panelRect, {
    zoomFactor: input.zoomFactor,
  });
  const stage = clampRectToSize(local, input.contentSize);
  if (stage.width < 160 || stage.height < 120) return null;

  const w = Math.min(Math.max(1, Math.ceil(input.measuredSize.width)), stage.width);
  const h = Math.min(Math.max(1, Math.ceil(input.measuredSize.height)), stage.height);
  return { stage, width: w, height: h, across: stage.width - w, down: stage.height - PILL_VIEW_HEIGHT_PX };
}

export function computePillContentBounds(input: PillStageInput & { readonly place?: PillPlace }): PixelRect | null {
  const measured = measurePillStage(input);
  if (!measured) return null;
  const { stage, width, height, across, down } = measured;
  const place = input.place ?? PILL_HOME;
  // An error stands above the pill, and has to fit into the panel as well.
  const error = Math.max(0, height - PILL_VIEW_HEIGHT_PX);
  return {
    x: stage.x + Math.round(place.x * across),
    y: stage.y + Math.max(0, Math.round(place.y * down) - error),
    width,
    height,
  };
}

/** Where the pill is after the user dragged it from `from` by some pixels. Once released, it goes to an edge close by. */
export function movePillPlace(
  input: PillStageInput & {
    readonly from?: PillPlace;
    readonly dx: number;
    readonly dy: number;
    readonly released: boolean;
  },
): PillPlace | null {
  const measured = measurePillStage(input);
  if (!measured) return null;
  const from = input.from ?? PILL_HOME;
  const along = (start: number, delta: number, room: number, home: number): number => {
    if (room <= 0) return home;
    const at = Math.max(0, Math.min(room, start * room + delta));
    if (input.released && at < PILL_SNAP_PX) return 0;
    if (input.released && room - at < PILL_SNAP_PX) return 1;
    return at / room;
  };
  return {
    x: along(from.x, input.dx, measured.across, PILL_HOME.x),
    y: along(from.y, input.dy, measured.down, PILL_HOME.y),
  };
}

export function scaleAndClampPointerEvent(
  event: AgentPointerStep & { readonly tabId: string; readonly box?: AgentPointerBox },
  options: {
    readonly guestZoomFactor: number;
    readonly viewport: { readonly width: number; readonly height: number };
    /** Where the page starts in the panel. It leaves a margin when it has another shape. */
    readonly origin?: { readonly x: number; readonly y: number };
  },
): AgentPointerEvent | null {
  const { viewport, origin = { x: 0, y: 0 } } = options;
  if (
    !Number.isFinite(viewport.width) ||
    !Number.isFinite(viewport.height) ||
    viewport.width < 1 ||
    viewport.height < 1 ||
    !Number.isFinite(event.x) ||
    !Number.isFinite(event.y)
  ) {
    return null;
  }
  const zoom =
    Number.isFinite(options.guestZoomFactor) && options.guestZoomFactor > 0
      ? options.guestZoomFactor
      : 1;
  const x = Math.max(0, Math.min(viewport.width, Math.round(event.x * zoom)));
  const y = Math.max(0, Math.min(viewport.height, Math.round(event.y * zoom)));

  let box: AgentPointerBox | undefined;
  if (
    event.box &&
    Number.isFinite(event.box.x) &&
    Number.isFinite(event.box.y) &&
    Number.isFinite(event.box.width) &&
    Number.isFinite(event.box.height) &&
    event.box.width > 0 &&
    event.box.height > 0
  ) {
    const rawLeft = event.box.x * zoom;
    const rawTop = event.box.y * zoom;
    const rawRight = (event.box.x + event.box.width) * zoom;
    const rawBottom = (event.box.y + event.box.height) * zoom;
    const left = Math.max(0, Math.min(viewport.width, Math.round(rawLeft)));
    const top = Math.max(0, Math.min(viewport.height, Math.round(rawTop)));
    const right = Math.max(left, Math.min(viewport.width, Math.round(rawRight)));
    const bottom = Math.max(top, Math.min(viewport.height, Math.round(rawBottom)));
    if (right - left >= 2 && bottom - top >= 2) {
      box = { x: origin.x + left, y: origin.y + top, width: right - left, height: bottom - top };
    }
  }

  return {
    tabId: event.tabId,
    kind: event.kind,
    x: origin.x + x,
    y: origin.y + y,
    ...(box ? { box } : {}),
    ...(event.button === "left" || event.button === "right" || event.button === "middle"
      ? { button: event.button }
      : {}),
    ...(typeof event.clickCount === "number" && Number.isFinite(event.clickCount)
      ? { clickCount: Math.max(1, Math.min(3, Math.trunc(event.clickCount))) }
      : {}),
    ...(typeof event.deltaX === "number" && Number.isFinite(event.deltaX)
      ? { deltaX: Math.round(event.deltaX) }
      : {}),
    ...(typeof event.deltaY === "number" && Number.isFinite(event.deltaY)
      ? { deltaY: Math.round(event.deltaY) }
      : {}),
    ...(typeof event.durationMs === "number" && Number.isFinite(event.durationMs)
      ? { durationMs: Math.max(0, Math.min(1000, Math.round(event.durationMs))) }
      : {}),
  };
}
