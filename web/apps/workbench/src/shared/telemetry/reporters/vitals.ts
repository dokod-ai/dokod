import type { TelemetryProperties } from "@dokod/telemetry";
import { readNetworkType, type TelemetryGuard } from "../guard.ts";

export interface WebVitalsOptions {
  readonly scopeProperties: TelemetryProperties;
  readonly eventName: "dokod.web.vitals" | "dokod.site.vitals";
  readonly report: (name: string, properties: TelemetryProperties) => void;
  readonly guard?: TelemetryGuard;
}

interface LargestContentfulPaintLike extends PerformanceEntry {
  readonly element?: { readonly tagName?: string } | null;
}

interface LayoutShiftLike extends PerformanceEntry {
  readonly value?: number;
  readonly hadRecentInput?: boolean;
}

interface EventTimingLike extends PerformanceEntry {
  readonly interactionId?: number;
}

type LcpElementType = "text" | "img" | "svg" | "canvas" | "video" | "other";

const INP_EVENT_TYPES = new Set(["click", "keydown", "pointerdown", "pointerup"]);
const MAX_TOP_INTERACTIONS = 10;

function classifyLcpElement(element: { readonly tagName?: string } | null | undefined): LcpElementType {
  const tag = element?.tagName?.toUpperCase();
  if (!tag) return "other";
  if (tag === "IMG" || tag === "IMAGE") return "img";
  if (tag === "SVG") return "svg";
  if (tag === "CANVAS") return "canvas";
  if (tag === "VIDEO") return "video";
  if (/^(P|H[1-6]|SPAN|DIV|A|LI|BLOCKQUOTE|PRE|CODE|LABEL|STRONG|EM|SECTION|ARTICLE|MAIN|HEADER|BUTTON)$/.test(tag)) {
    return "text";
  }
  return "other";
}

function classifyInpEvent(name: string): string {
  const normalized = name.toLowerCase();
  return INP_EVENT_TYPES.has(normalized) ? normalized : "other";
}

function roundMs(value: number | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.round(value);
}

/**
 * Observes Core Web Vitals (LCP, INP, CLS) plus FCP and TTFB using native
 * PerformanceObserver APIs and emits at most one summary event when the page
 * first becomes hidden or unloads (`pagehide`).
 */
