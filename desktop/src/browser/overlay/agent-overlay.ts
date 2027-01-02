import { BrowserWindow, systemPreferences, WebContentsView } from "electron";
import { fileURLToPath } from "node:url";

import { locale, onLocaleChange, text } from "../../app/i18n/current.ts";
import {
  computeAgentOverlayState,
  computeGlowCutoutRects,
  computeGlowScreenBounds,
  computeMaxPillWidth,
  computePillContentBounds,
  movePillPlace,
  resolveOverlayStrings,
  type AgentOverlayConfig,
  type AgentOverlayRenderState,
  type AgentPointerEvent,
  type GlowCutoutRect,
  type GlowCutoutUpdate,
  type PillPlace,
} from "./agent-overlay-state.ts";
import type { BrowserPresentationInfo, LocalBrowserHostSnapshot } from "../host.ts";
import type { PixelRect } from "../panel/layout.ts";
import type { AgentActivityEvent } from "../command/sock-rpc.ts";

export const browserAgentOverlayPreloadUrl = new URL(
  "./browser-agent-overlay-preload.cjs",
  import.meta.url,
);
export const browserAgentGlowPageUrl = new URL("./browser-agent-glow.html", import.meta.url);
export const browserAgentPillPageUrl = new URL("./browser-agent-pill.html", import.meta.url);

const ACTIVITY_HOLD_MS = 650;
const ERROR_AUTO_CLEAR_MS = 6_000;
const DEFAULT_PILL_SIZE = { width: 394, height: 58 };
const PILL_GLIDE_DURATION_MS = 130;

type PanelKeyHandler = (event: { preventDefault(): void }, input: Electron.Input) => void;

export interface AgentOverlayControllerOptions {
  readonly getMainWindow: () => BrowserWindow | null;
  readonly getPanelKeyHandler: () => PanelKeyHandler | null;
  readonly onTakeover: (tabId?: string) => boolean;
  readonly onHandback: (tabId?: string) => Promise<{ ok: boolean; reason?: string }>;
}

export class AgentOverlayController {
  private readonly options: AgentOverlayControllerOptions;

  private snapshot: LocalBrowserHostSnapshot | null = null;
  private presentation: BrowserPresentationInfo | null = null;
  private activity: AgentActivityEvent | null = null;
  private activityActive = false;
  private activityHoldTimer: ReturnType<typeof setTimeout> | null = null;
  private occluded = false;
  private lastTrackedTabId: string | null = null;
  private errorMessage: string | null = null;
  private errorClearTimer: ReturnType<typeof setTimeout> | null = null;
  private config: AgentOverlayConfig = {};
  private measuredPillSize = DEFAULT_PILL_SIZE;
  private measuredPillShapes: readonly GlowCutoutRect[] = [];
  private pillReady = false;
  /** Where the user put the pill, by tab. */
  private readonly pillPlaces = new Map<string, PillPlace>();
  /** The press on the pill that is under way. It ends when its tab goes out of view. */
  private pillDrag: { readonly tabId: string; readonly from: PillPlace | undefined } | null = null;

  private glowWindow: BrowserWindow | null = null;
  private pillView: WebContentsView | null = null;
  private boundWindow: BrowserWindow | null = null;
  private lastState: AgentOverlayRenderState;
  private lastStateKey = "";
  private lastGlowBounds: PixelRect | null = null;
  private lastGlowBoundsKey = "";
  private lastPillBoundsKey = "";
  private lastCutout: GlowCutoutUpdate = { rects: [] };
  private lastCutoutKey = "";
  private hasActivePointer = false;
  private disposed = false;
  private readonly stopFollowingLocale = onLocaleChange(() => this.sync());

  private readonly handleWindowSync = (): void => {
    this.sync();
  };
  private readonly handleWindowHide = (): void => {
    this.pillDrag = null;
    this.hideGlowWindow();
  };
  private readonly handleWindowClosed = (): void => {
    this.disposeSurfaces();
  };
  private readonly handleZoomChanged = (): void => {
    this.sync();
  };
  private readonly handleWorkbenchLoaded = (): void => {
    this.pillDrag = null;
    this.pillPlaces.clear();
    this.sync();
  };

