import {
  type DefaultTreeAdapterTypes,
  defaultTreeAdapter,
  html as parse5Html,
  parse,
  serialize,
} from "parse5";

type HtmlDocument = DefaultTreeAdapterTypes.Document;
type HtmlNode = DefaultTreeAdapterTypes.Node;
type HtmlElement = DefaultTreeAdapterTypes.Element;

/** The theme an inline HTML page renders in. */
export type InlineHtmlTheme = "light" | "dark";
/** The themes a page declares through `<meta name="color-scheme">`. */
export type InlineHtmlColorScheme = InlineHtmlTheme | "both";

/**
 * What the host paints behind the page: the reply bubble or the chat canvas it
 * blends into, or a card of its own. The theme stylesheet picks matching colors.
 */
export type InlineHtmlBackdrop = "bubble" | "canvas" | "card";

/** A host shortcut the page forwards while it holds focus. */
export interface InlineHtmlShortcut {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}

export interface InlineHtmlImage {
  readonly src: string;
  readonly name: string;
}

/** Bounds of the selected text in the page's own viewport. */
export interface InlineHtmlSelectionRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** A place in the page's own viewport. */
export interface InlineHtmlPoint {
  readonly x: number;
  readonly y: number;
}

/** The page reports at most one character more, so the host can tell that a selection is too long. */
export const INLINE_HTML_MAX_SELECTION_TEXT = 12_000;
export const INLINE_HTML_MAX_REPLY_TEXT = 10_000;

export type InlineHtmlReplyMode = "prefill" | "send";

/** Text the owner sends, or puts into the composer, by clicking in an inline HTML page. */
export interface InlineHtmlReply {
  readonly mode: InlineHtmlReplyMode;
  readonly text: string;
}

/**
 * Why a reply did not go out:
 * `invalid` - no text, or a malformed request;
 * `too_long` - over `INLINE_HTML_MAX_REPLY_TEXT`;
 * `command` - starts with `/`, which only the composer may send;
 * `no_click` - not the direct result of the owner's own click;
 * `unavailable` - the conversation takes no message now;
 * `failed` - the server refused it or was not reached;
 * `unconfirmed` - it may have been sent; the conversation shows how to settle it.
 */
export type InlineHtmlReplyFailure =
  | "invalid"
  | "too_long"
  | "command"
  | "no_click"
  | "unavailable"
  | "failed"
  | "unconfirmed";

/** What `window.dokod.reply()` resolves to. `message` is for people, in the workbench's language. */
export type InlineHtmlReplyResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: InlineHtmlReplyFailure; readonly message: string };

/**
 * Messages the bridge script sends to the host, after host-side validation.
 * Method names follow MCP Apps where one exists; dokod-only ones use `dokod/`.
 */
export type InlineHtmlBridgeMessage =
  | { readonly kind: "size"; readonly height: number }
  | {
      readonly kind: "open-link";
      readonly id: string | number;
      readonly url: string;
      readonly metaKey: boolean;
      readonly ctrlKey: boolean;
    }
  | {
      readonly kind: "open-image";
      readonly images: readonly InlineHtmlImage[];
      readonly index: number;
    }
  | {
      readonly kind: "keydown";
      readonly key: string;
      readonly code: string;
      readonly metaKey: boolean;
      readonly ctrlKey: boolean;
      readonly shiftKey: boolean;
      readonly altKey: boolean;
      readonly repeat: boolean;
    }
  | {
      readonly kind: "wheel";
      readonly deltaX: number;
      readonly deltaY: number;
      readonly deltaMode: 0 | 1 | 2;
    }
  | {
      readonly kind: "selection";
      /** Null once the page has no selection to act on. */
      readonly selection: {
        readonly text: string;
        readonly rect: InlineHtmlSelectionRect;
        /** Where the pointer let go of the text; absent for a selection made with the keyboard. */
        readonly pointer?: InlineHtmlPoint;
      } | null;
    }
  | {
      readonly kind: "reply";
      readonly id: number;
      readonly reply: InlineHtmlReply;
    }
  | {
      readonly kind: "reply-refused";
      readonly id: number;
      readonly reason: "invalid" | "too_long" | "command";
    };

const HOST_CONTEXT_CHANGED = "ui/notifications/host-context-changed";
const SHORTCUTS = "dokod/notifications/shortcuts";
const MEASURE = "dokod/notifications/measure";
const SCROLL_POLICY = "dokod/notifications/scroll-policy";
const POINTER_UP = "dokod/notifications/pointer-up";
const SIZE_CHANGED = "ui/notifications/size-changed";
const OPEN_LINK = "ui/open-link";
const OPEN_IMAGE = "dokod/notifications/open-image";
const KEYDOWN = "dokod/notifications/keydown";
const WHEEL = "dokod/notifications/wheel";
const SELECTION = "dokod/notifications/selection";
const REPLY = "dokod/reply";