export function startWebVitals(options: WebVitalsOptions): () => void {
  const { scopeProperties, eventName, report, guard } = options;
  let emitted = false;
  let disposed = false;
  let wasHidden = typeof document !== "undefined" && document.visibilityState === "hidden";

  let lcpMs: number | undefined;
  let lcpElementType: LcpElementType | undefined;
  let lcpFinalized = wasHidden;

  let clsValue: number | undefined;
  let clsSessionValue = 0;
  let clsSessionStart = 0;
  let clsPrevEnd = 0;

  let interactionCount = 0;
  let firstInput: { duration: number; eventType: string } | undefined;
  const interactionMaxById = new Map<number, { duration: number; eventType: string }>();
  const topInteractions: { id: number; duration: number; eventType: string }[] = [];

  const observers: PerformanceObserver[] = [];

  const recordTopInteraction = (id: number, duration: number, eventType: string) => {
    const existingIndex = topInteractions.findIndex((item) => item.id === id);
    if (existingIndex >= 0) {
      if (duration > topInteractions[existingIndex]!.duration) {
        topInteractions[existingIndex] = { id, duration, eventType };
      }
    } else if (
      topInteractions.length < MAX_TOP_INTERACTIONS ||
      duration > topInteractions[topInteractions.length - 1]!.duration
    ) {
      topInteractions.push({ id, duration, eventType });
    } else {
      return;
    }
    topInteractions.sort((a, b) => b.duration - a.duration);
    if (topInteractions.length > MAX_TOP_INTERACTIONS) {
      topInteractions.length = MAX_TOP_INTERACTIONS;
    }
  };

  const observe = (init: PerformanceObserverInit, callback: (entries: readonly PerformanceEntry[]) => void) => {
    if (typeof PerformanceObserver === "undefined") return;
    try {
      const observer = new PerformanceObserver((list) => {
        if (!disposed) callback(list.getEntries());
      });
      observer.observe(init);
      observers.push(observer);
    } catch {
      // Unsupported entry type in this browser.
    }
  };

  observe({ type: "largest-contentful-paint", buffered: true }, (entries) => {
    if (lcpFinalized) return;
    for (const entry of entries) {
      const lcp = entry as LargestContentfulPaintLike;
      if (Number.isFinite(lcp.startTime) && lcp.startTime >= 0) {
        lcpMs = Math.round(lcp.startTime);
        lcpElementType = classifyLcpElement(lcp.element);
      }
    }
  });

  observe({ type: "layout-shift", buffered: true }, (entries) => {
    for (const entry of entries) {
      const shift = entry as LayoutShiftLike;
      if (shift.hadRecentInput || typeof shift.value !== "number" || !Number.isFinite(shift.value)) continue;
      if (clsValue === undefined) clsValue = 0;
      const startTime = shift.startTime;
      const endTime = startTime + shift.duration;
      if (
        clsSessionValue > 0 &&
        startTime - clsPrevEnd <= 1_000 &&
        endTime - clsSessionStart <= 5_000
      ) {
        clsSessionValue += shift.value;
      } else {
        clsSessionValue = shift.value;
        clsSessionStart = startTime;
      }
      clsPrevEnd = endTime;
      if (clsSessionValue > clsValue) {
        clsValue = clsSessionValue;
      }
    }
  });

  observe({ type: "first-input", buffered: true }, (entries) => {
    const entry = entries[0];
    if (!entry || !Number.isFinite(entry.duration)) return;
    firstInput = {
      duration: Math.round(entry.duration),
      eventType: classifyInpEvent(entry.name),
    };
  });

  observe(
    { type: "event", buffered: true, durationThreshold: 40 } as PerformanceObserverInit,
    (entries) => {
      for (const entry of entries) {
        const timing = entry as EventTimingLike;
        const id = timing.interactionId;
        if (!id || id <= 0 || !Number.isFinite(timing.duration)) continue;
        const duration = Math.round(timing.duration);
        const eventType = classifyInpEvent(timing.name);
        const prev = interactionMaxById.get(id);
        if (!prev) {
          interactionCount += 1;
          interactionMaxById.set(id, { duration, eventType });
          recordTopInteraction(id, duration, eventType);
        } else if (duration > prev.duration) {
          prev.duration = duration;
          prev.eventType = eventType;
          recordTopInteraction(id, duration, eventType);
        }
        // Bound map growth over very long sessions.
        if (interactionMaxById.size > 512) {
          const firstKey = interactionMaxById.keys().next().value;
          if (firstKey !== undefined) interactionMaxById.delete(firstKey);
        }
      }
    },
  );

  const finalizeLcp = () => {
    lcpFinalized = true;
  };

  const emit = (trigger: "hidden" | "pagehide") => {
    if (emitted || disposed) return;
    emitted = true;
    lcpFinalized = true;

    const perf = typeof performance !== "undefined" ? performance : undefined;
    const nav = perf?.getEntriesByType?.("navigation")?.[0] as PerformanceNavigationTiming | undefined;
    const fcpEntry = perf?.getEntriesByName?.("first-contentful-paint", "paint")?.[0];
    const fcpMs = roundMs(fcpEntry?.startTime);
    const ttfbMs = roundMs(nav?.responseStart);
    const cls = clsValue === undefined ? undefined : Math.round(clsValue * 10_000) / 10_000;

    let inpMs: number | undefined;
    let inpEventType: string | undefined;
    const perfInteractionCount =
      typeof (perf as (Performance & { interactionCount?: unknown }) | undefined)?.interactionCount === "number"
        ? ((perf as Performance & { interactionCount: number }).interactionCount)
        : 0;
    const totalInteractions = Math.max(interactionCount, perfInteractionCount, firstInput ? 1 : 0);
    if (topInteractions.length > 0) {
      const p98Index = Math.min(topInteractions.length - 1, Math.floor(totalInteractions / 50));
      const picked = topInteractions[p98Index]!;
      inpMs = picked.duration;
      inpEventType = picked.eventType;
    } else if (firstInput) {
      inpMs = firstInput.duration;
      inpEventType = firstInput.eventType;
    }

    // Never emit an empty vitals payload (e.g. headless/JSDOM without performance entries).
    if (
      lcpMs === undefined &&
      inpMs === undefined &&
      cls === undefined &&
      fcpMs === undefined &&
      ttfbMs === undefined
    ) {
      cleanup();
      return;
    }

    if (guard && !guard.consumeBudget("vitals")) {
      cleanup();
      return;
    }

    report(eventName, {
      ...scopeProperties,
      lcp_ms: lcpMs,
      lcp_element_type: lcpMs !== undefined ? lcpElementType : undefined,
      inp_ms: inpMs,
      inp_event_type: inpEventType,
      inp_interactions: totalInteractions > 0 ? totalInteractions : undefined,
      cls,
      fcp_ms: fcpMs,
      ttfb_ms: ttfbMs,
      navigation_type: nav?.type,
      network_type: readNetworkType(),
      was_hidden: wasHidden,
      trigger,
    });
    cleanup();
  };

  const onVisibilityChange = () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      emit("hidden");
      wasHidden = true;
    }
  };
  const onPageHide = () => emit("pagehide");

  if (typeof window !== "undefined") {
    window.addEventListener("pointerdown", finalizeLcp, { once: true, capture: true });
    window.addEventListener("keydown", finalizeLcp, { once: true, capture: true });
    window.addEventListener("pagehide", onPageHide);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }

  function cleanup() {
    if (disposed) return;
    disposed = true;
    for (const observer of observers) {
      try {
        observer.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
    }
    observers.length = 0;
    if (typeof window !== "undefined") {
      window.removeEventListener("pointerdown", finalizeLcp, true);
      window.removeEventListener("keydown", finalizeLcp, true);
      window.removeEventListener("pagehide", onPageHide);
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
  }

  return cleanup;
}
