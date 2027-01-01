import { canUseSameOriginOAuth, type OAuthProvider } from "@dokod/sdk/account-login";
import {
  AUTH_POPUP_COMPLETE_PATH,
  AUTH_POPUP_START_PATH,
  isAuthPopupPathname,
} from "../workbench-location";

export { AUTH_POPUP_COMPLETE_PATH, AUTH_POPUP_START_PATH, isAuthPopupPathname };
export const AUTH_POPUP_CHANNEL_NAME = "dokod.auth-popup.v1";
export const AUTH_POPUP_STORAGE_KEY = "dokod.auth-popup.signal.v1";
export const AUTH_POPUP_WINDOW_NAME = "dokod-oauth-popup";
export const AUTH_POPUP_HANDSHAKE_TIMEOUT_MS = 1800;

const VALID_OAUTH_PROVIDERS = new Set<OAuthProvider>(["google", "github", "apple"]);
const POPUP_SESSION_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;

export type AuthPopupEvent =
  | {
      readonly type: "opened";
      readonly sessionId: string;
      readonly at: number;
    }
  | {
      readonly type: "completed";
      readonly sessionId: string;
      readonly at: number;
    }
  | {
      readonly type: "failed";
      readonly sessionId: string;
      readonly reason: string;
      readonly provider?: OAuthProvider;
      readonly at: number;
    };

export function isValidPopupSessionId(value: unknown): value is string {
  return typeof value === "string" && POPUP_SESSION_ID_RE.test(value);
}

export function isOAuthProviderParam(value: unknown): value is OAuthProvider {
  return typeof value === "string" && VALID_OAUTH_PROVIDERS.has(value as OAuthProvider);
}

export function isAppleSignInUnavailable(provider: OAuthProvider, reason: string | undefined): boolean {
  return provider === "apple" && (reason === "ACC_INVALID_PROVIDER" || reason === "OAUTH_UNAVAILABLE");
}

export function createAuthPopupSessionId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID().replace(/-/g, "");
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function buildAuthPopupStartUrl(
  origin: string,
  provider: OAuthProvider,
  sessionId: string,
): string {
  const url = new URL(AUTH_POPUP_START_PATH, origin);
  url.searchParams.set("provider", provider);
  url.searchParams.set("session", sessionId);
  return url.toString();
}

export function buildAuthPopupCompleteUrl(origin: string, sessionId: string): string {
  const url = new URL(AUTH_POPUP_COMPLETE_PATH, origin);
  url.searchParams.set("session", sessionId);
  return url.toString();
}

export function parseAuthPopupStartParams(
  search: string,
): { readonly provider: OAuthProvider; readonly sessionId: string } | null {
  const params = new URLSearchParams(search);
  const provider = params.get("provider");
  const sessionId = params.get("session");
  if (!isOAuthProviderParam(provider) || !isValidPopupSessionId(sessionId)) {
    return null;
  }
  return { provider, sessionId };
}

export function parseAuthPopupCompleteParams(
  search: string,
): { readonly sessionId: string } | null {
  const params = new URLSearchParams(search);
  const sessionId = params.get("session");
  if (!isValidPopupSessionId(sessionId)) {
    return null;
  }
  return { sessionId };
}

export function canUseOAuthPopup(options: {
  readonly loginUrl: string;
  readonly currentOrigin: string;
  readonly desktopShell: boolean;
  readonly viewportWidth: number;
  readonly hasCoarsePointer: boolean;
}): boolean {
  if (options.desktopShell) return false;
  if (options.hasCoarsePointer || options.viewportWidth < 640) return false;
  return canUseSameOriginOAuth(options.loginUrl, options.currentOrigin);
}

export function computeCenteredPopupFeatures(width = 520, height = 680): string {
  const outerWidth =
    typeof window !== "undefined" && typeof window.outerWidth === "number" && window.outerWidth > 0
      ? window.outerWidth
      : 1280;
  const outerHeight =
    typeof window !== "undefined" && typeof window.outerHeight === "number" && window.outerHeight > 0
      ? window.outerHeight
      : 800;
  const screenX =
    typeof window !== "undefined" && typeof window.screenX === "number" ? window.screenX : 0;
  const screenY =
    typeof window !== "undefined" && typeof window.screenY === "number" ? window.screenY : 0;
  const left = Math.max(0, Math.round(screenX + (outerWidth - width) / 2));
  const top = Math.max(0, Math.round(screenY + (outerHeight - height) / 2));
  return `popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`;
}

