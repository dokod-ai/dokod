import {
  type DefaultTreeAdapterTypes,
  defaultTreeAdapter,
  html,
} from "parse5";

const PREVIEW_RUNTIME_VERSION = 1;

type HtmlDocument = DefaultTreeAdapterTypes.Document;
type HtmlNode = DefaultTreeAdapterTypes.Node;
type HtmlElement = DefaultTreeAdapterTypes.Element;

export interface HtmlPreviewRuntimeDocument {
  readonly html: string;
  readonly preview_id: string;
}

function childNodesOf(node: HtmlNode): HtmlNode[] {
  return "childNodes" in node ? node.childNodes : [];
}

function findElement(node: HtmlNode, tagName: string): HtmlElement | null {
  if ("tagName" in node && node.tagName === tagName) {
    return node;
  }
  for (const child of childNodesOf(node)) {
    const found = findElement(child, tagName);
    if (found) {
      return found;
    }
  }
  return null;
}

function createRuntimeId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  );
}

function dokodPreviewRuntimeBootstrap(preview_id: string): void {
  const channel = "dokod:file-preview";
  const version = 1;
  const clamp = (value: unknown, maximum: number): string =>
    String(value ?? "").slice(0, maximum);
  const post = (kind: string, details: Record<string, unknown>): void => {
    window.parent.postMessage(
      { channel, details, kind, preview_id, version },
      "*",
    );
  };
  const readErrorProperty = (
    error: unknown,
    property: "message" | "stack",
  ): unknown => {
    if (error === null || error !== Object(error)) {
      return "";
    }
    try {
      return Reflect.get(error as object, property);
    } catch {
      return "";
    }
  };
  const reportCompatibilityFailure = (api: string, error: unknown): void => {
    post("compatibility-error", {
      api,
      message: clamp(readErrorProperty(error, "message") || error, 4096),
    });
  };

  window.addEventListener("error", (event) => {
    post("error", {
      column: event.colno,
      filename: clamp(event.filename, 2048),
      line: event.lineno,
      message: clamp(event.message, 4096),
      stack: clamp(readErrorProperty(event.error, "stack"), 16_384),
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    post("unhandledrejection", {
      message: clamp(readErrorProperty(reason, "message") || reason, 4096),
      stack: clamp(readErrorProperty(reason, "stack"), 16_384),
    });
  });

  const createMemoryStorage = (): Storage => {
    const entries = new Map<string, string>();
    return {
      clear: () => entries.clear(),
      getItem: (key) => entries.get(String(key)) ?? null,
      key: (index) => Array.from(entries.keys())[Number(index)] ?? null,
      get length() {
        return entries.size;
      },
      removeItem: (key) => {
        entries.delete(String(key));
      },
      setItem: (key, value) => {
        entries.set(String(key), String(value));
      },
    };
  };
  const installStorage = (name: "localStorage" | "sessionStorage"): void => {
    const probeKey = `__dokod_preview_${name}_probe__`;
    try {
      const nativeStorage = window[name];
      nativeStorage.setItem(probeKey, "1");
      nativeStorage.removeItem(probeKey);
      return;
    } catch {
      // Opaque sandbox origins intentionally reject native Storage.
    }
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        enumerable: true,
        value: createMemoryStorage(),
      });
    } catch (error) {
      reportCompatibilityFailure(name, error);
    }
  };

  interface CookieRecord {
    expiresAt?: number;
    value: string;
  }
  const cookies = new Map<string, CookieRecord>();
  const purgeExpiredCookies = (): void => {
    const now = Date.now();
    cookies.forEach((cookie, name) => {
      if (cookie.expiresAt !== undefined && cookie.expiresAt <= now) {
        cookies.delete(name);
      }
    });
  };
  const readVirtualCookie = (): string => {
    purgeExpiredCookies();
    return Array.from(cookies.entries())
      .map((entry) => `${entry[0]}=${entry[1].value}`)
      .join("; ");
  };
  const writeVirtualCookie = (source: string): void => {
    const segments = String(source)
      .split(";")
      .map((segment) => segment.trim());
    const pair = segments.shift() ?? "";
    const separator = pair.indexOf("=");
    if (separator <= 0) {
      return;
    }
    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1);
    const invalidName = name.split("").some((character) => {
      const code = character.charCodeAt(0);
      return (
        code <= 31 ||
        code === 127 ||
        '()<>@,;:\\"/[]?={} \t'.includes(character)
      );
    });
    if (!name || invalidName) {
      return;
    }
    let expiresAt: number | undefined;
    segments.forEach((segment) => {
      const attributeSeparator = segment.indexOf("=");
      const attributeName = (
        attributeSeparator < 0 ? segment : segment.slice(0, attributeSeparator)
      )
        .trim()
        .toLowerCase();
      const attributeValue =
        attributeSeparator < 0
          ? ""
          : segment.slice(attributeSeparator + 1).trim();
      if (attributeName === "max-age") {
        const seconds = Number(attributeValue);
        if (Number.isFinite(seconds)) {
          expiresAt = Date.now() + seconds * 1000;
        }
      } else if (attributeName === "expires") {
        const timestamp = Date.parse(attributeValue);
        if (Number.isFinite(timestamp)) {
          expiresAt = timestamp;
        }
      }
    });
    if (expiresAt !== undefined && expiresAt <= Date.now()) {
      cookies.delete(name);
      return;
    }
    cookies.set(name, { expiresAt, value });
  };
  const installCookie = (): void => {
    const probeName = `__dokod_preview_cookie_probe_${preview_id.replace(/-/gu, "")}`;
    try {
      Reflect.set(document, "cookie", `${probeName}=1`);
      const nativeCookie = String(Reflect.get(document, "cookie"));
      if (nativeCookie.split(/;\s*/u).includes(`${probeName}=1`)) {
        Reflect.set(document, "cookie", `${probeName}=; Max-Age=0`);
        return;
      }
    } catch {
      // Opaque sandbox origins intentionally reject native Cookie access.
    }
    try {
      Object.defineProperty(document, "cookie", {
        configurable: true,
        get: readVirtualCookie,
        set: writeVirtualCookie,
      });
    } catch (error) {
      reportCompatibilityFailure("document.cookie", error);
    }
  };

  installStorage("localStorage");
  installStorage("sessionStorage");
  installCookie();
  window.addEventListener("DOMContentLoaded", () => post("ready", {}), {
    once: true,
  });
}