const MAX_HEIGHT = 100_000;
const MAX_URL_LENGTH = 8192;
const MAX_IMAGE_SRC_LENGTH = 16 * 1024 * 1024;
const MAX_IMAGE_NAME_LENGTH = 200;
const MAX_IMAGES = 100;
const MAX_WHEEL_DELTA = 10_000;

/**
 * Page-side bridge. Runs inside the sandboxed frame before the page's own
 * scripts; it is serialized with `toString`, so it must stay self-contained.
 */
function dokodInlineHtmlBridge(methods: {
  hostContextChanged: string;
  shortcuts: string;
  measure: string;
  scrollPolicy: string;
  pointerUp: string;
  sizeChanged: string;
  openLink: string;
  openImage: string;
  keydown: string;
  wheel: string;
  selection: string;
  reply: string;
  maxSelectionText: number;
}): void {
  const post = (message: Record<string, unknown>): void => {
    window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  };
  let nextId = 1;
  const replies = new Map<number, (result: unknown) => void>();
  // The host validates the request, so every refusal comes back the same way.
  const requestReply = (payload: unknown): Promise<unknown> =>
    new Promise((resolve) => {
      const input = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
      const id = nextId++;
      replies.set(id, resolve);
      post({
        id,
        method: methods.reply,
        params: {
          text: typeof input.text === "string" ? input.text : "",
          mode: input.mode === undefined ? "prefill" : String(input.mode),
        },
      });
    });
  try {
    Object.defineProperty(window, "dokod", {
      configurable: true,
      value: Object.freeze({ reply: requestReply }),
    });
  } catch {
    // Ignore when the host environment restricts defining properties on window.
  }
  const root = document.documentElement;
  let shortcuts: Array<Record<string, unknown>> = [];
  let allowRootScroll = false;

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const data = event.data as Record<string, unknown> | null;
    if (!data || data.jsonrpc !== "2.0") return;
    const settleReply = typeof data.id === "number" ? replies.get(data.id) : undefined;
    if (settleReply) {
      replies.delete(data.id as number);
      settleReply(data.result);
      return;
    }
    if (typeof data.method !== "string") return;
    const params = (data.params ?? {}) as Record<string, unknown>;
    if (data.method === methods.hostContextChanged) {
      if (params.theme === "light" || params.theme === "dark") {
        root.setAttribute("data-theme", params.theme);
      }
      if (
        params.backdrop === "bubble" ||
        params.backdrop === "canvas" ||
        params.backdrop === "card"
      ) {
        root.setAttribute("data-dokod-backdrop", params.backdrop);
      }
    } else if (data.method === methods.shortcuts) {
      shortcuts = Array.isArray(params.shortcuts)
        ? (params.shortcuts as Array<Record<string, unknown>>)
        : [];
    } else if (data.method === methods.measure) {
      schedule(true);
    } else if (data.method === methods.scrollPolicy) {
      const next = params.allowRootScroll === true;
      allowRootScroll = next;
      if (!next) {
        const scroller = document.scrollingElement;
        if (scroller && scroller.scrollTop !== 0) scroller.scrollTop = 0;
        if (document.body && document.body.scrollTop !== 0) document.body.scrollTop = 0;
      }
    } else if (data.method === methods.pointerUp) {
      if (!pointerSelecting || pointerUpRaf) return;
      if (typeof params.at === "number" && params.at < pointerDownAt) return;
      if (
        typeof params.pointerType === "string" &&
        activePointerType !== null &&
        params.pointerType !== activePointerType
      ) {
        return;
      }
      finishPointerSelection();
    }
  });

  const STYLE_CACHE_TTL_MS = 250;
  let styleVersion = 0;
  const styleCache = new WeakMap<
    Element,
    { scrollable: boolean; contain: boolean; checkedAt: number; version: number }
  >();
  let lastWheelTarget: EventTarget | null = null;
  let lastWheelScrollers: Array<{ el: Element; contain: boolean }> = [];
  let lastWheelCheckedAt = -Infinity;
  let lastWheelVersion = -1;
  const invalidateWheelStyleCache = (): void => {
    styleVersion += 1;
    lastWheelTarget = null;
    lastWheelScrollers = [];
  };

  let lastHeight = 0;
  let lastObservedWidth = -1;
  let lastObservedHeight = -1;
  let pendingHostHeight = 0;
  let frame = 0;
  let forceReport = false;
  const readObservedSize = (
    entries: readonly ResizeObserverEntry[],
  ): { width: number; height: number; fromBorderBox: boolean } | null => {
    const entry = entries[entries.length - 1];
    if (!entry) return null;
    const rawBorderBox = entry.borderBoxSize as
      | ResizeObserverSize
      | readonly ResizeObserverSize[]
      | undefined;
    const box = Array.isArray(rawBorderBox) ? rawBorderBox[0] : rawBorderBox;
    if (box && typeof box.inlineSize === "number" && typeof box.blockSize === "number") {
      return {
        width: Math.ceil(box.inlineSize),
        height: Math.ceil(box.blockSize),
        fromBorderBox: true,
      };
    }
    if (entry.contentRect) {
      return {
        width: Math.ceil(entry.contentRect.width),
        height: Math.ceil(entry.contentRect.height),
        fromBorderBox: false,
      };
    }
    return null;
  };
  const report = (): void => {
    frame = 0;
    const force = forceReport;
    forceReport = false;
    const initialRect = root.getBoundingClientRect();
    let width = initialRect.width;
    let height = Math.ceil(initialRect.height);
    if (width <= 0) return;
    // Only probe `height: max-content` when the root box may be viewport-bound
    // (e.g. `html { height: 100% }`), overflows its own box (e.g. an explicit
    // media-query `html { height: 400px }` clipping taller content), on the
    // initial measurement, or on an explicit host `measure` request. Ordinary
    // `height: auto` documents already expose their natural height without a
    // style-mutation forced reflow.
    const viewportHeight = window.innerHeight || 0;
    const scrollHeight = root.scrollHeight || 0;
    const needsMaxContentProbe =
      force ||
      lastHeight === 0 ||
      scrollHeight > height + 1 ||
      (viewportHeight > 0 && Math.abs(initialRect.height - viewportHeight) <= 1);
    if (needsMaxContentProbe) {
      const previous = root.style.height;
      root.style.height = "max-content";
      const measuredRect = root.getBoundingClientRect();
      width = measuredRect.width;
      height = Math.ceil(measuredRect.height);
      root.style.height = previous;
    }
    if (width > 0 && height > 0 && (force || height !== lastHeight)) {
      lastHeight = height;
      // When ResizeObserver and getBoundingClientRect share a 1:1 coordinate
      // space (no root CSS transform) and the host is about to resize the
      // iframe to match `height`, suppress the single ResizeObserver echo.
      pendingHostHeight =
        lastObservedHeight > 0 &&
        Math.abs(initialRect.height - lastObservedHeight) <= 1 &&
        height !== lastObservedHeight
          ? height
          : 0;
      post({ method: methods.sizeChanged, params: { height } });
    }
  };
  const schedule = (force = false): void => {
    if (force) forceReport = true;
    if (!frame) frame = requestAnimationFrame(report);
  };
  new ResizeObserver((entries) => {
    const size = readObservedSize(entries);
    if (size) {
      if (size.width <= 0 || size.height <= 0) {
        lastObservedWidth = size.width;
        lastObservedHeight = size.height;
        pendingHostHeight = 0;
        return;
      }
      if (lastHeight > 0 && size.width === lastObservedWidth) {
        if (size.height === lastObservedHeight) {
          return;
        }
        if (
          size.fromBorderBox &&
          pendingHostHeight > 0 &&
          size.height === pendingHostHeight
        ) {
          lastObservedHeight = size.height;
          pendingHostHeight = 0;
          return;
        }
      }
      lastObservedWidth = size.width;
      lastObservedHeight = size.height;
      pendingHostHeight = 0;
    }
    invalidateWheelStyleCache();
    schedule();
  }).observe(root);
  window.addEventListener("load", () => schedule());

  // Only embedded images: the host cannot load the page's remote images.
  const isZoomable = (image: HTMLImageElement): boolean =>
    /^data:image\//i.test(image.currentSrc || image.src) && !image.closest("a,button");

  document.addEventListener("click", (event) => {
    invalidateWheelStyleCache();
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.composedPath()[0];
    if (!(target instanceof Element)) return;
    // HTML and SVG links alike (diagram libraries render SVG `<a>`).
    const link = target.closest("a");
    const raw = link
      ? (link.getAttribute("href") ?? link.getAttribute("xlink:href") ?? "").trim()
      : "";
    if (link && raw) {
      if (raw.startsWith("#")) return;
      // The sandbox has no popups and an in-frame navigation would replace
      // the page, so every other link goes through the host or nowhere.
      event.preventDefault();
      let url = "";
      try {
        url = new URL(raw, document.baseURI).href;
      } catch {
        return;
      }
      if (/^https?:\/\//i.test(url)) {
        post({
          id: nextId++,
          method: methods.openLink,
          params: { url, metaKey: event.metaKey, ctrlKey: event.ctrlKey },
        });
      }
      return;
    }
    const replyTrigger = target.closest("[data-dokod-reply]");
    if (replyTrigger) {
      if (
        event.isTrusted === false ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        Boolean((replyTrigger as { disabled?: boolean }).disabled) ||
        replyTrigger.getAttribute("disabled") !== null ||
        replyTrigger.getAttribute("aria-disabled") === "true"
      ) {
        return;
      }
      const text = (replyTrigger.getAttribute("data-dokod-reply") ?? "").trim();
      const rawMode = (replyTrigger.getAttribute("data-dokod-reply-mode") ?? "").trim().toLowerCase();
      const mode = rawMode === "" ? "prefill" : rawMode;
      if (text && (mode === "prefill" || mode === "send")) void requestReply({ text, mode });
      return;
    }
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      !(target instanceof HTMLImageElement) ||
      !isZoomable(target)
    ) {
      return;
    }
    // Let page handlers claim the click first.
    setTimeout(() => {
      if (event.defaultPrevented) return;
      const images: Array<{ src: string; name: string }> = [];
      let index = -1;
      Array.prototype.forEach.call(document.images, (image: HTMLImageElement) => {
        if (!isZoomable(image)) return;
        if (image === target) index = images.length;
        images.push({ src: image.currentSrc || image.src, name: image.alt || image.title || "" });
      });
      if (index >= 0) post({ method: methods.openImage, params: { images, index } });
    });
  });

  const matches = (event: KeyboardEvent, shortcut: Record<string, unknown>): boolean =>
    typeof shortcut.key === "string" &&
    shortcut.key.toLowerCase() === event.key.toLowerCase() &&
    Boolean(shortcut.metaKey) === event.metaKey &&
    Boolean(shortcut.ctrlKey) === event.ctrlKey &&
    Boolean(shortcut.shiftKey) === event.shiftKey &&
    Boolean(shortcut.altKey) === event.altKey;
  window.addEventListener("keydown", (event) => {
    invalidateWheelStyleCache();
    // Keys pressed while composing belong to the input method.
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    const forwarded = shortcuts.some((shortcut) => matches(event, shortcut));
    if (!forwarded && event.key !== "Escape") return;
    // The host only gets a copy, so the browser's own action must be cancelled here.
    if (forwarded) event.preventDefault();
    post({
      method: methods.keydown,
      params: {
        key: event.key,
        code: event.code,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        repeat: event.repeat,
      },
    });
  });

  let selectionReported = false;
  let released: { text: string; x: number; y: number } | null = null;
  let selectionRaf = 0;
  let pointerSelecting = false;
  let pointerUpRaf = 0;
  let activePointerId: number | null = null;
  let activePointerType: string | null = null;
  let pointerDownAt = 0;
  const cancelSelectionSync = (): void => {
    if (selectionRaf) {
      cancelAnimationFrame(selectionRaf);
      selectionRaf = 0;
    }
  };
  const cancelPointerUpSync = (): void => {
    if (pointerUpRaf) {
      cancelAnimationFrame(pointerUpRaf);
      pointerUpRaf = 0;
    }
  };
  const resetPointerState = (): void => {
    cancelPointerUpSync();
    pointerSelecting = false;
    activePointerId = null;
    activePointerType = null;
  };
  const matchesActivePointer = (event: PointerEvent): boolean => {
    if (activePointerId !== null && typeof event.pointerId === "number") {
      return event.pointerId === activePointerId;
    }
    if (activePointerType !== null && typeof event.pointerType === "string") {
      return event.pointerType === activePointerType;
    }
    return true;
  };
  const reportSelection = (text: string, rect?: DOMRect): void => {
    if (!text && !selectionReported) return;
    selectionReported = text !== "";
    post({
      method: methods.selection,
      params: rect
        ? {
            text,
            rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
            ...(released?.text === text ? { pointer: { x: released.x, y: released.y } } : {}),
          }
        : { text },
    });
  };
  const syncSelection = (releasedAt?: { x: number; y: number }): void => {
    if (pointerSelecting) return;
    const selection = document.getSelection();
    const active = document.activeElement;
    const editing =
      active instanceof HTMLElement &&
      (active.isContentEditable || active.matches("input, textarea"));
    const text =
      selection && selection.rangeCount > 0 && !selection.isCollapsed && !editing
        ? selection.toString().trim().slice(0, methods.maxSelectionText + 1)
        : "";
    if (releasedAt) released = { text, ...releasedAt };
    reportSelection(text, text ? selection?.getRangeAt(0).getBoundingClientRect() : undefined);
  };
  const finishPointerSelection = (releasedAt?: { x: number; y: number }): void => {
    if (!pointerSelecting) return;
    cancelPointerUpSync();
    pointerUpRaf = requestAnimationFrame(() => {
      pointerUpRaf = 0;
      resetPointerState();
      syncSelection(releasedAt);
    });
  };
  const cancelPointerSelection = (): void => {
    if (!pointerSelecting) return;
    resetPointerState();
    syncSelection();
  };
  const recoverPointerReleasedOutside = (event: PointerEvent): void => {
    if (!pointerSelecting || pointerUpRaf || !matchesActivePointer(event)) return;
    if (
      !event.isPrimary ||
      event.pointerType !== "mouse" ||
      typeof event.buttons !== "number" ||
      (event.buttons & 1) !== 0
    ) {
      return;
    }
    resetPointerState();
    syncSelection();
  };
  document.addEventListener("selectionchange", () => {
    if (pointerSelecting || selectionRaf) return;
    selectionRaf = requestAnimationFrame(() => {
      selectionRaf = 0;
      syncSelection();
    });
  });
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (
        !event.isPrimary ||
        (event.pointerType === "mouse" && (event.button !== 0 || event.ctrlKey))
      ) {
        return;
      }
      cancelPointerUpSync();
      cancelSelectionSync();
      pointerSelecting = true;
      activePointerId = typeof event.pointerId === "number" ? event.pointerId : null;
      activePointerType = typeof event.pointerType === "string" ? event.pointerType : null;
      pointerDownAt = Date.now();
      released = null;
      reportSelection("");
    },
    { capture: true, passive: true },
  );
  window.addEventListener(
    "pointerup",
    (event) => {
      if (!pointerSelecting || !matchesActivePointer(event)) return;
      if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
      finishPointerSelection({ x: event.clientX, y: event.clientY });
    },
    { capture: true, passive: true },
  );
  window.addEventListener(
    "pointercancel",
    (event) => {
      if (!pointerSelecting || event.isPrimary === false || !matchesActivePointer(event)) return;
      cancelPointerSelection();
    },
    { capture: true, passive: true },
  );
  window.addEventListener("contextmenu", cancelPointerSelection, { capture: true, passive: true });
  window.addEventListener("pointermove", recoverPointerReleasedOutside, {
    capture: true,
    passive: true,
  });
  document.addEventListener("pointerleave", recoverPointerReleasedOutside, { passive: true });
  // Scrolling moves the text away from the reported place; leaving the page ends the selection's use.
  document.addEventListener(
    "scroll",
    () => {
      cancelSelectionSync();
      if (pointerUpRaf) resetPointerState();
      reportSelection("");
    },
    { capture: true, passive: true },
  );
  window.addEventListener("blur", () => {
    resetPointerState();
    cancelSelectionSync();
    reportSelection("");
  });

  const isScrollableOverflow = (value: string): boolean =>
    value === "auto" || value === "scroll" || value === "overlay";
  const canScrollY = (el: Element, deltaY: number, tolerance: number): boolean => {
    if (el.scrollHeight <= el.clientHeight + tolerance) return false;
    return deltaY < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1;
  };
  const readScrollStyle = (
    el: Element,
    now: number,
  ): { scrollable: boolean; contain: boolean; checkedAt: number } => {
    const cached = styleCache.get(el);
    if (
      cached &&
      cached.version === styleVersion &&
      now - cached.checkedAt <= STYLE_CACHE_TTL_MS
    ) {
      return cached;
    }
    const style = getComputedStyle(el);
    const entry = {
      scrollable: isScrollableOverflow(style.overflowY),
      contain: style.overscrollBehaviorY === "contain" || style.overscrollBehaviorY === "none",
      checkedAt: now,
      version: styleVersion,
    };
    styleCache.set(el, entry);
    return entry;
  };
  const resolveWheelScrollers = (
    event: WheelEvent,
    now: number,
  ): Array<{ el: Element; contain: boolean }> => {
    const target = event.target;
    const cacheableTarget =
      target instanceof Node &&
      !(target instanceof Element && (target.shadowRoot || target.assignedSlot));
    if (
      cacheableTarget &&
      target === lastWheelTarget &&
      target.isConnected &&
      lastWheelVersion === styleVersion &&
      now - lastWheelCheckedAt <= STYLE_CACHE_TTL_MS
    ) {
      let allConnected = true;
      for (let i = 0; i < lastWheelScrollers.length; i += 1) {
        if (!lastWheelScrollers[i].el.isConnected) {
          allConnected = false;
          break;
        }
      }
      if (allConnected) return lastWheelScrollers;
    }
    const scrollers: Array<{ el: Element; contain: boolean }> = [];
    let oldestCheckedAt = now;
    for (const node of event.composedPath()) {
      if (
        node === document.body ||
        node === document.documentElement ||
        node === document ||
        node === window
      ) {
        break;
      }
      if (!(node instanceof Element)) continue;
      if (typeof SVGElement === "function" && node instanceof SVGElement) continue;
      const info = readScrollStyle(node, now);
      if (info.checkedAt < oldestCheckedAt) oldestCheckedAt = info.checkedAt;
      if (info.scrollable) {
        scrollers.push({ el: node, contain: info.contain });
        if (info.contain) break;
      }
    }
    if (cacheableTarget) {
      lastWheelTarget = target;
      lastWheelScrollers = scrollers;
      lastWheelCheckedAt = oldestCheckedAt;
      lastWheelVersion = styleVersion;
    }
    return scrollers;
  };
  const registerWheelListener = (): void => {
    window.addEventListener(
      "wheel",
      (event) => {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const { deltaX, deltaY, deltaMode } = event;
        if (deltaY === 0 || Math.abs(deltaX) > Math.abs(deltaY)) return;
        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        const scrollers = resolveWheelScrollers(event, now);
        for (let i = 0; i < scrollers.length; i += 1) {
          const item = scrollers[i];
          if (canScrollY(item.el, deltaY, 1)) return;
          if (item.contain && item.el.scrollHeight > item.el.clientHeight + 1) return;
        }
        if (allowRootScroll) {
          const scroller = document.scrollingElement;
          if (scroller && canScrollY(scroller, deltaY, 2)) return;
          if (
            document.body &&
            document.body !== scroller &&
            readScrollStyle(document.body, now).scrollable &&
            canScrollY(document.body, deltaY, 2)
          ) {
            return;
          }
        }
        event.preventDefault();
        post({
          method: methods.wheel,
          params: { deltaX, deltaY, deltaMode },
        });
      },
      { passive: false },
    );
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", registerWheelListener, { once: true });
  } else {
    registerWheelListener();
  }
}

