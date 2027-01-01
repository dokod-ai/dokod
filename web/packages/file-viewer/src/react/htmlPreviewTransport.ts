import { isDocumentDarkTheme, subscribeDocumentDarkTheme } from "@dokod/ui-system/document-theme";
import { localPreviewPath } from "./assetPaths.ts";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

export type HtmlPreviewTransportEvent = {
  kind: string;
  details: Record<string, unknown>;
};

export type HtmlPreviewSelection = {
  readonly text: string;
  readonly tooLong?: boolean;
  readonly rect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  };
  readonly pointer?: { readonly x: number; readonly y: number };
  readonly location?: string;
};

/**
 * What a page asks its host to do because the sandbox forbids doing it itself.
 * `confirm` marks one that no recent action of the viewer explains.
 */
export type HtmlPreviewHostRequest =
  | { readonly kind: "open-link"; readonly url: string; readonly confirm: boolean }
  | { readonly kind: "download"; readonly blob: Blob; readonly name: string; readonly confirm: boolean }
  | { readonly kind: "escape" }
  | { readonly kind: "blocked" };

const MAX_LINK_LENGTH = 8192;
const MAX_FILE_NAME_LENGTH = 255;
const MAX_SELECTION_TEXT = 12_000;
const MAX_SELECTION_LOCATION = 120;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

const boundControlPorts = new WeakMap<
  HTMLIFrameElement,
  { readonly previewId: string; readonly port: MessagePort }
>();

function clearBoundControlPort(frame: HTMLIFrameElement | null): void {
  if (!frame) return;
  const existing = boundControlPorts.get(frame);
  if (!existing) return;
  boundControlPorts.delete(frame);
  try {
    existing.port.close();
  } catch {
    // Ignore port close errors on already-detached frames.
  }
}

function parseSelection(details: unknown): HtmlPreviewSelection | null {
  if (!details || typeof details !== "object") return null;
  const raw = details as Record<string, unknown>;
  const rawText = typeof raw.text === "string" ? raw.text.trim() : "";
  if (!rawText) return null;
  const tooLong = raw.tooLong === true || rawText.length > MAX_SELECTION_TEXT;
  const text = tooLong ? rawText.slice(0, MAX_SELECTION_TEXT) : rawText;
  const rectRaw = raw.rect as Record<string, unknown> | undefined;
  if (
    !rectRaw ||
    !isFiniteNumber(rectRaw.left) ||
    !isFiniteNumber(rectRaw.top) ||
    !isFiniteNumber(rectRaw.width) ||
    !isFiniteNumber(rectRaw.height)
  ) {
    return null;
  }
  const ptrRaw = raw.pointer as Record<string, unknown> | undefined;
  const pointer =
    ptrRaw && isFiniteNumber(ptrRaw.x) && isFiniteNumber(ptrRaw.y)
      ? { x: ptrRaw.x, y: ptrRaw.y }
      : undefined;
  const location =
    typeof raw.location === "string" && raw.location.trim()
      ? raw.location.replace(/\p{Cc}+/gu, " ").trim().slice(0, MAX_SELECTION_LOCATION)
      : undefined;
  return {
    text,
    ...(tooLong ? { tooLong: true } : {}),
    rect: {
      left: rectRaw.left,
      top: rectRaw.top,
      width: rectRaw.width,
      height: rectRaw.height,
    },
    ...(pointer ? { pointer } : {}),
    ...(location ? { location } : {}),
  };
}

/** Notifies a standalone HTML preview frame that a pointer drag ended outside the iframe. */
export function postHtmlPreviewPointerUp(frame: HTMLIFrameElement | null, previewId: string): void {
  if (!frame || !previewId) return;
  const bound = boundControlPorts.get(frame);
  if (!bound || bound.previewId !== previewId) return;
  bound.port.postMessage({
    channel: "dokod:file-preview",
    version: 1,
    preview_id: previewId,
    kind: "pointer-up",
    details: {},
  });
}

/** Asks a standalone HTML preview frame to scroll to and highlight a quoted passage. Returns true only when delivered over a live bound control port. */
export function postHtmlPreviewLocate(
  frame: HTMLIFrameElement | null,
  previewId: string,
  text: string,
  location?: string,
): boolean {
  const trimmed = text.trim();
  if (!frame || !previewId || !trimmed) return false;
  const bound = boundControlPorts.get(frame);
  if (!bound || bound.previewId !== previewId) return false;
  const cleanLocation = location
    ?.replace(/\p{Cc}+/gu, " ")
    .trim()
    .slice(0, MAX_SELECTION_LOCATION);
  try {
    bound.port.postMessage({
      channel: "dokod:file-preview",
      version: 1,
      preview_id: previewId,
      kind: "locate",
      details: {
        text: trimmed.slice(0, MAX_SELECTION_TEXT),
        ...(cleanLocation ? { location: cleanLocation } : {}),
      },
    });
    return true;
  } catch {
    return false;
  }
}