  constructor(options: AgentOverlayControllerOptions) {
    this.options = options;
    this.lastState = {
      mode: "hidden",
      tabId: null,
      glowVisible: false,
      pillVisible: false,
      actionText: "",
      theme: "",
      lang: locale,
      strings: resolveOverlayStrings(),
      close: text.close,
      agentKey: "",
      bottomRightRadius: 0,
      maxPillWidth: 560,
      errorMessage: null,
    };
  }

  currentState(): AgentOverlayRenderState {
    return this.lastState;
  }

  isOverlayWebContents(contentsId: number): boolean {
    if (this.glowWindow && !this.glowWindow.isDestroyed() && this.glowWindow.webContents.id === contentsId) {
      return true;
    }
    return this.isPillWebContents(contentsId);
  }

  isPillWebContents(contentsId: number): boolean {
    return Boolean(
      this.pillView && !this.pillView.webContents.isDestroyed() && this.pillView.webContents.id === contentsId,
    );
  }

  updateSnapshot(snapshot: LocalBrowserHostSnapshot): void {
    if (this.disposed) return;
    this.snapshot = snapshot;
    for (const tabId of this.pillPlaces.keys()) {
      if (!snapshot.tabs.some((tab) => tab.tabId === tabId)) this.pillPlaces.delete(tabId);
    }
    this.sync();
  }

  updatePresentation(info: BrowserPresentationInfo): void {
    if (this.disposed) return;
    this.presentation = info;
    this.sync();
  }

  updateActivity(event: AgentActivityEvent): void {
    if (this.disposed) return;
    if (event.activeCount > 0) {
      if (this.activityHoldTimer) {
        clearTimeout(this.activityHoldTimer);
        this.activityHoldTimer = null;
      }
      this.activity = event;
      this.activityActive = true;
      this.sync();
      return;
    }
    if (this.activityHoldTimer) clearTimeout(this.activityHoldTimer);
    this.activityHoldTimer = setTimeout(() => {
      this.activityHoldTimer = null;
      this.activityActive = false;
      this.activity = event;
      this.sync();
    }, ACTIVITY_HOLD_MS);
    this.activityHoldTimer.unref?.();
  }

  setOccluded(occluded: boolean): void {
    if (this.disposed || this.occluded === occluded) return;
    this.occluded = occluded;
    this.sync();
  }

  setConfig(config: AgentOverlayConfig): void {
    if (this.disposed) return;
    this.config = config;
    this.sync();
  }

  setErrorMessage(message: string | null): void {
    if (this.disposed) return;
    if (this.errorClearTimer) {
      clearTimeout(this.errorClearTimer);
      this.errorClearTimer = null;
    }
    this.errorMessage = message && message.length > 0 ? message : null;
    if (this.errorMessage) {
      this.errorClearTimer = setTimeout(() => {
        this.errorClearTimer = null;
        this.errorMessage = null;
        this.sync();
      }, ERROR_AUTO_CLEAR_MS);
      this.errorClearTimer.unref?.();
    }
    this.sync();
  }

  updatePillSize(raw: unknown): void {
    if (this.disposed || !raw || typeof raw !== "object") return;
    const candidate = raw as { width?: unknown; height?: unknown; shapes?: unknown };
    if (
      typeof candidate.width !== "number" ||
      typeof candidate.height !== "number" ||
      !Number.isFinite(candidate.width) ||
      !Number.isFinite(candidate.height)
    ) {
      return;
    }
    const size = {
      width: Math.max(48, Math.min(900, Math.ceil(candidate.width))),
      height: Math.max(32, Math.min(260, Math.ceil(candidate.height))),
    };
    const nextShapes: GlowCutoutRect[] = [];
    if (Array.isArray(candidate.shapes)) {
      for (const item of candidate.shapes.slice(0, 4)) {
        if (!item || typeof item !== "object") continue;
        const s = item as Record<string, unknown>;
        if (
          typeof s.x !== "number" || !Number.isFinite(s.x) ||
          typeof s.y !== "number" || !Number.isFinite(s.y) ||
          typeof s.width !== "number" || !Number.isFinite(s.width) || s.width < 2 ||
          typeof s.height !== "number" || !Number.isFinite(s.height) || s.height < 2
        ) {
          continue;
        }
        const radius = typeof s.radius === "number" && Number.isFinite(s.radius) ? Math.max(0, s.radius) : 12;
        nextShapes.push({
          x: Math.max(0, Math.min(size.width, s.x)),
          y: Math.max(0, Math.min(size.height, s.y)),
          width: Math.min(size.width, s.width),
          height: Math.min(size.height, s.height),
          radius,
        });
      }
    }
    const shapesEqual =
      nextShapes.length === this.measuredPillShapes.length &&
      nextShapes.every((s, i) => {
        const prev = this.measuredPillShapes[i];
        return prev && prev.x === s.x && prev.y === s.y && prev.width === s.width && prev.height === s.height && prev.radius === s.radius;
      });
    const wasReady = this.pillReady;
    this.pillReady = true;
    if (wasReady && this.measuredPillSize.width === size.width && this.measuredPillSize.height === size.height && shapesEqual) {
      return;
    }
    this.measuredPillSize = size;
    this.measuredPillShapes = nextShapes;
    this.syncPillBounds();
  }