const BASE_STYLE = [
  "html{background:transparent;color-scheme:light}",
  'html[data-theme="dark"]{color-scheme:dark}',
  "body{margin:0;background:transparent;font-family:var(--font-ui);font-size:var(--text-body);line-height:var(--text-body--line-height);color:var(--text-primary);-webkit-font-smoothing:antialiased}",
  "code,kbd,pre,samp{font-family:var(--font-mono-system)}",
  ":where(:focus-visible){outline:2px solid var(--brand-primary);outline-offset:2px}",
  ':where(img[src^="data:image/"]:not(a img,button img)){cursor:zoom-in}',
].join("");

function childNodesOf(node: HtmlNode): HtmlNode[] {
  return "childNodes" in node ? node.childNodes : [];
}

function findElement(node: HtmlNode, tagName: string): HtmlElement | null {
  if ("tagName" in node && node.tagName === tagName) return node;
  for (const child of childNodesOf(node)) {
    const found = findElement(child, tagName);
    if (found) return found;
  }
  return null;
}

function attributeOf(element: HtmlElement, name: string): string | undefined {
  return element.attrs.find((attr) => attr.name === name)?.value;
}

function setAttribute(element: HtmlElement, name: string, value: string): void {
  const existing = element.attrs.find((attr) => attr.name === name);
  if (existing) existing.value = value;
  else element.attrs.push({ name, value });
}

