import { WebsiteAnnotationError, type WebsiteCommentSelection, type WebsiteCommentViewport } from "../../domain/annotations";
import type { WebsiteAnnotationConnection, WebsiteAnnotationsPort } from "../../ports/annotationsPort";
import { channel as CHANNEL, version as VERSION, limits, type DOMContext, type DOMNodeContext, type SnapshotResult } from "@dokod/webview-annotations/contract";
import { t } from "../../../../i18n";

const MAX_PIXELS = limits.pixels;
const errorCodeKeys: Readonly<Record<string, string>> = {
  INVALID_REQUEST: "workspaces.preview.annotations.errors.codes.INVALID_REQUEST",
  DOCUMENT_CHANGED: "workspaces.preview.annotations.errors.codes.DOCUMENT_CHANGED",
  SELECTION_STALE: "workspaces.preview.annotations.errors.codes.SELECTION_STALE",
  VALIDATION_UNSUPPORTED: "workspaces.preview.annotations.errors.codes.VALIDATION_UNSUPPORTED",
  CAPTURE_UNSUPPORTED: "workspaces.preview.annotations.errors.codes.CAPTURE_UNSUPPORTED",
  CAPTURE_TOO_LARGE: "workspaces.preview.annotations.errors.codes.CAPTURE_TOO_LARGE",
  CAPTURE_FAILED: "workspaces.preview.annotations.errors.codes.CAPTURE_FAILED",
  RESOURCE_FAILED: "workspaces.preview.annotations.errors.codes.RESOURCE_FAILED",
  TIMEOUT: "workspaces.preview.annotations.errors.codes.TIMEOUT",
  CANCELLED: "workspaces.preview.annotations.errors.codes.CANCELLED",
  INVALID_RESPONSE: "workspaces.preview.annotations.errors.codes.INVALID_RESPONSE",
};

function errorText(code: string): string {
  return t(errorCodeKeys[code] ?? errorCodeKeys.CAPTURE_FAILED!);
}

type SnapshotReply = SnapshotResult;

export function createWebsiteAnnotationsPort(): WebsiteAnnotationsPort {
  return {
    async connect(input) {
      const target = input.frame.contentWindow;
      if (!target) throw new Error(t("workspaces.preview.annotations.errors.previewNotReady"));
      const targetOrigin = input.opaqueOrigin ? "*" : new URL(input.frame.src).origin;
      const rendererEndpoint = input.rendererUrl
        ? new URL(input.rendererUrl, window.location.origin)
        : new URL("/__cloud_annotations/capture.html", new URL(input.frame.src).origin);
      const rejectSnapshotResources = Boolean(input.opaqueOrigin) || rendererEndpoint.origin === window.location.origin;
      const observed: { viewport: WebsiteCommentViewport | null } = { viewport: null };
      const source = await openRPC(target, targetOrigin, "source", input.signal, input.onInvalidate, viewport => { observed.viewport = viewport; input.onViewport?.(viewport); });
      const ready = source.ready;
      if (typeof ready.documentId !== "string" || !isViewport(ready.viewport)) { source.dispose(); throw new WebsiteAnnotationError("INVALID_RESPONSE", t("workspaces.preview.annotations.errors.unavailableReload")); }
      let viewport = ready.viewport;
      const documentId = ready.documentId;
      const connection: WebsiteAnnotationConnection = {
        documentId,
        get viewport() { return observed.viewport ?? viewport; },
        async measure(signal) {
          const result = await source.request<{ documentId: string; viewport: WebsiteCommentViewport }>("measure", {}, signal, 5000);
          if (result.documentId !== documentId || !isViewport(result.viewport)) throw failure("DOCUMENT_CHANGED");
          viewport = result.viewport;
          observed.viewport = viewport;
          return viewport;
        },
        async pick(point, signal) {
          const selection = await source.request<WebsiteCommentSelection>("pick", { point }, signal, 5000);
          if (!isSelection(selection) || selection.type !== "element") throw failure("INVALID_REQUEST");
          return selection;
        },
        async capture(selection, signal) {
          const deadlineAt = Date.now() + limits.captureMs;
          const captured = await source.request<SnapshotReply>("snapshot", { selection: wireSelection(selection), deadlineAt }, signal, limits.captureMs)
            .catch((error: unknown) => { throw captureFailure(error, selection); });
          try {
            if (!captured || typeof captured !== "object") throw failure("INVALID_RESPONSE");
            if (captured.documentId !== documentId || typeof captured.layoutToken !== "string" || !captured.layoutToken || typeof captured.pagePath !== "string" || !isSelection(captured.selection) || !isViewport(captured.viewport)) throw failure("DOCUMENT_CHANGED");
            if (captured.selection.type !== selection.type || selection.type === "element" && (captured.selection.type !== "element" || captured.selection.elementId !== selection.elementId)) throw failure("INVALID_RESPONSE");
            viewport = captured.viewport;
            observed.viewport = viewport;
            if (selection.type === "element") {
              if (!isDOMContext(captured.domContext) || captured.snapshot !== undefined) throw failure("INVALID_RESPONSE");
              return { type: "dom", context: captured.domContext, documentId, pagePath: captured.pagePath, layoutToken: captured.layoutToken, viewport, selection: captured.selection };
            }
            if (!captured.snapshot || captured.domContext !== undefined) throw failure("INVALID_RESPONSE");
            if (rejectSnapshotResources && (!Array.isArray(captured.snapshot.resources) || captured.snapshot.resources.length > 0)) {
              throw failure("INVALID_RESPONSE");
            }
            const rendered = await renderSnapshot(rendererEndpoint, captured, deadlineAt, signal);
            return {
              type: "image", ...rendered, documentId, pagePath: captured.pagePath, layoutToken: captured.layoutToken, viewport, selection: captured.selection,
            };
          } catch (error) {
            if (typeof captured?.layoutToken === "string") connection.release([captured.layoutToken]);
            throw captureFailure(error, selection);
          }
        },
        async validate(sources, signal) {
          const result = await source.request<{ valid: boolean; invalid: { layoutToken: string; code: string }[] }>("validate", { documentId, targets: sources.map(({ layoutToken, selection, viewport }) => ({ layoutToken, selection: wireSelection(selection), viewport: { ...viewport } })) }, signal, 5000);
          const requested = new Set(sources.map(item => item.layoutToken));
          if (!result || typeof result.valid !== "boolean" || !Array.isArray(result.invalid) || result.valid !== (result.invalid.length === 0) || result.invalid.length > sources.length || result.invalid.some(item => !item || typeof item.layoutToken !== "string" || !requested.has(item.layoutToken) || !["SELECTION_STALE", "VALIDATION_UNSUPPORTED"].includes(item.code)) || new Set(result.invalid.map(item => item.layoutToken)).size !== result.invalid.length) throw new WebsiteAnnotationError("INVALID_RESPONSE", t("workspaces.preview.annotations.errors.invalidValidationResponse"));
          if (result.invalid.length) throw failure(result.invalid[0]!.code);
        },
        release(layoutTokens) {
          source.notify("release", { layoutTokens });
        },
        dispose: () => source.dispose(),
      };
      return connection;
    },
  };
}