export function parseAuthPopupEvent(raw: unknown): AuthPopupEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const type = record.type;
  const sessionId = record.sessionId;
  const at = typeof record.at === "number" && Number.isFinite(record.at) ? record.at : Date.now();
  if (!isValidPopupSessionId(sessionId)) return null;
  if (type === "opened") {
    return { type: "opened", sessionId, at };
  }
  if (type === "completed") {
    return { type: "completed", sessionId, at };
  }
  if (type === "failed") {
    const reason = typeof record.reason === "string" ? record.reason : "";
    const provider = isOAuthProviderParam(record.provider) ? record.provider : undefined;
    return {
      type: "failed",
      sessionId,
      reason,
      ...(provider ? { provider } : {}),
      at,
    };
  }
  return null;
}

/**
 * Broadcasts popup lifecycle events across same-origin tabs via both
 * BroadcastChannel and localStorage, so COOP headers on Google / GitHub / Apple
 * never break notification delivery back to the workbench tab.
 */
export function publishAuthPopupEvent(event: AuthPopupEvent): void {
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const channel = new BroadcastChannel(AUTH_POPUP_CHANNEL_NAME);
      channel.postMessage(event);
      channel.close();
    } catch {
      // Fall back to localStorage below.
    }
  }
  try {
    window.localStorage.setItem(AUTH_POPUP_STORAGE_KEY, JSON.stringify(event));
    window.localStorage.removeItem(AUTH_POPUP_STORAGE_KEY);
  } catch {
    // Browsers can restrict storage while still delivering BroadcastChannel.
  }
}

export interface WatchAuthPopupHandlers {
  onOpened?: () => void;
  onCompleted: () => void;
  onFailed: (reason: string, provider?: OAuthProvider) => void;
}

export function watchAuthPopupEvents(
  sessionId: string,
  handlers: WatchAuthPopupHandlers,
): () => void {
  let settled = false;
  let openedDelivered = false;

  const dispatch = (raw: unknown) => {
    const event = parseAuthPopupEvent(raw);
    if (!event || event.sessionId !== sessionId) return;
    if (event.type === "opened") {
      if (openedDelivered || settled) return;
      openedDelivered = true;
      handlers.onOpened?.();
      return;
    }
    if (settled) return;
    settled = true;
    cleanup();
    if (event.type === "completed") {
      handlers.onCompleted();
    } else {
      handlers.onFailed(event.reason, event.provider);
    }
  };

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(AUTH_POPUP_CHANNEL_NAME);
      channel.onmessage = (event) => dispatch(event.data);
    } catch {
      channel = null;
    }
  }

  const onStorage = (event: StorageEvent) => {
    if (event.key !== AUTH_POPUP_STORAGE_KEY || !event.newValue) return;
    try {
      dispatch(JSON.parse(event.newValue));
    } catch {
      // Ignore malformed storage payload.
    }
  };

  window.addEventListener("storage", onStorage);

  const cleanup = () => {
    window.removeEventListener("storage", onStorage);
    if (channel) {
      try {
        channel.close();
      } catch {
        // Ignore close errors.
      }
      channel = null;
    }
  };

  return cleanup;
}

export function isPopupClosedSafe(popup: Window | null): boolean {
  if (!popup) return true;
  try {
    return Boolean(popup.closed);
  } catch {
    return false;
  }
}

/**
 * Synchronously opens the OAuth popup inside a user click gesture.
 * Returns null if the browser or an extension blocks the popup immediately.
 */
export function openOAuthPopupWindow(startUrl: string): Window | null {
  try {
    const popup = window.open(
      startUrl,
      AUTH_POPUP_WINDOW_NAME,
      computeCenteredPopupFeatures(),
    );
    if (!popup || isPopupClosedSafe(popup)) {
      return null;
    }
    try {
      popup.focus();
    } catch {
      // Focus can be denied by browser policy; the window is still open.
    }
    return popup;
  } catch {
    return null;
  }
}
