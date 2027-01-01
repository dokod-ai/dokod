/**
 * Tracks whether each tab's currently committed main-frame document was loaded
 * through an active dev proxy rule.
 *
 * The snapshot is updated only on cross-document main-frame navigation commits
 * (`did-navigate`). Removing or expiring a proxy rule later does not rewrite
 * the origin of an already-loaded document. HTTP(S) commits must also be backed
 * by a fresh non-cached main-frame response (`webRequest.onResponseStarted` with
 * `fromCache: false`); HTTP disk cache hits, BFCache/Service-Worker restores,
 * load failures, crashes, discards, scope mismatches, and rules added while the
 * page was loading return `undefined` so callers omit `proxy_active` and let the
 * server fail closed.
 */

interface MainFrameResponse {
  readonly urlKey: string;
  readonly fromCache: boolean;
}

interface PendingNavigation {
  readonly scope: string;
  readonly proxyActive: boolean;
  readonly response?: MainFrameResponse;
}

interface CommittedDocument {
  readonly scope: string;
  readonly proxyActive: boolean;
}

function documentScope(url: string): string {
  if (!url) return "";
  const parsed = URL.parse(url);
  if (!parsed) return "";
  if (parsed.protocol === "chrome-error:") return "";
  if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.origin;
  return url;
}

function responseUrlKey(url: string): string {
  if (!url) return "";
  const parsed = URL.parse(url);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return "";
  return `${parsed.origin}${parsed.pathname}${parsed.search}`;
}

export class DocumentProxyState {
  private readonly pending = new Map<string, PendingNavigation>();
  private readonly committed = new Map<string, CommittedDocument>();
  private readonly isProxiedUrl: (partition: string, url: string) => boolean;

  constructor(isProxiedUrl: (partition: string, url: string) => boolean) {
    this.isProxiedUrl = isProxiedUrl;
  }

  /** Main-frame cross-document navigation started (`did-start-navigation`). */
  onNavigationStart(tabId: string, partition: string, url: string): void {
    this.recordPending(tabId, partition, url);
  }

  /** Main-frame server redirect (`did-redirect-navigation`). */
  onNavigationRedirect(tabId: string, partition: string, url: string): void {
    this.recordPending(tabId, partition, url);
  }

  /** Main-frame HTTP(S) response headers received (`webRequest.onResponseStarted`). */
  onMainFrameResponse(tabId: string, url: string, fromCache: boolean): void {
    const urlKey = responseUrlKey(url);
    if (!urlKey) return;
    const nav = this.pending.get(tabId);
    if (!nav) return;
    this.pending.set(tabId, { ...nav, response: { urlKey, fromCache } });
  }

  /** Main-frame cross-document navigation committed (`did-navigate`). */
  onNavigationCommit(tabId: string, partition: string, url: string): void {
    const nav = this.pending.get(tabId);
    this.pending.delete(tabId);
    const scope = documentScope(url);
    if (!scope) {
      this.committed.delete(tabId);
      return;
    }
    const urlKey = responseUrlKey(url);
    if (urlKey) {
      const response = nav?.response;
      if (!response || response.urlKey !== urlKey || response.fromCache) {
        this.committed.delete(tabId);
        return;
      }
    }
    const proxiedAtStart = nav !== undefined && nav.scope === scope && nav.proxyActive;
    // The rule came while the page was loading: the request may have gone out before or after it.
    if (!proxiedAtStart && this.isProxiedUrl(partition, url)) {
      this.committed.delete(tabId);
      return;
    }
    this.committed.set(tabId, { scope, proxyActive: proxiedAtStart });
  }

  /** Provisional load was aborted (e.g. download or stop); keep the existing document snapshot. */
  onNavigationAborted(tabId: string): void {
    this.pending.delete(tabId);
  }

  /** Provisional load failed; the current document state can no longer be confirmed. */
  onNavigationFailed(tabId: string): void {
    this.pending.delete(tabId);
    this.committed.delete(tabId);
  }

  /** Tab was discarded, crashed, or closed. */
  clear(tabId: string): void {
    this.pending.delete(tabId);
    this.committed.delete(tabId);
  }

  /**
   * Whether the tab's currently loaded main document came through a dev proxy,
   * or `undefined` when it cannot be confirmed for `url`.
   */
  get(tabId: string, url: string): boolean | undefined {
    const record = this.committed.get(tabId);
    if (!record) return undefined;
    const scope = documentScope(url);
    if (!scope || record.scope !== scope) return undefined;
    return record.proxyActive;
  }

  private recordPending(tabId: string, partition: string, url: string): void {
    const scope = documentScope(url);
    if (!scope) {
      this.pending.delete(tabId);
      return;
    }
    this.pending.set(tabId, { scope, proxyActive: this.isProxiedUrl(partition, url) });
  }
}