/** The layout belongs to the author. Only a declared template gets host context. */
export function setPreviewSurface(
  root: HtmlElement | null,
  surface: "inline" | "standalone",
  theme?: InlineHtmlTheme,
): boolean {
  if (!root) return false;
  const layout = attributeOf(root, "data-dokod-layout");
  if (layout !== "stage" && layout !== "report") return false;
  setAttribute(root, "data-dokod-surface", surface);
  if (theme) setAttribute(root, "data-theme", theme);
  return true;
}

const INLINE_BRIDGE_SOURCE = dokodInlineHtmlBridge.toString();
const INLINE_BRIDGE_METHODS_JSON = JSON.stringify({
  hostContextChanged: HOST_CONTEXT_CHANGED,
  shortcuts: SHORTCUTS,
  measure: MEASURE,
  scrollPolicy: SCROLL_POLICY,
  pointerUp: POINTER_UP,
  sizeChanged: SIZE_CHANGED,
  openLink: OPEN_LINK,
  openImage: OPEN_IMAGE,
  keydown: KEYDOWN,
  wheel: WHEEL,
  selection: SELECTION,
  reply: REPLY,
  maxSelectionText: INLINE_HTML_MAX_SELECTION_TEXT,
});
const INLINE_BRIDGE_SCRIPT_TEXT = `(${INLINE_BRIDGE_SOURCE})(${INLINE_BRIDGE_METHODS_JSON});`;

