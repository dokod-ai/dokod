import * as cssTree from "css-tree";
import { limits, type ErrorCode, type Rect, type Resource, type Viewport } from "../contract.ts";

export class BridgeError extends Error {
  constructor(readonly code: ErrorCode, readonly reason?: string, readonly details?: BridgeErrorDetails) { super(code); }
}
/** Diagnostic fields describe capture capabilities, never page content or resource addresses. */
export interface BridgeErrorDetails {
  tag?: string;
  property?: string;
  pseudo?: string;
  resourceKind?: Resource["kind"];
  sameOrigin?: boolean;
  protocol?: string;
  cssFunction?: string;
  errorName?: string;
  effectiveDirective?: string;
}
export const emptyImageDataURL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";
export function isCaptureInterrupted(error: unknown, deadlineAt: number, signal: AbortSignal): boolean {
  return signal.aborted || Date.now() >= deadlineAt || error instanceof BridgeError && error.code === "INVALID_REQUEST";
}
export function logResourceFailure(stage: "source" | "renderer", resourceKind: "font" | "image" | "stylesheet" | "canvas", error: unknown, details: { tag?: string; property?: string; pseudo?: string; reason?: string; resourceId?: string; effectiveDirective?: string } = {}): void {
  const { reason, ...context } = details;
  console.warn("[website-annotations] " + JSON.stringify({ event: "resource_failed", stage, resourceKind, code: error instanceof BridgeError ? error.code : "RESOURCE_FAILED", reason: error instanceof BridgeError && error.reason || reason || "resource_unavailable", details: { ...(error instanceof BridgeError ? error.details : {}), ...context } }));
}
export function checkDeadline(deadlineAt: number, signal?: AbortSignal): void {
  if (signal?.aborted) throw new BridgeError("CANCELLED");
  if (!Number.isFinite(deadlineAt)) throw new BridgeError("INVALID_REQUEST");
  if (Date.now() >= deadlineAt) throw new BridgeError("TIMEOUT");
}
export function abortable<T>(promise: Promise<T>, signal: AbortSignal, deadlineAt: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new BridgeError(Date.now() >= deadlineAt ? "TIMEOUT" : "CANCELLED"));
    if (signal.aborted) { abort(); return; }
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
export function validRect(rect: Rect): boolean {
  return !!rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) && rect.x >= 0 && rect.y >= 0 && rect.width >= 3 && rect.height >= 3;
}
export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}
export function sameViewport(a: Viewport, b: Viewport): boolean {
  return a.width === b.width && a.height === b.height && a.devicePixelRatio === b.devicePixelRatio;
}
export function validatePixels(viewport: Viewport): void {
  if (![viewport.width, viewport.height, viewport.devicePixelRatio].every(Number.isFinite) || viewport.width <= 0 || viewport.height <= 0 || viewport.width * viewport.height > limits.pixels) throw new BridgeError("CAPTURE_TOO_LARGE");
}

/** Every HTTP resource stays inside this website's existing read authority. */
export class ResourceRegistry {
  readonly resources: Resource[] = [];
  private readonly entries = new Map<string, string>();
  constructor(private readonly origin: string) {}
  register(value: string, base: string, kind: Resource["kind"]): string {
    if (value.startsWith("#")) return value;
    const url = new URL(value, base);
    if (url.protocol === "data:") return url.href;
    const blob = url.protocol === "blob:";
    const details = { resourceKind: kind, sameOrigin: url.origin === this.origin, protocol: url.protocol };
    if (url.origin !== this.origin) throw new BridgeError("CAPTURE_UNSUPPORTED", "resource_cross_origin", details);
    if (!blob && url.protocol !== "https:") throw new BridgeError("CAPTURE_UNSUPPORTED", "resource_protocol_unsupported", details);
    if (url.username || url.password) throw new BridgeError("CAPTURE_UNSUPPORTED", "resource_credentials_disallowed", details);
    if (!blob && url.pathname.startsWith("/__cloud_annotations/")) throw new BridgeError("CAPTURE_UNSUPPORTED", "resource_reserved_path", details);
    const path = blob ? url.href : url.pathname + url.search;
    const key = kind + ":" + path;
    let id = this.entries.get(key);
    if (!id) {
      if (this.resources.length >= limits.nodes) throw new BridgeError("CAPTURE_TOO_LARGE");
      id = "r" + (this.resources.length + 1);
      this.entries.set(key, id);
      this.resources.push({ id, kind, url: blob ? url.href : url.origin + path });
    }
    return "cloud-resource:" + id + url.hash;
  }
  css(value: string, base: string, kind: Resource["kind"] = "image"): string {
    let ast: cssTree.CssNode;
    try { ast = cssTree.parse(value, { context: "value" }); } catch { throw new BridgeError("CAPTURE_UNSUPPORTED", "css_parse_failed"); }
    cssTree.walk(ast, (node) => {
      if (node.type === "Raw") throw new BridgeError("CAPTURE_UNSUPPORTED", "css_unparsed");
      if (node.type === "Url") node.value = this.register(node.value, base, kind);
      if (node.type === "Function" && /^(?:image-set|-webkit-image-set|paint|cross-fade)$/iu.test(node.name)) throw new BridgeError("CAPTURE_UNSUPPORTED", "css_function_unsupported", { cssFunction: node.name.toLowerCase() });
    });
    return cssTree.generate(ast);
  }
}
export function substituteCSS(value: string, resources: ReadonlyMap<string, string>, stylesheet = false, onURL?: (url: string) => void): string {
  const ast = cssTree.parse(value, { context: stylesheet ? "stylesheet" : "value" });
  cssTree.walk(ast, (node) => {
    if (node.type !== "Url") return;
    node.value = substituteURL(node.value, resources);
    onURL?.(node.value);
  });
  return cssTree.generate(ast);
}
export function substituteURL(value: string, resources: ReadonlyMap<string, string>): string {
  if (value.startsWith("#") || value.startsWith("data:")) return value;
  if (!value.startsWith("cloud-resource:")) throw new BridgeError("CAPTURE_UNSUPPORTED", "resource_reference_unsupported");
  const [id, fragment] = value.slice("cloud-resource:".length).split("#", 2);
  const data = resources.get(id);
  if (!data) throw new BridgeError("RESOURCE_FAILED");
  return data + (fragment ? "#" + fragment : "");
}
