import { subscribe } from "valtio/vanilla";
import { isDesktopShell } from "./desktopShell.ts";

/** Allows only http/https URLs before auto-opening or navigating an authorization tab. */
export function isSafeAuthHttpUrl(raw: string | null | undefined): raw is string {
  const trimmed = raw?.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

interface AuthBrowserTabHandle {
  /** Navigates the reserved tab (web) or opens the system browser (desktop). Returns true if opened. */
  open(url: string): boolean;
  /** Closes an unused reserved tab (web only). */
  cancel(): void;
}

/**
 * Synchronously reserves a browser tab during a user gesture in web browsers so
 * async OAuth login creation avoids popup blockers. In the desktop shell, opens
 * directly once the URL arrives because the shell opens popups in the system
 * browser and returns `null` from `window.open`.
 */
function reserveAuthBrowserTab(): AuthBrowserTabHandle {
  if (typeof window === "undefined" || typeof window.open !== "function") {
    return { open: () => false, cancel() {} };
  }
  if (isDesktopShell()) {
    return {
      open(url) {
        if (!isSafeAuthHttpUrl(url)) return false;
        try {
          window.open(url.trim(), "_blank", "noopener,noreferrer");
          return true;
        } catch {
          return false;
        }
      },
      cancel() {},
    };
  }
  let tab: Window | null = null;
  try {
    tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
  } catch {
    tab = null;
  }
  const closeTab = () => {
    try {
      if (tab && !tab.closed) tab.close();
    } catch {
      // Ignore cross-origin or synthetic window errors.
    }
  };
  let settled = false;
  return {
    open(url) {
      if (settled || !isSafeAuthHttpUrl(url)) return false;
      settled = true;
      if (!tab || tab.closed) return false;
      try {
        tab.location.replace(url.trim());
        return true;
      } catch {
        closeTab();
        return false;
      }
    },
    cancel() {
      if (settled) return;
      settled = true;
      closeTab();
    },
  };
}

interface OfficialLoginAccountLike {
  readonly store: {
    readonly status: string;
    readonly busy?: string;
    readonly unsupported?: boolean;
    readonly loginMethods?: readonly { readonly id: string }[];
    readonly login?: {
      readonly id: string;
      readonly state: string;
      readonly methodKind?: string;
      readonly verificationUri?: string;
    } | null;
  };
  startLogin(methodId: string): Promise<void>;
  startDefaultLogin?(): Promise<void>;
}

/**
 * Runs a user-initiated official account login while synchronously reserving a
 * browser tab (in web browsers) so `verificationUri` can auto-open as soon as
 * the pending login arrives, without waiting for post-start directory refresh.
 * Never opens non-http(s) URLs or terminal logins, and closes unused tabs.
 */
export async function startOfficialLoginWithAutoOpen(
  account: OfficialLoginAccountLike,
  options:
    | { readonly mode: "method"; readonly methodId: string }
    | { readonly mode: "default"; readonly online?: boolean },
): Promise<void> {
  const { store } = account;
  if (
    store?.busy ||
    store?.login?.state === "pending" ||
    store?.status === "signed_in" ||
    store?.unsupported
  ) {
    return;
  }
  if (options.mode === "default" && (store?.loginMethods?.length ?? 0) !== 1) {
    if (options.online !== false && account.startDefaultLogin) {
      await account.startDefaultLogin();
    }
    return;
  }
  const tab = reserveAuthBrowserTab();
  let handled = false;
  const tryOpenCurrent = (): boolean => {
    if (handled) return true;
    const login = account.store?.login;
    if (
      login?.state === "pending" &&
      login.methodKind !== "terminal" &&
      isSafeAuthHttpUrl(login.verificationUri)
    ) {
      handled = true;
      tab.open(login.verificationUri);
      return true;
    }
    return false;
  };
  let unsubscribe: (() => void) | undefined;
  if (store && typeof store === "object") {
    try {
      unsubscribe = subscribe(store as object, () => {
        if (tryOpenCurrent()) {
          unsubscribe?.();
          unsubscribe = undefined;
        }
      });
    } catch {
      unsubscribe = undefined;
    }
  }
  try {
    if (options.mode === "default") {
      if (options.online === false) {
        await account.startLogin(store.loginMethods![0]!.id);
      } else if (account.startDefaultLogin) {
        await account.startDefaultLogin();
      } else {
        await account.startLogin(store.loginMethods![0]!.id);
      }
    } else {
      await account.startLogin(options.methodId);
    }
    if (!tryOpenCurrent()) {
      tab.cancel();
    }
  } catch (error) {
    tab.cancel();
    throw error;
  } finally {
    unsubscribe?.();
  }
}
