import { proxy } from "valtio/vanilla";
import { ACCOUNT_MARKER_KEY } from "../../../../shared/localReadCache";
import type { NotificationReceipts } from "../../contract";
import type { DesktopNotificationsPort } from "../../ports/desktopNotificationsPort";

type Browser = Pick<Navigator, "userAgent" | "maxTouchPoints"> & {
  brave?: unknown;
  userAgentData?: { brands: readonly { brand: string }[]; mobile?: boolean };
};

export function notificationSettingsUrl(browser: Browser, origin: string): string | null {
  const { userAgent: ua, userAgentData: data } = browser;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua) || data?.mobile ||
      (/Macintosh/.test(ua) && browser.maxTouchPoints > 1)) return null;
  if (/Firefox\//.test(ua)) return "about:preferences#privacy";
  const brands = data?.brands.map(item => item.brand) ?? [];
  const scheme = /Edg\//.test(ua) || brands.includes("Microsoft Edge") ? "edge"
    : /OPR\//.test(ua) || brands.includes("Opera") ? "opera"
    : browser.brave || /Brave\//.test(ua) || brands.includes("Brave") ? "brave"
    : /Chrom(e|ium)\//.test(ua) || brands.includes("Google Chrome") ? "chrome" : null;
  return scheme ? `${scheme}://settings/content/siteDetails?site=${encodeURIComponent(origin)}` : null;
}

function permission() {
  return typeof window.Notification === "function" && typeof window.Notification.requestPermission === "function"
    ? window.Notification.permission : "unsupported";
}

export class BrowserNotifications implements DesktopNotificationsPort {
  readonly store = proxy({
    permission: "unsupported" as ReturnType<typeof permission>,
    enabled: false,
    preferred: false,
    requesting: false,
    error: "" as DesktopNotificationsPort["store"]["error"],
  });
  readonly settingsUrl: string | null;
  private readonly key: string;
  private readonly intentKey: string;
  private session?: AbortController;
  private readonly open = new Set<Notification>();
  private unsupported = false;

  private readonly accountId: string;
  private seen: string[] = [];

  constructor(accountId: string) {
    this.accountId = accountId;
    this.key = "dokod.notifications:" + encodeURIComponent(accountId);
    this.intentKey = this.key + ":intent";
    this.settingsUrl = typeof window !== "undefined" && window.navigator && window.location && accountId
      ? notificationSettingsUrl(window.navigator, window.location.origin) : null;
    if (accountId && typeof window !== "undefined") this.resume();
  }

