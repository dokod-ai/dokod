import type { HtmlPreviewHeadScript } from "./workspace-html-preview-document-service";

/**
 * Page-side bridge of a standalone HTML preview. The sandbox grants scripts
 * only, so links, generated downloads and Escape are handed to the host, and
 * text copying uses the copy command the sandbox still allows. It is serialized
 * with `toString`, so it must stay self-contained.
 */
function dokodStandaloneHtmlBridge(preview_id: string): void {
  const post = (kind: string, details: Record<string, unknown> = {}): void => {
    window.parent.postMessage(
      { channel: "dokod:file-preview", version: 1, preview_id, kind, details },
      "*",
    );
  };

  // The preview CSP refuses to fetch blob: URLs, so keep the Blob behind each one.
  const blobs = new Map<string, Blob>();
  const createObjectURL = URL.createObjectURL;
  const revokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = (source) => {
    const url = createObjectURL.call(URL, source);
    if (source instanceof Blob) blobs.set(url, source);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    blobs.delete(url);
    revokeObjectURL.call(URL, url);
  };
  const dataUrlBlob = (url: string): Blob | undefined => {
    const comma = url.indexOf(",");
    if (comma < 0) return undefined;
    try {
      const body = decodeURIComponent(url.slice(comma + 1));
      return new Blob([
        /;\s*base64$/i.test(url.slice(5, comma))
          ? Uint8Array.from(atob(body), (char) => char.charCodeAt(0))
          : body,
      ]);
    } catch {
      return undefined;
    }
  };

  const openLink = (raw: string): void => {
    let url = "";
    try {
      url = new URL(
        raw.startsWith("//") ? `https:${raw}` : raw,
        document.querySelector("base[href]") ? document.baseURI : undefined,
      ).href;
    } catch {
      // A relative link has no page to resolve against.
    }
    if (/^https?:\/\//i.test(url)) post("open-link", { url });
    else post("blocked");
  };
  const followLink = (link: Element): boolean => {
    const raw = (link.getAttribute("href") ?? link.getAttribute("xlink:href") ?? "").trim();
    if (!raw || raw.startsWith("#") || /^javascript:/i.test(raw)) return false;
    if (/^(?:blob|data):/i.test(raw)) {
      const blob = /^data:/i.test(raw) ? dataUrlBlob(raw) : blobs.get(raw);
      if (blob) post("download", { blob, name: link.getAttribute("download") ?? "" });
      else post("blocked");
    } else {
      openLink(raw);
    }
    return true;
  };
  window.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.composedPath()[0];
    const link = target instanceof Element ? target.closest("a") : null;
    if (link && followLink(link)) event.preventDefault();
  });
  // Export code usually clicks a link it never attached, which reaches no listener.
  const click = HTMLElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.isConnected || !followLink(this)) click.call(this);
  };
  const dispatchEvent = EventTarget.prototype.dispatchEvent;
  HTMLAnchorElement.prototype.dispatchEvent = function (event) {
    if (event.type === "click" && !this.isConnected && followLink(this)) return true;
    return dispatchEvent.call(this, event);
  };
  window.open = (url) => {
    openLink(String(url ?? ""));
    return null;
  };

  const refuseCopy = (): Promise<never> => {
    post("blocked");
    return Promise.reject(new DOMException("Copy is not allowed", "NotAllowedError"));
  };
  const writeText = (text: string): Promise<void> => {
    const focused = document.activeElement;
    const field = document.createElement("textarea");
    field.value = String(text);
    field.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.documentElement.appendChild(field);
    field.focus({ preventScroll: true });
    field.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } finally {
      field.remove();
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    }
    return copied ? Promise.resolve() : refuseCopy();
  };
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText, write: refuseCopy, readText: refuseCopy, read: refuseCopy },
  });

  window.addEventListener("keydown", (event) => {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229
    ) {
      return;
    }
    const target = event.composedPath()[0];
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable || target.matches("input,textarea,select"))
    ) {
      return;
    }
    post("escape");
  });

  // Selection reporting and host-driven text locating inside the sandboxed preview.
  const MAX_SELECTION_TEXT = 12_000;
  const MAX_LOCATION_CHARS = 120;
  const LOCATE_HIGHLIGHT_NAME = "dokod-locate-quote";
  const LOCATE_HIGHLIGHT_MS = 2800;
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG"]);
  let selectionReported = false;
  let released: { text: string; x: number; y: number } | null = null;
  let selectionRaf = 0;
  let pointerSelecting = false;
  let pointerUpRaf = 0;
  let activePointerId: number | null = null;
  let activePointerType: string | null = null;
  let locateClearTimer = 0;

  const clearLocateHighlight = (): void => {
    if (locateClearTimer) {
      clearTimeout(locateClearTimer);
      locateClearTimer = 0;
    }
    if (typeof CSS !== "undefined" && CSS.highlights) {
      CSS.highlights.delete(LOCATE_HIGHLIGHT_NAME);
    }
  };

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
  const nearestHeadingText = (node: Node | null): string => {
    const startEl =
      node instanceof Element ? node : node?.parentElement ?? null;
    if (!startEl) return "";
    const direct = startEl.closest("h1,h2,h3,h4,h5,h6");
    if (direct) {
      return (direct.textContent ?? "").replace(/\s+/gu, " ").trim().slice(0, MAX_LOCATION_CHARS);
    }
    let current: Element | null = startEl;
    while (current && current !== document.body && current !== document.documentElement) {
      let sibling = current.previousElementSibling;
      while (sibling) {
        if (/^H[1-6]$/.test(sibling.tagName)) {
          const text = (sibling.textContent ?? "").replace(/\s+/gu, " ").trim();
          if (text) return text.slice(0, MAX_LOCATION_CHARS);
        }
        sibling = sibling.previousElementSibling;
      }
      current = current.parentElement;
    }
    return "";
  };
  let hostPort: MessagePort | null = null;
  const postOnPort = (kind: string, details: Record<string, unknown> = {}): boolean => {
    if (!hostPort) return false;
    try {
      hostPort.postMessage({ channel: "dokod:file-preview", version: 1, preview_id, kind, details });
      return true;
    } catch {
      return false;
    }
  };
  const reportSelection = (
    text: string,
    rect?: DOMRect,
    location?: string,
    tooLong = false,
  ): void => {
    if (!text && !selectionReported) return;
    selectionReported = text !== "";
    postOnPort(
      "selection",
      rect
        ? {
            text,
            rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
            ...(released?.text === text ? { pointer: { x: released.x, y: released.y } } : {}),
            ...(location ? { location } : {}),
            ...(tooLong ? { tooLong: true } : {}),
          }
        : { text: "" },
    );
  };
  const syncSelection = (releasedAt?: { x: number; y: number }): void => {
    if (pointerSelecting) return;
    const selection = document.getSelection();
    const active = document.activeElement;
    const editing =
      active instanceof HTMLElement &&
      (active.isContentEditable || active.matches("input, textarea, select"));
    const rawText =
      selection && selection.rangeCount > 0 && !selection.isCollapsed && !editing
        ? selection.toString().trim()
        : "";
    const tooLong = rawText.length > MAX_SELECTION_TEXT;
    const text = tooLong ? rawText.slice(0, MAX_SELECTION_TEXT) : rawText;
    if (releasedAt) released = { text, ...releasedAt };
    if (!text) {
      reportSelection("");
      return;
    }
    const range = selection!.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      reportSelection("");
      return;
    }
    reportSelection(text, rect, nearestHeadingText(range.startContainer), tooLong);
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
      clearLocateHighlight();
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

  const locateInDocument = (rawText: string, rawLocation = ""): void => {
    const query = rawText.replace(/\s+/gu, " ").trim();
    if (!query || !document.body) return;
    const chunks: Array<{ node: Text; start: number; end: number; heading: string }> = [];
    const parts: string[] = [];
    let length = 0;
    let activeHeading = "";
    const visit = (node: Node): void => {
      if (node.nodeType === 3) {
        const textNode = node as Text;
        if (!textNode.length) return;
        chunks.push({
          node: textNode,
          start: length,
          end: length + textNode.length,
          heading: activeHeading,
        });
        parts.push(textNode.data);
        length += textNode.length;
        return;
      }
      if (node.nodeType !== 1) return;
      const el = node as Element;
      if (
        SKIP_TAGS.has(el.tagName) ||
        el.hasAttribute("hidden") ||
        el.hasAttribute("inert") ||
        el.getAttribute("aria-hidden") === "true" ||
        el.classList.contains("sr-only")
      ) {
        return;
      }
      if (/^H[1-6]$/.test(el.tagName)) {
        const headingText = (el.textContent ?? "").replace(/\s+/gu, " ").trim();
        if (headingText) activeHeading = headingText;
      }
      const isBlock = /^(?:ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DD|DIV|DL|DT|FIGCAPTION|FIGURE|FOOTER|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TD|TH|TR|UL|BR)$/.test(
        el.tagName,
      );
      if (isBlock && length > 0 && parts[parts.length - 1] !== "\n") {
        parts.push("\n");
        length += 1;
      }
      for (let i = 0; i < el.childNodes.length; i += 1) visit(el.childNodes[i]!);
      if (isBlock && length > 0 && parts[parts.length - 1] !== "\n") {
        parts.push("\n");
        length += 1;
      }
    };
    visit(document.body);
    const full = parts.join("");
    if (!full) return;

    const normalized = full.replace(/\s+/gu, " ");
    const targetLocation = rawLocation.replace(/\s+/gu, " ").trim().toLowerCase();
    const headingMatchTier = (heading: string): 0 | 1 | 2 => {
      if (!targetLocation) return 0;
      const norm = heading.replace(/\s+/gu, " ").trim().toLowerCase();
      if (!norm) return 0;
      if (norm === targetLocation) return 2;
      return targetLocation.length >= 12 &&
        norm.length >= 12 &&
        (norm.startsWith(targetLocation) || targetLocation.startsWith(norm))
        ? 1
        : 0;
    };
    const toRawOffset = (normOffset: number): number => {
      let norm = 0;
      let i = 0;
      while (i < full.length && norm < normOffset) {
        if (/\s/u.test(full[i]!)) {
          while (i < full.length && /\s/u.test(full[i]!)) i += 1;
          norm += 1;
        } else {
          i += 1;
          norm += 1;
        }
      }
      return i;
    };
    const buildRange = (
      matchStart: number,
      matchLen: number,
    ): { range: Range; first: { node: Text; start: number; end: number; heading: string } } | null => {
      const rawStart = toRawOffset(matchStart);
      const rawEnd = toRawOffset(matchStart + matchLen);
      const first = chunks.find((c) => c.end > rawStart);
      let last: { node: Text; start: number; end: number; heading: string } | undefined;
      for (let i = chunks.length - 1; i >= 0; i -= 1) {
        if (chunks[i]!.start < rawEnd) {
          last = chunks[i];
          break;
        }
      }
      if (!first || !last) return null;
      const range = document.createRange();
      range.setStart(first.node, Math.max(0, rawStart - first.start));
      range.setEnd(last.node, Math.min(last.node.length, rawEnd - last.start));
      return { range, first };
    };

    const candidates = [query];
    const firstLine = rawText
      .split(/\r?\n/u)
      .map((line) => line.replace(/\s+/gu, " ").trim())
      .find((line) => line.length >= 6);
    if (firstLine && firstLine !== query) candidates.push(firstLine);

    type BuiltLocate = {
      range: Range;
      first: { node: Text; start: number; end: number; heading: string };
    };
    let chosen: BuiltLocate | null = null;
    for (const candidate of candidates) {
      let searchFrom = 0;
      let seen = 0;
      let prefixCandidateHit: BuiltLocate | null = null;
      let firstCandidateHit: BuiltLocate | null = null;
      while (seen < 500) {
        const idx = normalized.indexOf(candidate, searchFrom);
        if (idx < 0) break;
        seen += 1;
        searchFrom = idx + 1;
        const built = buildRange(idx, candidate.length);
        if (!built) continue;
        if (!targetLocation) {
          chosen = built;
          break;
        }
        const nearest = nearestHeadingText(built.first.node);
        const tier = Math.max(
          headingMatchTier(nearest),
          headingMatchTier(built.first.heading),
        );
        if (tier === 2) {
          chosen = built;
          break;
        }
        if (tier === 1 && !prefixCandidateHit) prefixCandidateHit = built;
        if (!firstCandidateHit) firstCandidateHit = built;
      }
      if (chosen) break;
      if (prefixCandidateHit) {
        chosen = prefixCandidateHit;
        break;
      }
      if (firstCandidateHit) {
        chosen = firstCandidateHit;
        break;
      }
    }
    if (!chosen) return;

    const { range, first } = chosen;
    const scrollTarget = first.node.parentElement;
    if (scrollTarget) {
      const reduced =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      scrollTarget.scrollIntoView({ block: "center", behavior: reduced ? "instant" : "smooth" });
    }
    clearLocateHighlight();
    if (typeof CSS !== "undefined" && CSS.highlights && typeof Highlight !== "undefined") {
      if (!document.querySelector("style[data-dokod-locate-style]")) {
        const style = document.createElement("style");
        style.setAttribute("data-dokod-locate-style", "");
        style.textContent = `::highlight(${LOCATE_HIGHLIGHT_NAME}){background-color:Mark;color:MarkText;}`;
        (document.head ?? document.documentElement).appendChild(style);
      }
      CSS.highlights.set(LOCATE_HIGHLIGHT_NAME, new Highlight(range));
      locateClearTimer = window.setTimeout(clearLocateHighlight, LOCATE_HIGHLIGHT_MS);
    }
  };

  const handleHostCommand = (data: unknown): void => {
    if (
      !data ||
      typeof data !== "object" ||
      (data as { channel?: unknown }).channel !== "dokod:file-preview" ||
      (data as { version?: unknown }).version !== 1 ||
      (data as { preview_id?: unknown }).preview_id !== preview_id
    ) {
      return;
    }
    const payload = data as { kind?: unknown; details?: { text?: unknown; location?: unknown } };
    if (payload.kind === "pointer-up") {
      if (pointerSelecting) finishPointerSelection();
      return;
    }
    if (payload.kind === "locate") {
      const text =
        typeof payload.details?.text === "string"
          ? payload.details.text.slice(0, MAX_SELECTION_TEXT)
          : "";
      const location =
        typeof payload.details?.location === "string"
          ? payload.details.location.replace(/\s+/gu, " ").trim().slice(0, MAX_LOCATION_CHARS)
          : "";
      if (text.trim()) locateInDocument(text, location);
    }
  };

  // Bind host <-> preview selection, detach, and locate commands to a dedicated MessagePort so
  // a navigated document can neither emit selections nor receive locate text.
  if (typeof MessageChannel === "function") {
    const channel = new MessageChannel();
    hostPort = channel.port1;
    hostPort.onmessage = (event) => handleHostCommand(event.data);
    window.addEventListener(
      "pagehide",
      () => {
        postOnPort("detached", {});
        hostPort?.close();
        hostPort = null;
      },
      { once: true },
    );
    window.parent.postMessage(
      { channel: "dokod:file-preview", version: 1, preview_id, kind: "control-port", details: {} },
      "*",
      [channel.port2],
    );
  }
}

/** The head script that lets a standalone HTML preview reach its host. */
export function standaloneHtmlBridgeScript(previewId: string): HtmlPreviewHeadScript {
  return {
    attributes: [{ name: "data-dokod-standalone-html-bridge", value: "" }],
    body: `(${dokodStandaloneHtmlBridge.toString()})(${JSON.stringify(previewId)});`,
  };
}