  /** Follows the pointer that drags the pill. Returns whether the user is done with it. */
  dragPill(raw: unknown): boolean {
    const step = (raw ?? {}) as { type?: unknown; tabId?: unknown; dx?: unknown; dy?: unknown };
    const { type, dx, dy } = step;
    const { tabId, pillVisible } = this.lastState;
    if (this.disposed || !tabId || step.tabId !== tabId || !pillVisible) return false;
    if (type === "home") {
      this.pillDrag = null;
      this.pillPlaces.delete(tabId);
      this.syncPillBounds(true);
      return true;
    }
    if (type === "start") {
      this.pillDrag = { tabId, from: this.pillPlaces.get(tabId) };
      return false;
    }
    if (type !== "move" && type !== "end") return false;
    const drag = this.pillDrag;
    const stage = this.pillStage();
    if (drag?.tabId !== tabId || !stage || !Number.isFinite(dx) || !Number.isFinite(dy)) return false;
    const released = type === "end";
    const place = movePillPlace({ ...stage, from: drag.from, dx: dx as number, dy: dy as number, released });
    if (place) this.pillPlaces.set(tabId, place);
    if (released) this.pillDrag = null;
    this.syncPillBounds(released);
    return released;
  }

  activeTabId(): string | null {
    return this.lastState.tabId;
  }

  emitPointer(event: AgentPointerEvent): void {
    if (this.disposed || this.occluded || !this.lastState.glowVisible) return;
    if (event.tabId !== this.lastState.tabId) return;
    const glow = this.glowWindow;
    if (!glow || glow.isDestroyed() || !glow.isVisible() || glow.webContents.isDestroyed()) return;
    this.hasActivePointer = event.kind !== "clear";
    glow.webContents.send("browser-agent-overlay:pointer", event);
  }

  private clearPointer(): void {
    if (!this.hasActivePointer) return;
    this.hasActivePointer = false;
    const glow = this.glowWindow;
    if (!glow || glow.isDestroyed() || glow.webContents.isDestroyed()) return;
    glow.webContents.send("browser-agent-overlay:pointer", {
      tabId: "",
      kind: "clear",
      x: 0,
      y: 0,
    } satisfies AgentPointerEvent);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopFollowingLocale();
    if (this.activityHoldTimer) {
      clearTimeout(this.activityHoldTimer);
      this.activityHoldTimer = null;
    }
    if (this.errorClearTimer) {
      clearTimeout(this.errorClearTimer);
      this.errorClearTimer = null;
    }
    this.disposeSurfaces();
  }

  private bindWindow(mainWin: BrowserWindow): void {
    if (this.boundWindow === mainWin) return;
    this.unbindWindow();
    this.boundWindow = mainWin;
    mainWin.on("move", this.handleWindowSync);
    mainWin.on("moved", this.handleWindowSync);
    mainWin.on("resize", this.handleWindowSync);
    mainWin.on("resized", this.handleWindowSync);
    mainWin.on("show", this.handleWindowSync);
    mainWin.on("restore", this.handleWindowSync);
    mainWin.on("enter-full-screen", this.handleWindowSync);
    mainWin.on("leave-full-screen", this.handleWindowSync);
    mainWin.on("hide", this.handleWindowHide);
    mainWin.on("minimize", this.handleWindowHide);
    mainWin.once("closed", this.handleWindowClosed);
    mainWin.webContents.on("zoom-changed", this.handleZoomChanged);
    mainWin.webContents.on("did-navigate", this.handleWorkbenchLoaded);
  }