async function renderSnapshot(rendererEndpoint: URL, captured: SnapshotReply, deadlineAt: number, signal: AbortSignal): Promise<{ blob: Blob; width: number; height: number }> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
  frame.referrerPolicy = "no-referrer";
  frame.style.cssText = `position:fixed;left:-100000px;top:0;width:${captured.viewport.width}px;height:${captured.viewport.height}px;border:0;pointer-events:none;`;
  let rpc: RPC | null = null;
  try {
    const loaded = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { console.warn("[website-annotations] " + JSON.stringify({ event: "capture_frame_load_timeout", limitMs: Math.max(1, Math.min(5000, deadlineAt - Date.now())) })); done(new Error(errorText("TIMEOUT"))); }, Math.max(1, Math.min(5000, deadlineAt - Date.now())));
      const abort = () => done(signal.reason);
      const load = () => done();
      const failed = () => done(failure("CAPTURE_FAILED"));
      const done = (error?: unknown) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        frame.removeEventListener("load", load);
        frame.removeEventListener("error", failed);
        if (error) reject(error); else resolve();
      };
      frame.addEventListener("load", load, { once: true });
      frame.addEventListener("error", failed, { once: true });
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
    });
    const renderer = new URL(rendererEndpoint.href);
    renderer.searchParams.set("parent", window.location.origin);
    frame.src = renderer.href;
    document.body.append(frame);
    await loaded;
    signal.throwIfAborted();
    if (!frame.contentWindow) throw failure("CAPTURE_FAILED");
    rpc = await openRPC(frame.contentWindow, renderer.origin, "renderer", signal);
    const result = await rpc.request<{ bytes: ArrayBuffer; width: number; height: number; mimeType: string }>("render", { snapshot: captured.snapshot, deadlineAt }, signal, Math.max(1, deadlineAt - Date.now()));
    if (!(result.bytes instanceof ArrayBuffer) || result.bytes.byteLength === 0 || result.bytes.byteLength > limits.resourceBytes || result.mimeType !== "image/png" || !Number.isInteger(result.width) || !Number.isInteger(result.height) || result.width <= 0 || result.height <= 0 || result.width * result.height > MAX_PIXELS) throw new Error(errorText("CAPTURE_TOO_LARGE"));
    return { blob: new Blob([result.bytes], { type: "image/png" }), width: result.width, height: result.height };
  } finally {
    rpc?.dispose();
    frame.remove();
  }
}