function followPreviewTheme(preview_id: string): void {
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (
      event.source !== window.parent ||
      data?.channel !== "dokod:file-preview" ||
      data.version !== 1 ||
      data.preview_id !== preview_id ||
      data.kind !== "theme" ||
      (data.theme !== "light" && data.theme !== "dark")
    ) return;
    document.documentElement.setAttribute("data-theme", data.theme);
  });
}

const RUNTIME_BOOTSTRAP_SOURCE = dokodPreviewRuntimeBootstrap.toString();

export class HtmlPreviewRuntimeAdapter {
  constructor(
    private readonly preview_idFactory: () => string = createRuntimeId,
  ) {}

  injectDocument(
    document: HtmlDocument,
    knownHead?: HtmlElement | null,
    followTheme = false,
  ): string {
    const preview_id = this.preview_idFactory();
    const head = knownHead ?? findElement(document, "head");
    if (!head) {
      throw new Error(
        "HTML preview document has no head element after parsing",
      );
    }
    const id = JSON.stringify(preview_id);
    let bootstrap = `(${RUNTIME_BOOTSTRAP_SOURCE})(${id});`;
    if (followTheme) bootstrap += `(${followPreviewTheme.toString()})(${id});`;
    const script = defaultTreeAdapter.createElement("script", html.NS.HTML, [
      {
        name: "data-dokod-preview-runtime",
        value: String(PREVIEW_RUNTIME_VERSION),
      },
      { name: "data-dokod-preview-runtime-id", value: preview_id },
    ]);
    defaultTreeAdapter.insertText(script, bootstrap);
    script.parentNode = head;
    head.childNodes.unshift(script);
    return preview_id;
  }
}