function rawTextElement(tagName: "style" | "script", text: string, marker: string): HtmlElement {
  const closing = tagName === "style" ? /<\/style/giu : /<\/script/giu;
  const safe = text.replace(closing, `<\\/${tagName}`);
  const node = defaultTreeAdapter.createElement(tagName, parse5Html.NS.HTML, [
    { name: marker, value: "" },
  ]);
  defaultTreeAdapter.insertText(node, safe);
  return node;
}

export function readColorSchemeSupportFromMeta(
  meta: HtmlElement | null,
): InlineHtmlColorScheme {
  const tokens = new Set(
    (meta ? (attributeOf(meta, "content") ?? "") : "").toLowerCase().split(/\s+/u),
  );
  const light = tokens.has("light");
  const dark = tokens.has("dark");
  if (light && dark) return "both";
  return dark ? "dark" : "light";
}

export function injectInlineHtmlBridgeIntoDocument(
  document: HtmlDocument,
  options: { readonly themeCss: string; readonly theme: InlineHtmlTheme },
  targets?: {
    readonly html?: HtmlElement | null;
    readonly head?: HtmlElement | null;
  },
): void {
  const root = targets?.html ?? findElement(document, "html");
  const head = targets?.head ?? findElement(document, "head");
  if (!root || !head) {
    throw new Error("Inline HTML document has no html or head element after parsing");
  }
  setPreviewSurface(root, "inline");
  setAttribute(root, "data-theme", options.theme);
  const nodes = [
    rawTextElement("style", options.themeCss, "data-dokod-inline-html-theme"),
    rawTextElement("style", BASE_STYLE, "data-dokod-inline-html-base"),
    rawTextElement("script", INLINE_BRIDGE_SCRIPT_TEXT, "data-dokod-inline-html-bridge"),
  ];
  for (const node of nodes) node.parentNode = head;
  head.childNodes.unshift(...nodes);
}

