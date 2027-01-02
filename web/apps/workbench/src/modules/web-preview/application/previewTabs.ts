import { proxy } from "valtio/vanilla";
import { IMAGE_URL_SIDEBAR_KIND, NEW_TAB_SIDEBAR_KIND, previewTabKey, type NewTabDestination, type PreviewTab, type PreviewTabFacts, type PreviewTabsSnapshot } from "../contract.ts";

type TabStorage = Pick<Storage, "getItem" | "setItem">;

/** Conversations whose tabs are remembered; opening something in another one drops the oldest. */
const MAX_SCOPES = 30;

/**
 * The files and pages the user opened, per sidebar scope. Those of a conversation outlive a page
 * load. A tab is only the address of its content, so tabs that are not on screen cost nothing.
 */
export class PreviewTabs {
  readonly store = proxy<PreviewTabsSnapshot>({ scopes: {}, verifiedMacPaths: {}, browserOpenedAt: {} });

  constructor(
    private readonly storage: TabStorage | null,
    private readonly storageKey: string,
  ) {
    this.store.scopes = this.read();
  }

  list(scopeKey: string): readonly PreviewTab[] {
    return this.store.scopes[scopeKey]?.tabs ?? [];
  }

  find(scopeKey: string, key: string): PreviewTab | null {
    return this.list(scopeKey).find((tab) => previewTabKey(tab) === key) ?? null;
  }

  /** The tab that was last on screen. */
  selected(scopeKey: string): PreviewTab | null {
    const scope = this.store.scopes[scopeKey];
    return scope ? (this.find(scopeKey, scope.selected) ?? scope.tabs.at(-1) ?? null) : null;
  }

  /** Adds an opened tab, or selects the one that is there already. */
  record(scopeKey: string, tab: PreviewTab, destination?: NewTabDestination): void {
    const key = previewTabKey(tab);
    const tabs = [...this.list(scopeKey)];
    const blankIndex = destination?.blankKey
      ? tabs.findIndex((item) => item.kind === NEW_TAB_SIDEBAR_KIND && previewTabKey(item) === destination.blankKey)
      : -1;
    if (blankIndex >= 0) tabs.splice(blankIndex, 1);
    const index = tabs.findIndex((item) => previewTabKey(item) === key);
    const openedAtMs = Date.now();
    if (index < 0) {
      tabs.splice(blankIndex < 0 ? tabs.length : blankIndex, 0, {
        ...tab, openedAtMs, afterBrowser: destination?.afterBrowser ?? tab.afterBrowser,
      });
    } else {
      // A link in the conversation may not know the name that the file itself told before.
      const { name, mimeType, title, afterBrowser } = tabs[index]!;
      tabs[index] = { ...tab, name: name || tab.name, mimeType: mimeType || tab.mimeType, title, afterBrowser, openedAtMs };
    }
    // Written last, so the oldest scope is the first one.
    delete this.store.scopes[scopeKey];
    this.store.scopes[scopeKey] = { tabs, selected: key };
    const [oldest, ...others] = Object.keys(this.store.scopes);
    if (oldest && others.length >= MAX_SCOPES) delete this.store.scopes[oldest];
    this.write();
  }

  /** What the content turned out to be once it was read. */
  describe(scopeKey: string, key: string, facts: PreviewTabFacts): void {
    const scope = this.store.scopes[scopeKey];
    const index = scope?.tabs.findIndex((tab) => previewTabKey(tab) === key) ?? -1;
    if (!scope || index < 0) return;
    const tab = scope.tabs[index]!;
    if (tab.name === facts.name && tab.mimeType === facts.mimeType && tab.title === facts.title) return;
    scope.tabs[index] = { ...tab, ...facts };
    this.write();
  }

  /** Records an in-memory verified Mac absolute path for an attachment (never persisted to storage). */
  setVerifiedMacPath(attachmentId: string, path: string | null): void {
    if (!attachmentId) return;
    if (path) {
      if (this.store.verifiedMacPaths[attachmentId] !== path) {
        this.store.verifiedMacPaths[attachmentId] = path;
      }
    } else if (attachmentId in this.store.verifiedMacPaths) {
      delete this.store.verifiedMacPaths[attachmentId];
    }
  }

  /** Removes a tab and returns the one next to it. */
  remove(scopeKey: string, key: string): PreviewTab | null {
    const scope = this.store.scopes[scopeKey];
    const index = scope?.tabs.findIndex((tab) => previewTabKey(tab) === key) ?? -1;
    if (!scope || index < 0) return null;
    const tabs = scope.tabs.filter((_, position) => position !== index);
    const next = tabs[index] ?? tabs[index - 1] ?? null;
    if (!next) delete this.store.scopes[scopeKey];
    else {
      this.store.scopes[scopeKey] = {
        tabs,
        selected: scope.selected === key ? previewTabKey(next) : scope.selected,
      };
    }
    this.write();
    return next;
  }

  private read(): PreviewTabsSnapshot["scopes"] {
    try {
      const saved = JSON.parse(this.storage?.getItem(this.storageKey) ?? "null") as PreviewTabsSnapshot["scopes"] | null;
      const scopes: PreviewTabsSnapshot["scopes"] = {};
      for (const [scopeKey, scope] of Object.entries(saved ?? {})) {
        const tabs = (Array.isArray(scope?.tabs) ? scope.tabs : []).filter(
          (tab) => typeof tab?.id === "string" && typeof tab.kind === "string" && typeof tab.name === "string",
        );
        if (tabs.length > 0) scopes[scopeKey] = { tabs, selected: String(scope.selected ?? "") };
      }
      return scopes;
    } catch {
      return {};
    }
  }

  private write(): void {
    try {
      const saved = Object.entries(this.store.scopes)
        .filter(([scopeKey]) => scopeKey.startsWith("assistant:"))
        .map(([key, scope]) => {
          const tabs = scope.tabs.filter((tab) => tab.kind !== NEW_TAB_SIDEBAR_KIND && tab.kind !== IMAGE_URL_SIDEBAR_KIND);
          const selected = tabs.some((tab) => previewTabKey(tab) === scope.selected) ? scope.selected : "";
          return [key, { tabs, selected }];
        });
      this.storage?.setItem(this.storageKey, JSON.stringify(Object.fromEntries(saved)));
    } catch {
      // Without storage the tabs last until the page is loaded again.
    }
  }
}