interface RPC {
  ready: Record<string, unknown>;
  request<T>(kind: string, payload: Record<string, unknown>, signal: AbortSignal, timeout: number): Promise<T>;
  notify(kind: string, payload: Record<string, unknown>): void;
  dispose(): void;
}

function openRPC(target: Window, origin: string, role: "source" | "renderer", signal: AbortSignal, onInvalidate?: (reason: string) => void, onViewport?: (viewport: WebsiteCommentViewport) => void): Promise<RPC> {
  signal.throwIfAborted();
  const channel = new MessageChannel();
  const pending = new Map<string, { finish(error: unknown, data?: unknown): void }>();
  let disposed = false;
  let closeReason: unknown;
  let readyReject: ((error: unknown) => void) | null = null;
  let readyDocumentId: string | undefined;
  const close = (reason: unknown) => {
    if (disposed) return;
    disposed = true;
    closeReason = reason;
    clearTimeout(handshakeTimer);
    signal.removeEventListener("abort", onAbort);
    readyReject?.(reason);
    readyReject = null;
    for (const request of pending.values()) request.finish(reason);
    pending.clear();
    channel.port1.postMessage({ kind: "disconnect" });
    channel.port1.close();
    channel.port2.close();
  };
  const dispose = () => close(new DOMException("The annotation connection was disposed.", "AbortError"));
  const onAbort = () => close(signal.reason);
  const handshakeTimer = setTimeout(() => {
    if (role === "renderer") {
      console.warn("[website-annotations] " + JSON.stringify({ event: "rpc_handshake_timeout", role, limitMs: 5000 }));
    }
    close(failure("TIMEOUT"));
  }, 5000);
  signal.addEventListener("abort", onAbort, { once: true });
  return new Promise<RPC>((resolve, reject) => {
    readyReject = reject;
    channel.port1.onmessage = (event: MessageEvent) => {
      const message = event.data;
      if (!message || typeof message !== "object" || disposed) return;
      if (message.kind === "ready" && message.role === role && readyReject) {
        clearTimeout(handshakeTimer);
        if (role === "source" && typeof message.documentId === "string") readyDocumentId = message.documentId;
        readyReject = null;
        resolve({
          ready: message,
          request<T>(kind: string, payload: Record<string, unknown>, requestSignal: AbortSignal, timeout: number): Promise<T> {
            if (disposed) return Promise.reject(closeReason);
            requestSignal.throwIfAborted();
            return new Promise<T>((resolveRequest, rejectRequest) => {
              const requestId = crypto.randomUUID();
              const requestStartedAt = performance.now();
              const abort = () => { channel.port1.postMessage({ kind: "cancel", requestId }); finish(requestSignal.reason); };
              const timer = setTimeout(() => {
                console.warn("[website-annotations] " + JSON.stringify({ event: "rpc_request_timeout", role, kind, limitMs: timeout, elapsedMs: Math.round(performance.now() - requestStartedAt) }));
                channel.port1.postMessage({ kind: "cancel", requestId });
                finish(failure("TIMEOUT"));
              }, timeout);
              const finish = (error: unknown, data?: unknown) => {
                clearTimeout(timer);
                requestSignal.removeEventListener("abort", abort);
                pending.delete(requestId);
                if (error) rejectRequest(error); else resolveRequest(data as T);
              };
              pending.set(requestId, { finish });
              requestSignal.addEventListener("abort", abort, { once: true });
              try { channel.port1.postMessage({ ...payload, kind, requestId }); }
              catch (error) { finish(error); }
            });
          },
          notify(kind, payload) { if (!disposed) channel.port1.postMessage({ ...payload, kind, requestId: crypto.randomUUID() }); },
          dispose,
        });
      } else if (message.kind === "invalidated") onInvalidate?.(errorText("DOCUMENT_CHANGED"));
      else if (message.kind === "viewport" && message.documentId === readyDocumentId && isViewport(message.viewport)) onViewport?.(message.viewport);
      else if (typeof message.requestId === "string") {
        const request = pending.get(message.requestId);
        if (message.kind === "result") request?.finish(null, message.data);
        else if (message.kind === "error") {
          const code = typeof message.code === "string" ? message.code : "CAPTURE_FAILED";
          if (code === "TIMEOUT") console.warn("[website-annotations] " + JSON.stringify({ event: "rpc_error_reply_timeout", role, code }));
          request?.finish(failure(code));
        }
        if (!request && role === "source" && message.kind === "result" && typeof message.data?.layoutToken === "string") {
          channel.port1.postMessage({ kind: "release", requestId: crypto.randomUUID(), layoutTokens: [message.data.layoutToken] });
        }
      }
    };
    channel.port1.start();
    try { target.postMessage({ kind: "connect", channel: CHANNEL, version: VERSION, role }, origin, [channel.port2]); }
    catch (error) { close(error); }
  });
}