/**
 * Puts the dokod theme stylesheet, the base style and the bridge script at the
 * start of `<head>` so the page's own styles and scripts come after them, and
 * sets the first-frame `<html data-theme>`.
 */
export function injectInlineHtmlBridge(
  html: string,
  options: { readonly themeCss: string; readonly theme: InlineHtmlTheme },
): string {
  const document = parse(html);
  injectInlineHtmlBridgeIntoDocument(document, options);
  return serialize(document);
}

export function inlineHtmlHostContextMessage(params: {
  readonly theme: InlineHtmlTheme;
  readonly backdrop: InlineHtmlBackdrop;
}) {
  return { jsonrpc: "2.0", method: HOST_CONTEXT_CHANGED, params } as const;
}

export function inlineHtmlShortcutsMessage(shortcuts: readonly InlineHtmlShortcut[]) {
  return { jsonrpc: "2.0", method: SHORTCUTS, params: { shortcuts } } as const;
}

export function inlineHtmlMeasureMessage() {
  return { jsonrpc: "2.0", method: MEASURE, params: {} } as const;
}

export function inlineHtmlScrollPolicyMessage(allowRootScroll: boolean) {
  return { jsonrpc: "2.0", method: SCROLL_POLICY, params: { allowRootScroll } } as const;
}