  private readonly resume = () => {
    const session = this.session = new AbortController();
    const { signal } = session;
    this.refresh();
    window.addEventListener("focus", this.refresh, { signal });
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") this.refresh();
      }, { signal });
    }
    window.addEventListener("storage", event => {
      if (event.key === this.key || event.key === this.intentKey || event.key === ACCOUNT_MARKER_KEY || event.key === null) {
        this.refresh();
      }
    }, { signal });
    window.addEventListener("pagehide", event => {
      this.dispose();
      if (event.persisted) window.addEventListener("pageshow", this.resume, { once: true });
    }, { signal });
    if (this.store.permission !== "unsupported") void this.watchPermission(signal);
  };

  private async watchPermission(signal: AbortSignal) {
    try {
      const status = await window.navigator.permissions?.query({ name: "notifications" });
      if (!signal.aborted && status) {
        status.addEventListener("change", this.refresh, { signal });
        this.refresh();
      }
    } catch {
      // Browsers without notification queries still refresh on focus.
    }
  }

  private verifyAccountMarker(): boolean {
    try {
      const marker = window.localStorage.getItem(ACCOUNT_MARKER_KEY);
      if (marker !== this.accountId) {
        this.store.preferred = false;
        this.store.enabled = false;
        this.closeAll();
        if (marker) this.dispose();
        else this.store.error = "saveFailed";
        return false;
      }
      return true;
    } catch {
      this.store.preferred = false;
      this.store.enabled = false;
      this.closeAll();
      this.store.error = "readFailed";
      return false;
    }
  }

  private readonly refresh = () => {
    this.store.error = "";
    this.store.permission = this.unsupported ? "unsupported" : permission();
    if (!this.verifyAccountMarker()) return;
    try {
      const storage = window.localStorage;
      const intent = storage.getItem(this.intentKey);
      const preferred = intent === "1"
        ? true
        : intent === "0"
          ? false
          : JSON.parse(storage.getItem(this.key) ?? "null")?.enabled === true;
      const enabled = preferred && this.store.permission === "granted";
      this.store.preferred = preferred;
      this.store.enabled = enabled;
      if (!enabled) this.closeAll();
    } catch {
      this.store.preferred = false;
      this.store.enabled = false;
      this.closeAll();
      this.store.error = "readFailed";
    }
  };

  private saveIntent(preferred: boolean, syncLegacy: boolean): boolean {
    try {
      window.localStorage.setItem(this.intentKey, preferred ? "1" : "0");
      if (syncLegacy) {
        window.localStorage.setItem(
          this.key,
          JSON.stringify({ enabled: preferred, doNotRemind: !preferred }),
        );
      }
      this.store.error = "";
      this.store.preferred = preferred;
      this.store.enabled = preferred && this.store.permission === "granted";
      if (!this.store.enabled) this.closeAll();
      return true;
    } catch {
      this.store.error = "saveFailed";
      return false;
    }
  }

  private syncLegacyEnabled() {
    try {
      const storage = window.localStorage;
      if (storage.getItem(ACCOUNT_MARKER_KEY) !== this.accountId) return;
      if (storage.getItem(this.intentKey) !== "1") return;
      storage.setItem(this.key, JSON.stringify({ enabled: true, doNotRemind: false }));
    } catch {
      // Keep enabled state even if quota prevents mirroring to the legacy key.
    }
  }

  async setEnabled(enabled: boolean) {
    const session = this.session;
    if (!session) return;
    if (!enabled) {
      this.store.error = "";
      this.store.permission = this.unsupported ? "unsupported" : permission();
      if (!this.verifyAccountMarker() || !this.session) return;
      this.saveIntent(false, true);
      return;
    }
    if (this.store.requesting) return;
    this.refresh();
    if (!this.session || this.store.error) return;
    if (this.store.permission === "unsupported") return;
    if (this.store.permission === "granted") {
      this.saveIntent(true, true);
      return;
    }
    if (!this.saveIntent(true, false)) return;
    if (this.store.permission === "default") {
      this.store.requesting = true;
      try {
        await window.Notification.requestPermission();
      } catch {
        if (!session.signal.aborted) {
          this.refresh();
          if (this.store.preferred) this.store.error = "permissionFailed";
        }
        return;
      } finally {
        if (!session.signal.aborted) this.store.requesting = false;
      }
      if (session.signal.aborted) return;
      this.refresh();
      if (!this.session || this.store.error) return;
      if (this.store.enabled) this.syncLegacyEnabled();
    }
  }

  private readSeen(key: string): string[] {
    try {
      const ids: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
      return Array.isArray(ids) ? ids.filter(id => typeof id === "string").slice(-256) : [];
    } catch {
      // A damaged receipt list should heal on the next write.
      return [];
    }
  }

  show(tag: string, title: string, body: string, open: () => void, signal: AbortSignal,
       { muted, relatedTags = [], recordTags = [] }: NotificationReceipts = {}) {
    // Only IDs are shared between tabs. Never persist message bodies or task titles.
    const key = this.key + ":seen";
    // The receipt follows its aliases so pruning from the front cannot leave
    // an alias behind after its receipt expires.
    const additions = [...recordTags, tag];
    let stored = false;
    const writeSeen = (ids: string[]) => {
      try {
        window.localStorage.setItem(key, JSON.stringify(ids.slice(-256)));
        return true;
      } catch {
        // Keep local receipts even when the origin has exhausted its quota.
        this.store.error = "saveFailed";
        return false;
      }
    };
    const forget = () => {
      const remove = (ids: string[]) => {
        const index = ids.indexOf(tag);
        if (index === -1) return false;
        const remainingAliases = Math.min(index, recordTags.length);
        ids.splice(index - remainingAliases, remainingAliases + 1);
        return true;
      };
      remove(this.seen);
      if (!stored) return;
      const recent = this.readSeen(key);
      if (remove(recent)) writeSeen(recent);
    };
    const deliver = () => {
      if (signal.aborted || !this.session || this.seen.includes(tag)) return;
      this.refresh();
      if (!this.store.enabled || signal.aborted) return;
      const recent = this.readSeen(key);
      if (recent.includes(tag)) return;
      const duplicate = relatedTags.some(id => this.seen.includes(id) || recent.includes(id));
      if (!muted) {
        // The related receipt already suppresses this event and may still fail.
        if (duplicate || !this.notify(tag, title, body, open, signal, () => this.withReceiptLock(key, forget))) return;
      }
      this.seen = [...this.seen, ...additions].slice(-256);
      stored = writeSeen([...recent, ...additions]);
    };
    this.withReceiptLock(key, deliver);
  }

  private withReceiptLock(key: string, action: () => void) {
    if (window.navigator.locks) void window.navigator.locks.request(key, action).catch(() => action());
    else action();
  }

  private notify(tag: string, title: string, body: string, open: () => void, signal: AbortSignal, onError: () => void) {
    let notification: Notification;
    try {
      notification = new window.Notification(title, { body, tag });
    } catch {
      this.unsupported = true;
      this.refresh();
      return false;
    }
    this.open.add(notification);
    const close = () => {
      this.open.delete(notification);
      notification.onclick = notification.onerror = notification.onclose = null;
      notification.close();
    };
    notification.onclose = close;
    notification.onerror = () => {
      close();
      this.refresh();
      onError();
    };
    notification.onclick = () => {
      try {
        this.refresh();
        if (!signal.aborted && this.store.enabled) {
          window.focus();
          open();
        }
      } finally {
        close();
      }
    };
    return true;
  }

  private closeAll() {
    for (const notification of this.open) {
      notification.onclick = notification.onerror = notification.onclose = null;
      notification.close();
    }
    this.open.clear();
  }

  dispose() {
    this.session?.abort();
    this.session = undefined;
    this.store.preferred = false;
    this.store.enabled = false;
    this.store.requesting = false;
    this.closeAll();
    window.removeEventListener("pageshow", this.resume);
  }
}