function isViewport(value: unknown): value is WebsiteCommentViewport {
  if (!value || typeof value !== "object") return false;
  const v = value as WebsiteCommentViewport;
  return [v.width, v.height, v.scrollX, v.scrollY, v.devicePixelRatio].every(Number.isFinite) && v.width > 0 && v.height > 0 && v.devicePixelRatio > 0;
}

function failure(code: string): WebsiteAnnotationError { return new WebsiteAnnotationError(code, errorText(code)); }

/** Only a region needs a screenshot. When that fails, another region of the page fails too, but picking an element still works. */
function captureFailure(error: unknown, selection: WebsiteCommentSelection): unknown {
  return selection.type === "rectangle" && error instanceof WebsiteAnnotationError && error.code === "CAPTURE_FAILED"
    ? new WebsiteAnnotationError(error.code, t("workspaces.preview.annotations.errors.codes.SCREENSHOT_FAILED"))
    : error;
}

function wireSelection(selection: WebsiteCommentSelection) {
  return selection.type === "element" ? { type: selection.type, elementId: selection.elementId, rect: { ...selection.rect } } : { type: selection.type, rect: { ...selection.rect } };
}

function isSelection(value: unknown): value is WebsiteCommentSelection {
  if (!value || typeof value !== "object") return false;
  const s = value as WebsiteCommentSelection;
  return (s.type === "rectangle" || s.type === "element" && typeof s.elementId === "string") && !!s.rect && [s.rect.x, s.rect.y, s.rect.width, s.rect.height].every(Number.isFinite) && s.rect.width > 0 && s.rect.height > 0;
}

/** The page is untrusted; accept only the bounded DOM contract before saving a draft. */
function isDOMContext(value: unknown): value is DOMContext {
  if (!value || typeof value !== "object") return false;
  const context = value as DOMContext;
  if (typeof context.truncated !== "boolean" || !Array.isArray(context.ancestors) || context.ancestors.length > limits.domAncestors || !Array.isArray(context.previousSiblings) || context.previousSiblings.length > limits.domSiblings || !Array.isArray(context.nextSiblings) || context.nextSiblings.length > limits.domSiblings) return false;
  let nodes = 0;
  const integer = (number: unknown, minimum: number): number is number => Number.isSafeInteger(number) && (number as number) >= minimum;
  const string = (text: unknown, maximum: number): text is string => typeof text === "string" && text.length <= maximum;
  const node = (value: unknown, remainingDepth: number): value is DOMNodeContext => {
    if (!value || typeof value !== "object" || ++nodes > limits.domNodes) return false;
    const item = value as DOMNodeContext;
    if (!string(item.tagName, limits.domAttributeNameLength) || !item.tagName || !(item.id === null || string(item.id, limits.domAttributeLength)) || !string(item.text, limits.domTextLength) || !string(item.selector, limits.domSelectorLength)) return false;
    if (!integer(item.depth, 0) || !integer(item.siblingIndex, 1) || !integer(item.siblingCount, 1) || item.siblingIndex > item.siblingCount || !integer(item.typeIndex, 1) || item.typeIndex > item.siblingIndex) return false;
    if (!Array.isArray(item.classes) || item.classes.length > limits.domClasses || !item.classes.every(value => string(value, limits.domClassLength))) return false;
    if (!item.attributes || typeof item.attributes !== "object" || Array.isArray(item.attributes)) return false;
    const attributes = Object.entries(item.attributes);
    if (attributes.length > limits.domAttributes || !attributes.every(([key, value]) => string(key, limits.domAttributeNameLength) && string(value, limits.domAttributeLength))) return false;
    if (!Array.isArray(item.children) || remainingDepth === 0 && item.children.length > 0) return false;
    return item.children.every(child => node(child, remainingDepth - 1));
  };
  if (!node(context.target, limits.domDepth) || nodes > limits.domNodes) return false;
  if (![...context.ancestors, ...context.previousSiblings, ...context.nextSiblings].every(item => node(item, 0))) return false;
  return new TextEncoder().encode(JSON.stringify(context)).byteLength <= limits.domBytes;
}
