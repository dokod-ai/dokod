import { useState } from "react";
import { useService } from "@dokod/infra/di";
import { toast } from "@dokod/ui-system/components/sonner";
import { WebIcon } from "@dokod/ui-system/icons/system-icons";
import { useSnapshot } from "valtio";
import { useDokodI18n } from "../../../i18n";
import { getDesktopBrowserMonitorStore } from "../../browser/application/desktopBrowserMonitor";
import { openBrowserTab, openCloudBrowserLink } from "../../browser/application/openPanel";
import { stripTabKey } from "../../browser/application/stripTabOrder";
import { desktopBrowserTabLabel, isBlankUserTab } from "../../browser/application/tabs";
import { DESKTOP_BROWSER_SIDEBAR_KIND, desktopBrowserBridge, type DesktopBrowserTabSummary } from "../../browser/contract";
import { ICompanionSidebar, type CompanionSidebarCatalogEntry } from "../../companion-sidebar/contract";
import { isPreviewImageResource } from "../../drive/contract";
import { IWebPreview, NEW_TAB_SIDEBAR_KIND, WEBSITE_SIDEBAR_KIND, previewTabKey, previewTabKeyOf } from "../contract";
import { HtmlFileIcon } from "./HtmlFileIcon";
import { isHtmlFileVisual, resolveFileVisual } from "./fileVisual";

export function normalizePreviewInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:\/\//u.test(trimmed)) return trimmed;
  if (!/\s/u.test(trimmed) && trimmed.includes(".")) return `https://${trimmed}`;
  return trimmed;
}

function normalizedUrl(raw: string): string {
  const candidate = normalizePreviewInput(raw);
  return URL.canParse(candidate) ? new URL(candidate).href : candidate;
}

/** A local blank already has a native tab. A web blank has a slot in the preview list. */
export function useNewTabPage(browserTabs: readonly DesktopBrowserTabSummary[], localBlank?: string) {
  const { t } = useDokodI18n();
  const previews = useService(IWebPreview);
  const sidebar = useService(ICompanionSidebar);
  const bridge = desktopBrowserBridge();
  const fill = (open: () => void) => {
    const { scopeKey, content } = sidebar.store;
    if (!scopeKey) return;
    if (!localBlank && content?.kind !== NEW_TAB_SIDEBAR_KIND) return;
    const blankKey = localBlank ? undefined : previewTabKeyOf(content);
    const index = browserTabs.findIndex((tab) => tab.tabId === localBlank);
    const previous = browserTabs[index - 1];
    const afterBrowser = !localBlank ? "end" : previous ? stripTabKey(previous) : "start";
    previews.fillTab({ blankKey, afterBrowser }, open);
    // The new panel has to be on screen before removing the blank. Invalid input leaves it intact.
    if (sidebar.store.content === content) return;
    if (localBlank) void bridge?.closeTab?.(localBlank);
    else if (blankKey) previews.closeTab(scopeKey, blankKey);
  };

  const switchToOpenPage = (raw: string) => {
    const { scopeKey } = sidebar.store;
    if (!scopeKey) return false;
    const url = normalizedUrl(raw);
    const blank = sidebar.store.content;
    if (openCloudBrowserLink(url, (content) => {
      // The user may have navigated away while the shell connected to the proxy.
      if (!sidebar.isOpenFor(scopeKey) || sidebar.store.content !== blank) return false;
      if (localBlank && content.kind === DESKTOP_BROWSER_SIDEBAR_KIND) {
        const tab = getDesktopBrowserMonitorStore().snapshot?.tabs.find((tab) => tab.tabId === localBlank);
        if (!isBlankUserTab(tab)) return false;
      }
      fill(() => sidebar.open(scopeKey, content));
      return true;
    })) return true;
    const browser = browserTabs.find((tab) =>
      !tab.isEphemeral && /^https?:\/\//i.test(tab.url) && normalizedUrl(tab.url) === url,
    );
    if (browser) {
      fill(() => openBrowserTab(sidebar, scopeKey, browser));
      return true;
    }
    const key = previewTabKey({ kind: WEBSITE_SIDEBAR_KIND, id: url });
    if (!previews.tabs.scopes[scopeKey]?.tabs.some((tab) => previewTabKey(tab) === key)) return false;
    fill(() => previews.openTab(scopeKey, key));
    return true;
  };

  const openAddress = (raw: string): string | null => {
    const { scopeKey } = sidebar.store;
    if (!scopeKey || switchToOpenPage(raw)) return null;
    let error: string | null = null;
    fill(() => { error = previews.open(normalizedUrl(raw), scopeKey); });
    return error;
  };

  const openItem = (item: CompanionSidebarCatalogEntry) => {
    const { scopeKey } = sidebar.store;
    if (!scopeKey) return;
    if (item.kind === "website") {
      if (switchToOpenPage(item.subtitle)) return;
      if (localBlank && bridge) {
        void bridge.navigate(item.subtitle).catch(() => false).then((opened) => {
          if (!opened) toast.error(t("workspaces.preview.service.invalidHttpsUrl"));
        });
        return;
      }
    }
    const tab = previews.tabs.scopes[scopeKey]?.tabs.find((entry) => previewTabKey(entry) === item.key);
    fill(() => {
      if (tab) previews.openTab(scopeKey, item.key);
      else sidebar.openCatalogItem(item.key);
    });
  };

  return {
    switchToOpenPage,
    openAddress,
    recent: <RecentTabs key={localBlank} browserTabs={browserTabs} openItem={openItem} />,
  };
}