  private unbindWindow(): void {
    const win = this.boundWindow;
    if (!win) return;
    this.boundWindow = null;
    if (!win.isDestroyed()) {
      win.off("move", this.handleWindowSync);
      win.off("moved", this.handleWindowSync);
      win.off("resize", this.handleWindowSync);
      win.off("resized", this.handleWindowSync);
      win.off("show", this.handleWindowSync);
      win.off("restore", this.handleWindowSync);
      win.off("enter-full-screen", this.handleWindowSync);
      win.off("leave-full-screen", this.handleWindowSync);
      win.off("hide", this.handleWindowHide);
      win.off("minimize", this.handleWindowHide);
      win.off("closed", this.handleWindowClosed);
      if (!win.webContents.isDestroyed()) {
        win.webContents.off("zoom-changed", this.handleZoomChanged);
        win.webContents.off("did-navigate", this.handleWorkbenchLoaded);
      }
    }
  }

  private ensureGlowWindow(mainWin: BrowserWindow): BrowserWindow {
    if (this.glowWindow && !this.glowWindow.isDestroyed()) return this.glowWindow;
    const win = new BrowserWindow({
      parent: mainWin,
      frame: false,
      transparent: true,
      hasShadow: false,
      focusable: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      closable: false,
      fullscreenable: false,
      skipTaskbar: true,
      roundedCorners: false,
      show: false,
      backgroundColor: "#00000000",
      webPreferences: {
        preload: fileURLToPath(browserAgentOverlayPreloadUrl),
        contextIsolation: true,
        sandbox: true,
      },
    });
    win.setIgnoreMouseEvents(true);
    win.webContents.on("did-finish-load", () => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send("browser-agent-overlay:state", this.lastState);
        win.webContents.send("browser-agent-overlay:cutout", { rects: this.lastCutout.rects });
      }
    });
    void win.loadFile(fileURLToPath(browserAgentGlowPageUrl));
    this.glowWindow = win;
    this.lastGlowBoundsKey = "";
    return win;
  }

  private ensurePillView(mainWin: BrowserWindow): WebContentsView {
    if (this.pillView && !this.pillView.webContents.isDestroyed()) return this.pillView;
    const view = new WebContentsView({
      webPreferences: {
        preload: fileURLToPath(browserAgentOverlayPreloadUrl),
        contextIsolation: true,
        sandbox: true,
      },
    });
    view.setBackgroundColor("#00000000");
    view.setVisible(false);
    view.webContents.on("before-input-event", (event, input) => {
      this.options.getPanelKeyHandler()?.(event, input);
    });
    view.webContents.on("did-finish-load", () => {
      if (!view.webContents.isDestroyed()) {
        view.webContents.send("browser-agent-overlay:state", this.lastState);
      }
    });
    void view.webContents.loadFile(fileURLToPath(browserAgentPillPageUrl));
    mainWin.contentView.addChildView(view);
    this.pillView = view;
    this.lastPillBoundsKey = "";
    return view;
  }

  private hideGlowWindow(): void {
    this.lastGlowBounds = null;
    this.clearGlowCutout();
    this.lastCutoutKey = "";
    if (this.glowWindow && !this.glowWindow.isDestroyed()) {
      this.clearPointer();
      if (this.glowWindow.isVisible()) {
        this.glowWindow.hide();
      }
    }
  }

  private disposeSurfaces(): void {
    const win = this.boundWindow;
    this.unbindWindow();
    if (this.pillView) {
      const view = this.pillView;
      this.pillView = null;
      if (win && !win.isDestroyed()) {
        try {
          win.contentView.removeChildView(view);
        } catch {
          // Already removed.
        }
      }
      if (!view.webContents.isDestroyed()) {
        view.webContents.close();
      }
    }
    if (this.glowWindow) {
      const glow = this.glowWindow;
      this.glowWindow = null;
      if (!glow.isDestroyed()) {
        glow.destroy();
      }
    }
    this.lastGlowBounds = null;
    this.lastGlowBoundsKey = "";
    this.lastPillBoundsKey = "";
    this.pillReady = false;
    this.measuredPillShapes = [];
    this.lastCutout = { rects: [] };
    this.lastCutoutKey = "";
    this.lastStateKey = "";
  }

  private sync(): void {
    if (this.disposed) return;
    const mainWin = this.presentation?.mainWindow ?? this.options.getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      if (this.boundWindow && this.boundWindow !== mainWin) {
        this.disposeSurfaces();
      }
      this.bindWindow(mainWin);
    }

    const panelVisible = this.presentation?.panelVisible ?? false;
    const panelRect = this.presentation?.panelRect ?? null;
    const activeTabId = this.presentation?.activeTabId ?? this.snapshot?.activeTabId ?? null;
    const activeTab = activeTabId
      ? this.snapshot?.tabs.find((tab) => tab.tabId === activeTabId) ?? null
      : null;

    if (activeTabId !== this.lastTrackedTabId) {
      this.lastTrackedTabId = activeTabId;
      this.pillDrag = null;
      this.errorMessage = null;
      if (this.errorClearTimer) {
        clearTimeout(this.errorClearTimer);
        this.errorClearTimer = null;
      }
      this.clearPointer();
    }

    const strings = resolveOverlayStrings(this.config.strings);
    const computed = computeAgentOverlayState({
      panelVisible,
      occluded: this.occluded,
      panelRect,
      activeTab,
      activity: this.activity,
      activityActive: this.activityActive,
      strings,
    });

    if (computed.mode !== "human" && this.errorMessage) {
      this.errorMessage = null;
      if (this.errorClearTimer) {
        clearTimeout(this.errorClearTimer);
        this.errorClearTimer = null;
      }
    }

    // Fast path for ordinary user browsing (no agent/handoff overlay active):
    // avoid JSON serialization and window geometry queries on every resize/nav event.
    if (computed.mode === "hidden") {
      this.pillDrag = null;
      this.hideGlowWindow();
      if (this.pillView && !this.pillView.webContents.isDestroyed() && this.pillView.getVisible()) {
        this.pillView.setVisible(false);
      }
      if (this.lastState.mode !== "hidden" || this.lastState.tabId !== computed.tabId) {
        this.lastState = {
          ...this.lastState,
          mode: "hidden",
          tabId: computed.tabId,
          glowVisible: false,
          pillVisible: false,
          actionText: "",
          errorMessage: null,
        };
        this.lastStateKey = "";
      }
      return;
    }

    const canDisplayInWindow =
      mainWin !== null &&
      !mainWin.isDestroyed() &&
      mainWin.isVisible() &&
      !mainWin.isMinimized() &&
      panelRect !== null;

    let glowLayout: { readonly bounds: PixelRect; readonly bottomRightRadius: number } | null = null;
    if (computed.glowVisible && canDisplayInWindow && mainWin && panelRect) {
      glowLayout = computeGlowScreenBounds({
        contentBounds: mainWin.getContentBounds(),
        panelRect,
        zoomFactor: mainWin.webContents.getZoomFactor(),
        isMac: process.platform === "darwin",
        isFullScreen: mainWin.isFullScreen(),
      });
    }

    const maxPillWidth =
      mainWin && !mainWin.isDestroyed() && panelRect
        ? computeMaxPillWidth({
            panelRect,
            zoomFactor: mainWin.webContents.getZoomFactor(),
            contentSize: {
              width: mainWin.getContentBounds().width,
              height: mainWin.getContentBounds().height,
            },
          })
        : 560;

    const nextState: AgentOverlayRenderState = {
      mode: computed.mode,
      tabId: computed.tabId,
      glowVisible: computed.glowVisible,
      pillVisible: computed.pillVisible,
      actionText: computed.actionText,
      theme: this.config.theme ?? "",
      lang: this.config.lang ?? locale,
      strings: activeTab?.isEphemeral ? { ...strings, endControlAria: strings.endPrivateControlAria } : strings,
      close: text.close,
      agentKey: this.config.agentKey ?? "",
      bottomRightRadius: glowLayout?.bottomRightRadius ?? 0,
      maxPillWidth,
      errorMessage: this.errorMessage,
    };
    this.lastState = nextState;

    const stateKey = JSON.stringify(nextState);
    const stateChanged = stateKey !== this.lastStateKey;
    if (stateChanged) this.lastStateKey = stateKey;

    if (computed.glowVisible && canDisplayInWindow && mainWin && glowLayout) {
      const glow = this.ensureGlowWindow(mainWin);
      this.lastGlowBounds = glowLayout.bounds;
      const boundsKey = `${glowLayout.bounds.x},${glowLayout.bounds.y},${glowLayout.bounds.width},${glowLayout.bounds.height}`;
      if (boundsKey !== this.lastGlowBoundsKey) {
        glow.setBounds(glowLayout.bounds);
        this.lastGlowBoundsKey = boundsKey;
      }
      if (!glow.isVisible()) {
        this.lastCutoutKey = "";
        glow.showInactive();
      }
      if (stateChanged && !glow.webContents.isDestroyed()) {
        glow.webContents.send("browser-agent-overlay:state", nextState);
      }
    } else {
      this.hideGlowWindow();
    }

    if (computed.mode !== "agent-active" && computed.mode !== "agent-idle") {
      this.clearPointer();
    }

    if (computed.pillVisible && mainWin && !mainWin.isDestroyed() && panelRect) {
      const pill = this.ensurePillView(mainWin);
      const children = mainWin.contentView.children;
      if (children[children.length - 1] !== pill) {
        mainWin.contentView.removeChildView(pill);
        mainWin.contentView.addChildView(pill);
      }
      if (stateChanged && !pill.webContents.isDestroyed()) {
        pill.webContents.send("browser-agent-overlay:state", nextState);
      }
      this.syncPillBounds();
    } else {
      if (this.pillView && !this.pillView.webContents.isDestroyed()) {
        this.pillView.setVisible(false);
      }
      this.clearGlowCutout();
    }
  }

  /** What the pill can move in. */
  private pillStage() {
    const mainWin = this.presentation?.mainWindow ?? this.options.getMainWindow();
    const panelRect = this.presentation?.panelRect ?? null;
    if (!mainWin || mainWin.isDestroyed() || !panelRect) return null;
    const { width, height } = mainWin.getContentBounds();
    return {
      panelRect,
      zoomFactor: mainWin.webContents.getZoomFactor(),
      contentSize: { width, height },
      measuredSize: this.measuredPillSize,
    };
  }

  private syncPillBounds(glide = false): void {
    const pill = this.pillView;
    const stage = this.pillStage();
    if (!pill || pill.webContents.isDestroyed()) {
      this.clearGlowCutout();
      return;
    }
    if (!this.lastState.pillVisible || !stage) {
      pill.setVisible(false);
      this.clearGlowCutout();
      return;
    }
    const place = this.pillPlaces.get(this.lastState.tabId ?? "");
    const rect = computePillContentBounds({ ...stage, ...(place ? { place } : {}) });
    if (!rect) {
      pill.setVisible(false);
      this.clearGlowCutout();
      return;
    }
    const key = `${rect.x},${rect.y},${rect.width},${rect.height}`;
    const boundsChanged = key !== this.lastPillBoundsKey;
    const animated = boundsChanged && glide && !systemPreferences.getAnimationSettings().prefersReducedMotion;
    if (boundsChanged) {
      pill.setBounds(rect, animated ? { animate: { duration: PILL_GLIDE_DURATION_MS, easing: "ease-out" } } : undefined);
      this.lastPillBoundsKey = key;
    }
    if (!pill.getVisible()) {
      pill.setVisible(true);
    }
    this.syncGlowCutout(rect, animated ? PILL_GLIDE_DURATION_MS : 0);
  }

  private syncGlowCutout(pillBounds: PixelRect, animateMs: number): void {
    const mainWin = this.presentation?.mainWindow ?? this.options.getMainWindow();
    const glowBounds = this.lastGlowBounds;
    if (
      !this.pillReady ||
      !this.lastState.glowVisible ||
      !this.lastState.pillVisible ||
      !mainWin ||
      mainWin.isDestroyed() ||
      !glowBounds
    ) {
      this.clearGlowCutout();
      return;
    }
    const rects = computeGlowCutoutRects({
      contentBounds: mainWin.getContentBounds(),
      glowBounds,
      pillBounds,
      shapes: this.measuredPillShapes,
    });
    this.sendGlowCutout(rects, animateMs);
  }

  private clearGlowCutout(): void {
    this.sendGlowCutout([], 0);
  }

  private sendGlowCutout(rects: readonly GlowCutoutRect[], animateMs: number): void {
    const key = rects.map((r) => `${r.x},${r.y},${r.width},${r.height},${r.radius}`).join(";");
    if (key === this.lastCutoutKey) return;
    this.lastCutoutKey = key;
    const payload: GlowCutoutUpdate = animateMs > 0 ? { rects, animateMs } : { rects };
    this.lastCutout = payload;
    const glow = this.glowWindow;
    if (!glow || glow.isDestroyed() || glow.webContents.isDestroyed()) return;
    glow.webContents.send("browser-agent-overlay:cutout", payload);
  }
}