export function inlineHtmlPointerUpMessage(
  params: { readonly pointerType?: string; readonly at?: number } = {},
) {
  return { jsonrpc: "2.0", method: POINTER_UP, params } as const;
}

export function inlineHtmlResultMessage(id: string | number) {
  return { jsonrpc: "2.0", id, result: {} } as const;
}

export function inlineHtmlReplyResultMessage(id: number, result: InlineHtmlReplyResult) {
  return { jsonrpc: "2.0", id, result } as const;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readImage(value: unknown): InlineHtmlImage | undefined {
  if (!isRecord(value) || typeof value.src !== "string") return undefined;
  const src = value.src;
  if (src.length > MAX_IMAGE_SRC_LENGTH || !/^data:image\//iu.test(src)) return undefined;
  const name =
    typeof value.name === "string"
      ? Array.from(value.name.slice(0, MAX_IMAGE_NAME_LENGTH * 2).trim())
      : [];
  return { src, name: name.slice(0, MAX_IMAGE_NAME_LENGTH).join("") };
}

function readSelectionRect(value: unknown): InlineHtmlSelectionRect | undefined {
  if (!isRecord(value)) return undefined;
  const { left, top, width, height } = value;
  if (![left, top, width, height].every(Number.isFinite)) return undefined;
  return { left, top, width, height } as InlineHtmlSelectionRect;
}

function readPoint(value: unknown): InlineHtmlPoint | undefined {
  if (!isRecord(value)) return undefined;
  const { x, y } = value;
  return Number.isFinite(x) && Number.isFinite(y) ? ({ x, y } as InlineHtmlPoint) : undefined;
}

/**
 * Validates a message the page posted. Anything that is not a well-formed
 * bridge message returns `undefined` and is ignored by the host.
 */
export function parseInlineHtmlBridgeMessage(data: unknown): InlineHtmlBridgeMessage | undefined {
  if (!isRecord(data) || data.jsonrpc !== "2.0" || !isRecord(data.params)) return undefined;
  const params = data.params;
  switch (data.method) {
    case SIZE_CHANGED: {
      const height = params.height;
      return typeof height === "number" && Number.isFinite(height) && height > 0
        ? { kind: "size", height: Math.min(Math.ceil(height), MAX_HEIGHT) }
        : undefined;
    }
    case OPEN_LINK: {
      const id = data.id;
      const target = params.url;
      if (typeof id !== "string" && typeof id !== "number") return undefined;
      if (typeof target !== "string" || target.length > MAX_URL_LENGTH) return undefined;
      let parsed: URL;
      try {
        parsed = new URL(target);
      } catch {
        return undefined;
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
      return {
        kind: "open-link",
        id,
        url: parsed.href,
        metaKey: params.metaKey === true,
        ctrlKey: params.ctrlKey === true,
      };
    }
    case OPEN_IMAGE: {
      if (!Array.isArray(params.images) || params.images.length > MAX_IMAGES) return undefined;
      const index = typeof params.index === "number" ? params.index : -1;
      const images: InlineHtmlImage[] = [];
      let selected = -1;
      params.images.forEach((value, position) => {
        const image = readImage(value);
        if (!image) return;
        if (position === index) selected = images.length;
        images.push(image);
      });
      return selected >= 0 ? { kind: "open-image", images, index: selected } : undefined;
    }
    case KEYDOWN: {
      const { key, code } = params;
      if (typeof key !== "string" || typeof code !== "string") return undefined;
      return {
        kind: "keydown",
        key,
        code,
        metaKey: params.metaKey === true,
        ctrlKey: params.ctrlKey === true,
        shiftKey: params.shiftKey === true,
        altKey: params.altKey === true,
        repeat: params.repeat === true,
      };
    }
    case WHEEL: {
      const { deltaX, deltaY, deltaMode } = params;
      if (
        typeof deltaX !== "number" ||
        !Number.isFinite(deltaX) ||
        typeof deltaY !== "number" ||
        !Number.isFinite(deltaY) ||
        deltaY === 0 ||
        (deltaMode !== 0 && deltaMode !== 1 && deltaMode !== 2)
      ) {
        return undefined;
      }
      const clamp = (value: number) => Math.max(-MAX_WHEEL_DELTA, Math.min(MAX_WHEEL_DELTA, value));
      return {
        kind: "wheel",
        deltaX: clamp(deltaX),
        deltaY: clamp(deltaY),
        deltaMode,
      };
    }
    case SELECTION: {
      const { text } = params;
      if (typeof text !== "string" || text.length > INLINE_HTML_MAX_SELECTION_TEXT + 1) {
        return undefined;
      }
      if (!text.trim()) return { kind: "selection", selection: null };
      const rect = readSelectionRect(params.rect);
      const pointer = readPoint(params.pointer);
      return rect && { kind: "selection", selection: { text, rect, ...(pointer ? { pointer } : {}) } };
    }
    case REPLY: {
      const { id } = data;
      if (typeof id !== "number") return undefined;
      const { mode, text: rawText } = params;
      const text = typeof rawText === "string" ? rawText.trim() : "";
      if (!text || text.includes("\u0000") || (mode !== "prefill" && mode !== "send")) {
        return { kind: "reply-refused", id, reason: "invalid" };
      }
      if (text.length > INLINE_HTML_MAX_REPLY_TEXT) {
        return { kind: "reply-refused", id, reason: "too_long" };
      }
      if (text.startsWith("/")) return { kind: "reply-refused", id, reason: "command" };
      return { kind: "reply", id, reply: { mode, text } };
    }
    default:
      return undefined;
  }
}