function RecentTabs({ browserTabs, openItem }: {
  readonly browserTabs: readonly DesktopBrowserTabSummary[];
  readonly openItem: (item: CompanionSidebarCatalogEntry) => void;
}) {
  const { t } = useDokodI18n();
  const { scopeKey, catalog } = useSnapshot(useService(ICompanionSidebar).store);
  const { scopes, browserOpenedAt } = useSnapshot(useService(IWebPreview).tabs);
  const [category, setCategory] = useState("all");
  const items = new Map<string, CompanionSidebarCatalogEntry>();
  for (const item of catalog) {
    const key = item.kind === "website" ? normalizedUrl(item.subtitle) : item.key;
    items.set(key, item);
  }
  const tabs = scopeKey ? scopes[scopeKey]?.tabs : undefined;
  for (const tab of tabs ?? []) {
    if (tab.kind === NEW_TAB_SIDEBAR_KIND) continue;
    const website = tab.kind === WEBSITE_SIDEBAR_KIND;
    const image = isPreviewImageResource(tab.name, tab.mimeType);
    const key = website ? tab.id : previewTabKey(tab);
    const source = items.get(key);
    const title = website
      ? new URL(tab.id).host
      : image
        ? t("common.chat.markdown.imageFallback")
        : tab.title || tab.name || t("workspaces.preview.attachmentFallbackName");
    items.set(key, {
      key: previewTabKey(tab),
      title,
      subtitle: website ? tab.id : tab.name,
      ...source,
      kind: website ? "website" : image ? "image" : "file",
      fileName: tab.name || source?.fileName,
      mimeType: tab.mimeType || source?.mimeType,
      createdAtMs: Math.max(tab.openedAtMs ?? 0, source?.createdAtMs ?? 0),
    });
  }
  for (const tab of browserTabs) {
    if (tab.isEphemeral || !/^https?:\/\//i.test(tab.url)) continue;
    const key = stripTabKey(tab);
    const address = normalizedUrl(tab.url);
    const source = items.get(address);
    const time = browserOpenedAt[key] ?? (tab.humanControlSince ? Date.parse(tab.humanControlSince) : 0);
    items.set(address, {
      key, kind: "website", title: desktopBrowserTabLabel(tab, tab.url), subtitle: tab.url,
      ...source,
      createdAtMs: Math.max(time || 0, source?.createdAtMs ?? 0),
    });
  }
  const recent = [...items.values()].sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
  if (!recent.length) {
    return <p className="m-0 w-full flex-1 p-6 text-center type-meta text-[var(--text-tertiary)]">{t("workspaces.preview.emptyDescription")}</p>;
  }
  const filters = [
    ["all", t("workspaces.preview.catalogFilterAll")],
    ["website", t("workspaces.preview.catalogFilterLinks")],
    ["file", t("workspaces.preview.catalogFilterFiles")],
    ["image", t("workspaces.preview.catalogFilterImages")],
  ] as const;
  const available = filters.filter(([id]) => id === "all" || recent.some((item) => item.kind === id));
  const showFilters = recent.length > 10 && available.length > 2;
  const active = showFilters && available.some(([id]) => id === category) ? category : "all";

  return (
    <div className="min-h-0 w-full flex-1 overflow-auto overscroll-contain bg-[var(--background)] px-4 py-5">
      <div className="mx-auto flex w-full max-w-[540px] flex-col gap-2">
        <h2 className="m-0 px-3 text-left type-small-strong text-[var(--text-primary)]">
          {t("workspaces.preview.catalogHeading")}
        </h2>
        {showFilters ? (
          <div className="flex flex-wrap gap-1 px-2">
            {available.map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={active === id}
                onClick={() => setCategory(id)}
                className="h-7 cursor-pointer rounded-full px-2.5 type-meta text-[var(--text-secondary)] hover:bg-[var(--transparency-hover)] aria-pressed:bg-[var(--surface-selection-subtle)] aria-pressed:text-[var(--brand-ink)]"
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
        <ul className="m-0 list-none p-0">
          {recent.filter((item) => active === "all" || item.kind === active).map((item) => {
            const names = [item.fileName || item.title];
            const { Icon, iconClass } = resolveFileVisual(names, item.kind === "image" ? "image/*" : item.mimeType);
            const detail = item.subtitle !== item.title ? item.subtitle : "";
            return (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={() => openItem(item)}
                  className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-[var(--transparency-hover)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-focus)]"
                >
                  {item.kind === "website" ? (
                    <WebIcon aria-hidden size={17} className="shrink-0 text-[var(--status-info-strong)]" />
                  ) : isHtmlFileVisual(names, item.mimeType) ? (
                    <HtmlFileIcon aria-hidden size={17} className="shrink-0" />
                  ) : (
                    <Icon aria-hidden size={17} className={`shrink-0 ${iconClass}`} />
                  )}
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate type-small font-medium text-[var(--text-primary)]">{item.title}</span>
                    {detail ? <span className="truncate type-meta text-[var(--text-tertiary)]">{detail}</span> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