function parseLink(raw: string): string | null {
  try {
    const url = new URL(raw);
    return /^https?:$/u.test(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function parseHostRequest(
  kind: unknown,
  details: unknown,
  confirm: boolean,
): HtmlPreviewHostRequest | null {
  const { url, blob, name } = (details ?? {}) as Record<string, unknown>;
  if (kind === "escape" || kind === "blocked") return { kind };
  if (kind === "open-link") {
    const link = typeof url === "string" && url.length <= MAX_LINK_LENGTH ? parseLink(url) : null;
    return link ? { kind, url: link, confirm } : { kind: "blocked" };
  }
  if (kind === "download" && blob instanceof Blob) {
    return {
      kind,
      blob,
      name: typeof name === "string" ? name.slice(0, MAX_FILE_NAME_LENGTH) : "",
      confirm,
    };
  }
  return null;
}

/**
 * The same-origin bootstrap page renders the HTML from a Blob; any other
 * endpoint is a remote preview origin that receives it as a form POST.
 */
export function isLocalHtmlPreviewEndpoint(endpoint: string): boolean {
  const url = new URL(endpoint, window.location.href);
  return (
    url.origin === window.location.origin &&
    url.pathname === localPreviewPath &&
    !url.search &&
    !url.hash
  );
}

/**
 * Submits prepared HTML to a remote preview origin via a temporary hidden
 * multipart `<form>` targeting the iframe's `name`, then removes the form
 * immediately so up to 2 MiB of `<textarea>` DOM is never retained in `document.body`.
 */
export function submitHtmlPreviewPost(
  frame: HTMLIFrameElement,
  endpoint: string,
  source: string,
): void {
  const doc = frame.ownerDocument;
  const host = doc?.body;
  const target = frame.getAttribute("name") || frame.name;
  if (!doc || !host || !target) return;
  const form = doc.createElement("form");
  form.action = endpoint;
  form.method = "post";
  form.enctype = "multipart/form-data";
  form.target = target;
  form.hidden = true;
  const field = doc.createElement("textarea");
  field.name = "html";
  field.value = source;
  field.readOnly = true;
  form.appendChild(field);
  host.appendChild(form);
  try {
    if (typeof form.submit === "function") {
      form.submit();
    } else if (typeof form.requestSubmit === "function") {
      form.requestSubmit();
    }
  } finally {
    form.remove();
  }
}

/**
 * Keeps the keyboard out of a covered frame. Pair it with `inert`, which stops Tab but
 * neither takes focus from a page that had it nor stops a page that focuses itself.
 */
export function useCoveredFrameFocus(
  frame: RefObject<HTMLIFrameElement | null>,
  covered: boolean,
): void {
  useLayoutEffect(() => {
    if (!covered) return;
    const release = () => {
      if (document.activeElement === frame.current) frame.current?.blur();
    };
    release();
    // The host window loses focus when a page takes it, and can take it back only after that.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onBlur = () => {
      clearTimeout(timer);
      timer = setTimeout(release);
    };
    window.addEventListener("blur", onBlur);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("blur", onBlur);
    };
  }, [covered, frame]);
}

/**
 * Delivers prepared HTML into a sandboxed preview frame: the same-origin
 * `file-preview.html` bootstrap renders it as a local Blob, any
 * other endpoint receives it as a multipart POST. Reports the injected preview
 * runtime's `ready`/`error` events and an error marked `timeout` when the page
 * never becomes ready. Requests to the host pass while the viewer is using the
 * frame; links and downloads of a page on screen also pass, marked `confirm`. The sandbox bootstrap owns the Blob CSP; the application's CSP stays
 * strict.
 */
export function useHtmlPreviewTransport({
  frame,
  form,
  source,
  followTheme = false,
  endpoint,
  previewId,
  reloadVersion = 0,
  timeoutMs = 30_000,
  onEvent,
  onHostRequest,
  onSelection,
}: {
  frame: RefObject<HTMLIFrameElement | null>;
  form?: RefObject<HTMLFormElement | null>;
  source: string;
  followTheme?: boolean;
  endpoint?: string;
  previewId?: string;
  reloadVersion?: number;
  timeoutMs?: number;
  onEvent?(event: HtmlPreviewTransportEvent): void;
  onHostRequest?(request: HtmlPreviewHostRequest): void;
  onSelection?(selection: HtmlPreviewSelection | null): void;
}): void {
  const callback = useRef(onEvent);
  callback.current = onEvent;
  const hostRequest = useRef(onHostRequest);
  hostRequest.current = onHostRequest;
  const selectionCallback = useRef(onSelection);
  selectionCallback.current = onSelection;
  useEffect(() => {
    if (!endpoint || !previewId) return;
    const url = new URL(endpoint, window.location.href);
    const localBlob = isLocalHtmlPreviewEndpoint(endpoint);
    const transportId = crypto.randomUUID();
    let submitted = false;
    let ready = false;
    let detached = false;
    let controlPortBound = false;
    let initialLoadSeenAfterBind = false;
    let stopTheme: (() => void) | undefined;
    const activeFrame = frame.current;
    clearBoundControlPort(activeFrame);
    const detachPreview = () => {
      if (detached) return;
      detached = true;
      ready = false;
      stopTheme?.();
      stopTheme = undefined;
      clearBoundControlPort(activeFrame);
      selectionCallback.current?.(null);
      callback.current?.({ kind: "detached", details: {} });
    };
    const onFrameLoad = () => {
      if (!controlPortBound) return;
      if (!initialLoadSeenAfterBind) {
        initialLoadSeenAfterBind = true;
        return;
      }
      // A subsequent load after the initial preview finished loading indicates navigation;
      // drop the bound port and invalidate ready/selection state.
      detachPreview();
    };
    activeFrame?.addEventListener("load", onFrameLoad);
    const timeout = setTimeout(() => {
      if (!ready)
        callback.current?.({
          kind: "error",
          details: { message: "HTML preview timed out", timeout: true },
        });
    }, timeoutMs);
    const receive = (event: MessageEvent) => {
      const data = event.data;
      if (
        localBlob &&
        event.source === frame.current?.contentWindow &&
        event.origin === "null" &&
        data?.channel === "dokod:file-preview:transport" &&
        data.version === 1 &&
        data.transport_id === transportId &&
        data.kind === "ready" &&
        !submitted
      ) {
        submitted = true;
        frame.current?.contentWindow?.postMessage(
          {
            channel: data.channel,
            version: 1,
            kind: "render",
            transport_id: transportId,
            html: source,
          },
          "*",
        );
        return;
      }
      // Until the new bootstrap page has asked for its HTML, the frame still holds
      // the page of the load before, which shares this preview ID.
      if (localBlob && !submitted) return;
      if (
        event.source !== frame.current?.contentWindow ||
        !data ||
        data.channel !== "dokod:file-preview" ||
        data.version !== 1 ||
        data.preview_id !== previewId
      )
        return;
      if (detached) return;
      const inUse = document.activeElement === frame.current;
      if (data.kind === "control-port") {
        const port = event.ports?.[0];
        if (
          frame.current &&
          !controlPortBound &&
          typeof MessagePort !== "undefined" &&
          port instanceof MessagePort
        ) {
          controlPortBound = true;
          clearBoundControlPort(frame.current);
          boundControlPorts.set(frame.current, { previewId, port });
          port.onmessage = (portEvent) => {
            if (detached) return;
            const msg = portEvent.data;
            if (
              !msg ||
              typeof msg !== "object" ||
              msg.channel !== "dokod:file-preview" ||
              msg.version !== 1 ||
              msg.preview_id !== previewId
            ) {
              return;
            }
            if (msg.kind === "detached") {
              detachPreview();
              return;
            }
            if (msg.kind === "selection") {
              if (!selectionCallback.current) return;
              const parsed = parseSelection(msg.details);
              if (!parsed) {
                selectionCallback.current(null);
                return;
              }
              if (document.activeElement === frame.current) {
                selectionCallback.current(parsed);
              }
            }
          };
        }
        return;
      }
      const request = hostRequest.current
        ? parseHostRequest(
            data.kind,
            data.details,
            !inUse || navigator.userActivation?.isActive === false,
          )
        : null;
      if (request) {
        // A page may finish an export long after the click; the host then asks first.
        const asksFirst = "confirm" in request && request.confirm;
        if (inUse || (asksFirst && frame.current?.getClientRects().length))
          hostRequest.current?.(request);
        return;
      }
      if (
        ![
          "ready",
          "error",
          "unhandledrejection",
          "compatibility-error",
        ].includes(data.kind)
      )
        return;
      if (data.kind === "ready") {
        if (!ready && followTheme) {
          const target = frame.current?.contentWindow;
          const sync = () => target?.postMessage(
            {
              channel: "dokod:file-preview",
              version: 1,
              preview_id: previewId,
              kind: "theme",
              theme: isDocumentDarkTheme() ? "dark" : "light",
            },
            "*",
          );
          stopTheme = subscribeDocumentDarkTheme(sync);
          sync();
        }
        ready = true;
        clearTimeout(timeout);
      }
      // Untrusted document messages never become file access commands.
      const message =
        typeof data.details?.message === "string"
          ? data.details.message.slice(0, 4096)
          : "";
      callback.current?.({ kind: data.kind, details: { message } });
    };
    window.addEventListener("message", receive);
    if (localBlob && frame.current) {
      url.hash = transportId;
      frame.current.src = url.href;
    } else if (form?.current) {
      form.current.requestSubmit();
    } else if (frame.current) {
      submitHtmlPreviewPost(frame.current, endpoint, source);
    }
    return () => {
      stopTheme?.();
      clearTimeout(timeout);
      activeFrame?.removeEventListener("load", onFrameLoad);
      clearBoundControlPort(activeFrame);
      window.removeEventListener("message", receive);
    };
  }, [endpoint, followTheme, frame, form, previewId, reloadVersion, source, timeoutMs]);
}
