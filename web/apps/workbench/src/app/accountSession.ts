import { createWebDokodClient } from "../shared/dokodClient";
import { t } from "../i18n";
import { loadWebConfig, webPublicOrigin } from "../shared/webConfig";
import { desktopAuthBridge } from "../modules/desktop-auth/contract";
import type { Account } from "../modules/agent/contract";

export interface AccountIdentityPort {
  config(signal: AbortSignal): Promise<{ accountLoginUrl: string; publicOrigin: string }>;
  account(signal: AbortSignal): Promise<Account>;
  logout(signal: AbortSignal): Promise<void>;
}

export interface AccountNavigationPort {
  currentUrl(): string;
  assign(url: string): void;
  replace(url: string): void;
  onReturn(listener: () => void): () => void;
}

export function createWebAccountIdentity(
  fetcher: typeof fetch = fetch,
  initialAccount?: ReturnType<typeof createWebDokodClient>["account"],
): AccountIdentityPort {
  return {
    config: async (signal) => {
      const config = await loadWebConfig(signal, fetcher);
      if (typeof config.accountLoginUrl !== "string" || !config.accountLoginUrl) {
        throw new Error(t("agent.errors.publicConfigMissingLoginUrl"));
      }
      return { accountLoginUrl: config.accountLoginUrl, publicOrigin: webPublicOrigin(config) };
    },
    account(signal) {
      const account = initialAccount ?? createWebDokodClient(fetcher).account;
      initialAccount = undefined;
      return account.get(signal);
    },
    async logout(signal) {
      const auth = desktopAuthBridge();
      if (auth) {
        signal.throwIfAborted();
        return auth.logout();
      }
      return createWebDokodClient(fetcher).account.logout(signal);
    },
  };
}

/** Full-page navigation reuses the Account service's login page and OAuth callbacks. */
export function createBrowserAccountNavigation(): AccountNavigationPort {
  return {
    currentUrl: () => window.location.href,
    assign: (url) => window.location.assign(url),
    replace: (url) => window.location.replace(url),
    onReturn(listener) {
      const onPageShow = (event: PageTransitionEvent) => {
        if (event.persisted) listener();
      };
      window.addEventListener("pageshow", onPageShow);
      return () => window.removeEventListener("pageshow", onPageShow);
    },
  };
}
