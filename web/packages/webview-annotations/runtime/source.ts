import { limits, type FrozenDocument, type FrozenElement, type FrozenNode, type Rect, type Selection, type SnapshotResult, type SourceEvent, type ValidationResult, type ValidationTarget, type Viewport } from "../contract.ts";
import { BridgeError, checkDeadline, emptyImageDataURL, intersects, isCaptureInterrupted, logResourceFailure, ResourceRegistry, sameViewport, validRect, validatePixels } from "./core.ts";
import { exportFontFaces } from "./fonts.ts";
import { collectDOMContext } from "./dom-context.ts";

const excluded = new Set(["script", "style", "link", "meta", "base", "noscript", "template"]);
const unsupported = new Set(["iframe", "object", "embed", "video", "audio", "foreignobject"]);
const safeAttributes = new Set(["id", "class", "dir", "lang", "title", "role", "type", "checked", "disabled", "selected", "multiple", "start", "reversed", "colspan", "rowspan", "span", "width", "height", "viewbox", "d", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "points", "cx", "cy", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "r", "transform", "xmlns", "offset", "stop-color", "stop-opacity", "clip-path", "fill-rule", "clip-rule", "preserveaspectratio"]);
const viewport = (): Viewport => ({ width: window.innerWidth, height: window.innerHeight, scrollX: window.scrollX, scrollY: window.scrollY, devicePixelRatio: window.devicePixelRatio });
function randomId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function rectOf(element: Element): Rect {
  const rect = element.getBoundingClientRect();
  return { x: rect.x + window.scrollX, y: rect.y + window.scrollY, width: rect.width, height: rect.height };
}
function roundedRect(rect: Rect): number[] { return [rect.x, rect.y, rect.width, rect.height].map((value) => Math.round(value * 2) / 2); }
function validSelectionRect(selection: Selection): boolean {
  const rect = selection.rect;
  return selection.type === "rectangle" ? validRect(rect) : !!rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) && rect.width > 0 && rect.height > 0;
}
function attributesOf(element: Element): Record<string, string> {
  const result: Record<string, string> = {};
  for (const attribute of element.attributes) {
    const name = attribute.name.toLowerCase();
    if (safeAttributes.has(name) || name.startsWith("aria-")) result[attribute.name] = attribute.value;
  }
  return result;
}
function styleOf(element: Element, registry?: ResourceRegistry, pseudo?: string): Record<string, string> {
  const computed = getComputedStyle(element, pseudo);
  const result: Record<string, string> = {};
  for (let index = 0; index < computed.length; index++) {
    const property = computed.item(index);
    if (property === "animation" || property.startsWith("animation-") || property === "transition" || property.startsWith("transition-")) continue;
    let value = computed.getPropertyValue(property);
    if (registry && /url\s*\(|(?:image-set|paint|cross-fade)\s*\(/iu.test(value)) {
      try { value = registry.css(value, element.baseURI); }
      catch (error) {
        logResourceFailure("source", "image", error, { tag: element.localName, property, ...(pseudo ? { pseudo } : {}) });
        value = "none";
      }
    }
    result[property] = value;
  }
  result["animation"] = "none";
  result["transition"] = "none";
  return result;
}
function pseudoOf(element: Element, pseudo: string, registry: ResourceRegistry): Record<string, string> | null {
  const content = getComputedStyle(element, pseudo).content;
  return !content || content === "none" || content === "normal" ? null : styleOf(element, registry, pseudo);
}
function pixelsOf(source: HTMLCanvasElement | HTMLImageElement): string {
  const canvas = document.createElement("canvas");
  canvas.width = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  canvas.height = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  if (!canvas.width || !canvas.height || canvas.width * canvas.height > limits.pixels) throw new BridgeError("CAPTURE_TOO_LARGE");
  const context = canvas.getContext("2d");
  if (!context) throw new BridgeError("CAPTURE_FAILED");
  try {
    context.drawImage(source, 0, 0);
    const data = canvas.toDataURL("image/png");
    if (Math.ceil((data.length - data.indexOf(",") - 1) * 0.75) > limits.resourceBytes) throw new BridgeError("CAPTURE_TOO_LARGE");
    return data;
  }
  catch (error) { throw error instanceof BridgeError ? error : new BridgeError("CAPTURE_UNSUPPORTED", "bitmap_readback_failed", { tag: source.localName }); }
  finally { canvas.width = canvas.height = 0; }
}

export class SourceRuntime {
  private documentId = randomId();
  private currentURL = location.href;
  private readonly identities = new WeakMap<Node, string>();
  private readonly elements = new Map<string, WeakRef<Element>>();
  private readonly baselines = new Map<string, { signature: string; selection: Selection; viewport: Viewport }>();
  private readonly invalidations = new Set<(message: SourceEvent) => void>();
  private viewportFrame: number | null = null;
  private readonly navigate: () => void;
  private readonly configuredPagePath: string | null;
  constructor(configuredPagePath?: string) {
    this.configuredPagePath =
      typeof configuredPagePath === "string" && configuredPagePath.startsWith("/")
        ? configuredPagePath
        : null;
    this.navigate = () => {
      this.cancelViewportFrame();
      this.baselines.clear();
      this.elements.clear();
      for (const notify of this.invalidations) notify({ kind: "invalidated", documentId: this.documentId });
      this.documentId = randomId();
      this.currentURL = location.href;
    };
    window.addEventListener("pagehide", this.navigate);
    window.addEventListener("popstate", this.navigate);
    window.addEventListener("hashchange", this.navigate);
    const viewportChanged = () => {
      if (!this.invalidations.size || this.viewportFrame !== null) return;
      this.viewportFrame = window.requestAnimationFrame(() => {
        this.viewportFrame = null;
        if (location.href !== this.currentURL) { this.navigate(); return; }
        const message: SourceEvent = { kind: "viewport", documentId: this.documentId, viewport: viewport() };
        for (const notify of this.invalidations) notify(message);
      });
    };
    window.addEventListener("scroll", viewportChanged, { passive: true });
    window.addEventListener("resize", viewportChanged, { passive: true });
    // Observe URL changes without replacing a user site's history methods.
    let lastURL = location.href;
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    if (navigation) navigation.addEventListener("currententrychange", () => {
      if (location.href !== lastURL) { lastURL = location.href; this.navigate(); }
    });
  }
  private pagePath(): string {
    if (this.configuredPagePath) return this.configuredPagePath;
    return location.pathname.startsWith("/")
      ? location.pathname + location.search + location.hash
      : "/";
  }
  ready(): Record<string, unknown> { return { documentId: this.documentId, pagePath: this.pagePath(), viewport: viewport() }; }
  private cancelViewportFrame(): void {
    if (this.viewportFrame !== null) { window.cancelAnimationFrame(this.viewportFrame); this.viewportFrame = null; }
  }
  subscribe(notify: (message: SourceEvent) => void): () => void {
    this.invalidations.add(notify);
    return () => { this.invalidations.delete(notify); if (!this.invalidations.size) { this.cancelViewportFrame(); this.baselines.clear(); this.elements.clear(); } };
  }
  private identity(node: Node): string {
    let id = this.identities.get(node);
    if (!id) { id = randomId(); this.identities.set(node, id); }
    return id;
  }
  private element(selection: Selection): Element | undefined {
    if (selection.type !== "element") return;
    const element = this.elements.get(selection.elementId)?.deref();
    if (!element?.isConnected) throw new BridgeError("SELECTION_STALE");
    return element;
  }
  pick(point: { x: number; y: number }): Selection {
    if (!point || ![point.x, point.y].every(Number.isFinite) || point.x < 0 || point.y < 0 || point.x >= innerWidth || point.y >= innerHeight) throw new BridgeError("INVALID_REQUEST");
    const element = document.elementFromPoint(point.x, point.y);
    if (!element) throw new BridgeError("CAPTURE_UNSUPPORTED", "pick_target_missing");
    if (excluded.has(element.localName)) throw new BridgeError("CAPTURE_UNSUPPORTED", "pick_target_excluded", { tag: element.localName });
    const elementId = this.identity(element);
    this.elements.set(elementId, new WeakRef(element));
    return { type: "element", elementId, rect: rectOf(element) };
  }
  private signature(selection: Selection, deadlineAt: number): string {
    const area = selection.rect;
    const selected = this.element(selection);
    if (!validSelectionRect(selection)) throw new BridgeError("INVALID_REQUEST");
    if (selected && JSON.stringify(roundedRect(rectOf(selected))) !== JSON.stringify(roundedRect(area))) throw new BridgeError("SELECTION_STALE");
    if (selected) return JSON.stringify({ elementId: this.identity(selected), rect: roundedRect(rectOf(selected)), context: collectDOMContext(selected, deadlineAt) });
    const records = new Map<Node, unknown>();
    let count = 0;
    let textBytes = 0;
    const encoder = new TextEncoder();
    const addElement = (element: Element, direct: boolean) => {
      if (records.has(element)) return;
      const computed = styleOf(element);
      const style = direct ? computed : Object.fromEntries(Object.entries(computed).filter(([key]) => /^(?:transform|perspective|filter|zoom|overflow|display|visibility|opacity|position|writing-mode|direction|background|border|box-shadow|clip|mask|mix-blend|isolation)/u.test(key)));
      if (direct && (unsupported.has(element.localName) || element.shadowRoot || element.localName.includes("-"))) throw new BridgeError("VALIDATION_UNSUPPORTED");
      const sizedPaint = computed["background-image"] && computed["background-image"] !== "none";
      records.set(element, { id: this.identity(element), tag: element.localName, rect: direct || sizedPaint ? roundedRect(rectOf(element)) : undefined, style, attributes: direct ? attributesOf(element) : undefined, value: direct && "value" in element ? String(element.value) : undefined, image: direct && element instanceof HTMLImageElement ? element.currentSrc : undefined, scroll: element === document.documentElement || element === document.body ? undefined : [element.scrollLeft, element.scrollTop] });
      if (records.size > limits.regionRecords) throw new BridgeError("VALIDATION_UNSUPPORTED");
    };
    const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let node: Node | null = document.documentElement;
    while (node) {
      checkDeadline(deadlineAt);
      if (++count > limits.nodes) throw new BridgeError("VALIDATION_UNSUPPORTED");
      if (node instanceof Element && !excluded.has(node.localName) && intersects(rectOf(node), area)) {
        const bounds = rectOf(node);
        const containsArea = bounds.x <= area.x && bounds.y <= area.y && bounds.x + bounds.width >= area.x + area.width && bounds.y + bounds.height >= area.y + area.height;
        const ancestor = node === document.documentElement || node === document.body || containsArea && node.children.length > 0;
        addElement(node, !ancestor);
        for (let ancestor = node.parentElement; ancestor; ancestor = ancestor.parentElement) addElement(ancestor, false);
      } else if (node instanceof Text && node.textContent && node.parentElement && !excluded.has(node.parentElement.localName)) {
        const range = document.createRange();
        range.selectNodeContents(node);
        if ([...range.getClientRects()].some((rect) => intersects({ x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height }, area))) {
          textBytes += encoder.encode(node.textContent).byteLength;
          if (textBytes > limits.regionTextBytes) throw new BridgeError("VALIDATION_UNSUPPORTED");
          records.set(node, { id: this.identity(node), text: node.textContent });
          if (records.size > limits.regionRecords) throw new BridgeError("VALIDATION_UNSUPPORTED");
        }
      }
      node = walker.nextNode();
    }
    return JSON.stringify([...records.values()]);
  }
  private async freeze(deadlineAt: number, signal: AbortSignal): Promise<FrozenDocument> {
    const view = viewport();
    const registry = new ResourceRegistry(location.origin);
    const fonts = new Set<string>();
    let count = 0;
    let textBytes = 0;
    let snapshotBytes = 0;
    let structureBytes = 0;
    const encoder = new TextEncoder();
    const retainedImages: { node: FrozenElement; attributes: Record<string, string>; style: Record<string, string>; before: Record<string, string> | null; after: Record<string, string> | null; bytes: number }[] = [];
    const withoutImageData = (style: Record<string, string> | null): Record<string, string> | null => style && Object.fromEntries(Object.entries(style).map(([property, value]) => [property, /url\s*\(\s*["']?data:/iu.test(value) ? "none" : value]));
    const account = (node: FrozenNode) => {
      const bytes = encoder.encode(JSON.stringify(node.type === "element" ? { ...node, children: [] } : node)).byteLength;
      let contentBytes = bytes;
      if (node.type === "element") {
        const attributes = Object.fromEntries(Object.entries(node.attributes).map(([name, value]) => [name, ["src", "href", "xlink:href"].includes(name.toLowerCase()) && value.startsWith("data:") ? emptyImageDataURL : value]));
        const style = withoutImageData(node.style)!;
        const before = withoutImageData(node.before);
        const after = withoutImageData(node.after);
        contentBytes = Math.min(bytes, encoder.encode(JSON.stringify({ ...node, attributes, style, before, after, children: [] })).byteLength);
        if (bytes > contentBytes) retainedImages.push({ node, attributes, style, before, after, bytes: bytes - contentBytes });
      }
      structureBytes += contentBytes;
      if (structureBytes > limits.totalResourceBytes) throw new BridgeError("CAPTURE_TOO_LARGE");
      snapshotBytes += bytes;
      while (snapshotBytes > limits.totalResourceBytes) {
        const image = retainedImages.pop()!;
        Object.assign(image.node, { attributes: image.attributes, style: image.style, before: image.before, after: image.after });
        snapshotBytes -= image.bytes;
        logResourceFailure("source", "image", new BridgeError("CAPTURE_TOO_LARGE", "snapshot_image_budget_exceeded"), { tag: image.node.tag });
      }
      return node;
    };
    const visit = (node: Node): FrozenNode | null => {
      checkDeadline(deadlineAt, signal);
      if (++count > limits.nodes) throw new BridgeError("CAPTURE_TOO_LARGE");
      if (node instanceof Text) {
        textBytes += encoder.encode(node.textContent ?? "").byteLength;
        if (textBytes > limits.totalResourceBytes) throw new BridgeError("CAPTURE_TOO_LARGE");
        return account({ type: "text", text: node.textContent ?? "" });
      }
      if (!(node instanceof Element) || excluded.has(node.localName) || node.hasAttribute("data-cloud-website-annotation")) return null;
      const bounds = rectOf(node);
      const visible = bounds.width > 0 && bounds.height > 0 && intersects(bounds, { x: scrollX, y: scrollY, width: innerWidth, height: innerHeight });
      if (visible) {
        if (unsupported.has(node.localName.toLowerCase())) throw new BridgeError("CAPTURE_UNSUPPORTED", "element_unsupported", { tag: node.localName });
        if (node.shadowRoot) throw new BridgeError("CAPTURE_UNSUPPORTED", "shadow_dom_unsupported", { tag: node.localName });
        if (node.localName.includes("-")) throw new BridgeError("CAPTURE_UNSUPPORTED", "custom_element_unsupported", { tag: node.localName });
      }
      if (unsupported.has(node.localName.toLowerCase())) return null;
      const style = styleOf(node, visible ? registry : undefined);
      if (!visible) for (const property of Object.keys(style)) if (/url\s*\(/iu.test(style[property])) style[property] = "none";
      if (visible) fonts.add(style["font-family"] ?? "");
      const result: FrozenElement = { type: "element", tag: node.localName, svg: node.namespaceURI === "http://www.w3.org/2000/svg", attributes: attributesOf(node), style, before: visible ? pseudoOf(node, "::before", registry) : null, after: visible ? pseudoOf(node, "::after", registry) : null, scrollLeft: node.scrollLeft, scrollTop: node.scrollTop, children: [] };
      for (const pseudo of [result.before, result.after]) if (pseudo?.["font-family"]) fonts.add(pseudo["font-family"]);
      if (!visible && (unsupported.has(node.localName.toLowerCase()) || node instanceof HTMLImageElement || node instanceof HTMLCanvasElement)) { result.tag = "div"; return account(result); }
      if (node instanceof HTMLImageElement) {
        result.attributes.src = emptyImageDataURL;
        if (!node.complete || !node.naturalWidth) logResourceFailure("source", "image", new BridgeError("RESOURCE_FAILED", "image_not_loaded"), { tag: node.localName });
        else {
          try { result.attributes.src = pixelsOf(node); }
          catch (error) {
            if (isCaptureInterrupted(error, deadlineAt, signal)) throw error;
            logResourceFailure("source", "image", error, { tag: node.localName });
            try { result.attributes.src = registry.register(node.currentSrc || node.src, node.baseURI, "image"); }
            catch (resourceError) {
              if (isCaptureInterrupted(resourceError, deadlineAt, signal)) throw resourceError;
              logResourceFailure("source", "image", resourceError, { tag: node.localName });
            }
          }
        }
      } else if (node instanceof HTMLCanvasElement) {
        result.tag = "img";
        try { result.attributes.src = pixelsOf(node); }
        catch (error) {
          if (isCaptureInterrupted(error, deadlineAt, signal)) throw error;
          logResourceFailure("source", "canvas", error, { tag: node.localName });
          result.attributes.src = emptyImageDataURL;
        }
        return account(result);
      } else if (node instanceof HTMLTextAreaElement) {
        result.children = [{ type: "text", text: node.value }];
        return account(result);
      } else if (node instanceof HTMLInputElement) {
        if (node.type === "password") throw new BridgeError("CAPTURE_UNSUPPORTED", "password_input_unsupported", { tag: node.localName });
        result.attributes.value = node.value;
        if (node.checked) result.attributes.checked = ""; else delete result.attributes.checked;
      } else if (node instanceof HTMLOptionElement) {
        if (node.selected) result.attributes.selected = ""; else delete result.attributes.selected;
      }
      if (result.svg) {
        if (node.localName === "text" || node.localName === "foreignObject") throw new BridgeError("CAPTURE_UNSUPPORTED", "svg_content_unsupported", { tag: node.localName });
        for (const name of ["href", "xlink:href"]) {
          const value = node.getAttribute(name);
          if (value) {
            try {
              if (node.localName === "use" && !value.startsWith("#")) throw new BridgeError("CAPTURE_UNSUPPORTED", "svg_external_reference", { tag: node.localName });
              result.attributes[name] = registry.register(value, node.baseURI, "image");
            } catch (error) {
              if (isCaptureInterrupted(error, deadlineAt, signal)) throw error;
              logResourceFailure("source", "image", error, { tag: node.localName });
              if (node.localName === "use") delete result.attributes[name]; else result.attributes[name] = emptyImageDataURL;
            }
          }
        }
      }
      account(result);
      for (const child of node.childNodes) { const frozen = visit(child); if (frozen) result.children.push(frozen); }
      return result;
    };
    const root = visit(document.documentElement) as FrozenElement;
    const fontFaces: string[] = [];
    for (const face of await exportFontFaces(fonts, deadlineAt, signal)) {
      const size = encoder.encode(face).byteLength + 1;
      if (snapshotBytes + size > limits.totalResourceBytes) {
        logResourceFailure("source", "font", new BridgeError("CAPTURE_TOO_LARGE", "snapshot_font_budget_exceeded"));
        continue;
      }
      snapshotBytes += size;
      fontFaces.push(face);
    }
    return { root, resources: registry.resources, fontFaces, viewport: view };
  }
  async snapshot(selection: Selection, deadlineAt: number, signal: AbortSignal): Promise<SnapshotResult> {
    checkDeadline(deadlineAt, signal);
    if (deadlineAt > Date.now() + limits.captureMs + 1000 || !selection || !["element", "rectangle"].includes(selection.type)) throw new BridgeError("INVALID_REQUEST");
    const documentId = this.documentId;
    const currentURL = location.href;
    const controller = new AbortController();
    const combined = AbortSignal.any([signal, controller.signal]);
    const timer = setTimeout(() => controller.abort(), Math.max(1, deadlineAt - Date.now()));
    try {
      if (this.documentId !== documentId || location.href !== currentURL) throw new BridgeError("DOCUMENT_CHANGED");
      const view = viewport();
      if (selection.type === "rectangle") validatePixels(view);
      const area = selection.rect;
      if (!validSelectionRect(selection) || (selection.type === "element"
        ? !intersects(area, { x: view.scrollX, y: view.scrollY, width: view.width, height: view.height })
        : area.x < view.scrollX || area.y < view.scrollY || area.x + area.width > view.scrollX + view.width || area.y + area.height > view.scrollY + view.height)) throw new BridgeError("SELECTION_STALE");
      // One additional token belongs to the in-progress replacement of an existing comment.
      if (this.baselines.size >= limits.annotations + 1) throw new BridgeError("CAPTURE_TOO_LARGE");
      const signature = this.signature(selection, deadlineAt);
      const payload = selection.type === "element"
        ? { domContext: collectDOMContext(this.element(selection)!, deadlineAt) }
        : { snapshot: await this.freeze(deadlineAt, combined) };
      checkDeadline(deadlineAt, combined);
      if (this.documentId !== documentId || location.href !== currentURL) throw new BridgeError("DOCUMENT_CHANGED");
      if (!sameViewport(view, viewport()) || signature !== this.signature(selection, deadlineAt)) throw new BridgeError("SELECTION_STALE");
      if (this.baselines.size >= limits.annotations + 1) throw new BridgeError("CAPTURE_TOO_LARGE");
      const layoutToken = randomId();
      this.baselines.set(layoutToken, { signature, selection, viewport: view });
      return { documentId: this.documentId, pagePath: this.pagePath(), layoutToken, selection, viewport: view, ...payload };
    } catch (error) {
      if (signal.aborted) throw new BridgeError("CANCELLED");
      if (controller.signal.aborted || Date.now() >= deadlineAt) throw new BridgeError("TIMEOUT");
      throw error;
    } finally { clearTimeout(timer); controller.abort(); }
  }
  handle(message: Record<string, unknown>, signal: AbortSignal): unknown {
    if (location.href !== this.currentURL) { this.navigate(); throw new BridgeError("DOCUMENT_CHANGED"); }
    switch (message.kind) {
      case "measure": return this.ready();
      case "pick": return this.pick(message.point as { x: number; y: number });
      case "snapshot": return this.snapshot(message.selection as Selection, Number(message.deadlineAt), signal);
      case "validate": {
        if (typeof message.documentId !== "string" || !message.documentId || !Array.isArray(message.targets) || message.targets.length > limits.annotations) throw new BridgeError("INVALID_REQUEST");
        const identities = new Set<string>();
        for (const target of message.targets as ValidationTarget[]) {
          if (!target || typeof target !== "object" || typeof target.layoutToken !== "string" || !target.layoutToken || identities.has(target.layoutToken) || !target.selection || !["element", "rectangle"].includes(target.selection.type) || !validSelectionRect(target.selection) || (target.selection.type === "element" && (typeof target.selection.elementId !== "string" || !target.selection.elementId)) || !target.viewport || ![target.viewport.width, target.viewport.height, target.viewport.devicePixelRatio, target.viewport.scrollX, target.viewport.scrollY].every(Number.isFinite) || target.viewport.width <= 0 || target.viewport.height <= 0 || target.viewport.devicePixelRatio <= 0) throw new BridgeError("INVALID_REQUEST");
          identities.add(target.layoutToken);
        }
        if (message.documentId !== this.documentId) throw new BridgeError("DOCUMENT_CHANGED");
        const deadlineAt = Date.now() + limits.validationMs;
        const invalid: ValidationResult["invalid"] = [];
        for (const target of message.targets as ValidationTarget[]) {
          try {
            const baseline = this.baselines.get(target.layoutToken);
            if (!baseline || !sameViewport(target.viewport, viewport()) || !sameViewport(baseline.viewport, target.viewport) || JSON.stringify(baseline.selection) !== JSON.stringify(target.selection) || baseline.signature !== this.signature(target.selection, deadlineAt)) throw new BridgeError("SELECTION_STALE");
          } catch (error) {
            if (!(error instanceof BridgeError) || (error.code !== "SELECTION_STALE" && error.code !== "VALIDATION_UNSUPPORTED")) throw error;
            invalid.push({ layoutToken: target.layoutToken, code: error.code });
          }
        }
        return { valid: !invalid.length, invalid } satisfies ValidationResult;
      }
      case "release": {
        if (!Array.isArray(message.layoutTokens) || message.layoutTokens.length > limits.annotations) throw new BridgeError("INVALID_REQUEST");
        for (const token of message.layoutTokens) this.baselines.delete(String(token));
        return { released: true };
      }
      default: throw new BridgeError("INVALID_REQUEST");
    }
  }
}
