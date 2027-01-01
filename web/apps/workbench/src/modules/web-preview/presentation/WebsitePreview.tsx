import { DriveSaveAction } from "../../drive/presentation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import "./webPreview.css";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { PreviewViewportIcon } from "@dokod/ui-system/icons/preview-viewport-icon";
import { isImeKeyboardEvent, preventImeSubmit } from "@dokod/ui-system/utils";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  CopyIcon,
  DashboardIcon,
  EyeIcon,
  LocateCrosshairLinedIcon,
  LockFilledIcon,
  MoreHorizontalIcon,
  OpenLinkLinedIcon,
  RecentLinedIcon,
  RefreshIcon,
  ShieldLinedIcon,
  WebIcon,
} from "@dokod/ui-system/icons/system-icons";
import { CompanionPanelHeader } from "../../../shared/CompanionPanelHeader";
import { warmFileViewerForResource } from "../../../shared/fileViewerCatalog";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { warmWebsiteOrigin } from "../../../shared/websitePreconnect";
import { preloadAttachmentPreviewPanel } from "./sidebarConfigs";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import {
  ICompanionSidebar,
  type CompanionSidebarCatalogEntry,
  type CompanionSidebarScopeKey,
} from "../../companion-sidebar/contract";
import { IWebPreview, type WebsiteSidebarPayload } from "../contract";
import { classifyWebsiteEmbedPolicy } from "../domain/embedPolicy";
import { WebsiteAnnotationTools, WebsitePreviewFrame } from "./WebsiteAnnotations";
import { resolveFileVisual, type FileVisual } from "./fileVisual";

function resolveCatalogItemVisual(item: CompanionSidebarCatalogEntry): FileVisual {
  if (item.kind === "website") {
    return {
      Icon: WebIcon,
      badgeClass: "bg-[color-mix(in_srgb,var(--status-info-strong)_12%,transparent)] text-[var(--status-info-strong)]",
      iconClass: "text-[var(--status-info-strong)]",
    };
  }
  return resolveFileVisual(
    [item.fileName, item.title, item.subtitle],
    item.kind === "image" ? "image/*" : item.mimeType || item.subtitle,
  );
}

type PreviewViewport = "desktop" | "tablet" | "mobile";

function getViewportMeta(
  t: DokodTranslateFn,
): Record<PreviewViewport, { readonly label: string; readonly menuLabel: string; readonly width?: number }> {
  return {
    desktop: {
      label: t("workspaces.preview.viewports.desktopLabel"),
      menuLabel: t("workspaces.preview.viewports.desktopMenu"),
    },
    tablet: {
      label: t("workspaces.preview.viewports.tabletLabel"),
      menuLabel: t("workspaces.preview.viewports.tabletMenu"),
      width: 768,
    },
    mobile: {
      label: t("workspaces.preview.viewports.mobileLabel"),
      menuLabel: t("workspaces.preview.viewports.mobileMenu"),
      width: 390,
    },
  };
}

function normalizePreviewInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:\/\//u.test(trimmed)) return trimmed;
  if (!/\s/u.test(trimmed) && trimmed.includes(".")) return `https://${trimmed}`;
  return trimmed;
}

function WebsiteEmbedBlockedView({
  url,
  host,
  path,
  onShowHome,
  onTryAnyway,
}: {
  url: string;
  host: string;
  path: string;
  onShowHome(): void;
  onTryAnyway(): void;
}) {
  const { t } = useDokodI18n();
  const { copied, copy: copyWithFeedback, reset: resetCopied } = useCopyFeedback({
    copiedLabel: t("workspaces.preview.embedBlocked.copiedTitle"),
  });

  useEffect(() => {
    resetCopied();
  }, [resetCopied, url]);

  const handleCopy = (anchor: HTMLElement | null) => {
    void copyWithFeedback(url, { anchor });
  };

  return (
    <div className="@container dokod-website-stage flex min-h-0 flex-1 overflow-auto p-6">
      <div className="m-auto flex w-full max-w-[360px] flex-col items-center gap-5 text-center">
        <div
          aria-hidden
          className="flex h-[76px] w-[112px] flex-col overflow-hidden rounded-[10px] border border-[var(--border-1)] bg-[color-mix(in_srgb,var(--background-fronted)_72%,transparent)] shadow-xs"
        >
          <div className="flex h-4 shrink-0 items-center gap-1 border-b border-[var(--border-1)] px-2">
            <span className="size-[5px] rounded-full bg-[color-mix(in_srgb,var(--text-tertiary)_35%,transparent)]" />
            <span className="size-[5px] rounded-full bg-[color-mix(in_srgb,var(--text-tertiary)_35%,transparent)]" />
            <span className="size-[5px] rounded-full bg-[color-mix(in_srgb,var(--text-tertiary)_35%,transparent)]" />
            <span className="ml-1 h-[4px] flex-1 rounded-full bg-[color-mix(in_srgb,var(--text-tertiary)_14%,transparent)]" />
          </div>
          <div className="flex flex-1 items-center justify-center p-2">
            <div className="grid size-8 place-items-center rounded-lg border border-dashed border-[var(--border-1)] bg-[color-mix(in_srgb,var(--text-primary)_3%,transparent)] text-[var(--text-tertiary)]">
              <ShieldLinedIcon size={15} />
            </div>
          </div>
        </div>

        <div className="grid gap-1.5">
          <h2 className="m-0 type-body-strong text-[var(--text-primary)]">
            {t("workspaces.preview.embedBlocked.heading")}
          </h2>
          <p className="m-0 type-meta leading-[1.6] text-[var(--text-tertiary)]">
            {t("workspaces.preview.embedBlocked.description", { host })}
          </p>
        </div>

        <div className="flex w-full items-center gap-3 rounded-xl border border-[var(--border-1)] bg-[var(--background-fronted)] px-3.5 py-2.5 text-left">
          <span
            aria-hidden
            className="grid size-8 shrink-0 place-items-center rounded-lg bg-[color-mix(in_srgb,var(--status-info-strong)_12%,transparent)] text-[var(--status-info-strong)]"
          >
            <WebIcon size={15} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate type-small font-medium text-[var(--text-primary)]">
              {host}
            </span>
            {path ? (
              <QuickTooltip label={url}>
                <span className="truncate type-meta text-[var(--text-tertiary)]">
                  {path}
                </span>
              </QuickTooltip>
            ) : null}
          </span>
          <QuickTooltip
            label={
              copied
                ? t("workspaces.preview.embedBlocked.copiedTitle")
                : t("workspaces.preview.embedBlocked.copyLinkTitle")
            }
          >
            <BareIconButton
              size="sm"
              aria-label={t("workspaces.preview.embedBlocked.copyLinkAria")}
              title=""
              className={copied ? "shrink-0 text-[var(--status-success-strong)]" : "shrink-0"}
              onClick={(event) => handleCopy(event.currentTarget)}
            >
              <CopyStateIcon
                copied={copied}
                idleIcon={<CopyIcon aria-hidden size={14} />}
                copiedIcon={<CheckIcon aria-hidden size={14} />}
              />
            </BareIconButton>
          </QuickTooltip>
        </div>

        <div className="flex w-full flex-col items-center gap-2.5">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button asChild size="sm">
              <a href={url} target="_blank" rel="noopener noreferrer">
                <OpenLinkLinedIcon aria-hidden size={14} />
                <span>{t("workspaces.preview.embedBlocked.openInNewTab")}</span>
              </a>
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onShowHome}>
              <DashboardIcon aria-hidden size={14} />
              <span>{t("workspaces.preview.embedBlocked.backHome")}</span>
            </Button>
          </div>
          <button
            type="button"
            onClick={onTryAnyway}
            className="cursor-pointer border-0 bg-transparent px-2 py-1 type-meta text-[var(--text-tertiary)] transition hover:text-[var(--text-secondary)] focus-visible:rounded focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-focus)]"
          >
            {t("workspaces.preview.embedBlocked.tryAnyway")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Sidebar home / recent preview catalog panel when no specific item is open. */
export function WebsitePreviewHomePanel() {
  const { t } = useDokodI18n();
  const sidebar = useService(ICompanionSidebar);
  const { catalog } = useSnapshot(sidebar.store);
  const [catalogCategory, setCatalogCategory] = useState<"all" | "image" | "file" | "website">("all");
  const catalogCounts = useMemo(() => {
    let image = 0;
    let file = 0;
    let website = 0;
    for (const item of catalog) {
      if (item.kind === "image") image += 1;
      else if (item.kind === "file") file += 1;
      else if (item.kind === "website") website += 1;
    }
    return { all: catalog.length, image, file, website };
  }, [catalog]);
  const filteredCatalog = useMemo(
    () =>
      catalogCategory === "all"
        ? catalog
        : catalog.filter((item) => item.kind === catalogCategory),
    [catalog, catalogCategory],
  );
  useEffect(() => {
    if (catalogCategory !== "all" && catalogCounts[catalogCategory] === 0) {
      setCatalogCategory("all");
    }
  }, [catalogCategory, catalogCounts]);

  return (
    <aside aria-label={t("workspaces.preview.sitePreviewAria")} className="dokod-website-preview">
      <CompanionPanelHeader
        ariaLabel={t("workspaces.preview.siteToolbarAria")}
        icon={<EyeIcon size={13} />}
        title={t("workspaces.preview.webPreview")}
      />

      <div className="@container dokod-website-stage flex min-h-0 flex-1 overflow-auto p-6">
        {catalog.length > 0 ? (
          <div className="mx-auto flex w-full max-w-[420px] flex-col gap-3">
            <div className="flex items-center justify-between gap-2 px-0.5 text-left">
              <div className="flex items-center gap-1.5">
                <RecentLinedIcon aria-hidden size={14} className="shrink-0 text-[var(--text-secondary)]" />
                <h2 className="m-0 type-small-strong text-[var(--text-primary)]">
                  {t("workspaces.preview.catalogHeading")}
                </h2>
              </div>
              <span className="type-meta tabular-nums text-[var(--text-tertiary)]">
                {catalogCounts.all}
              </span>
            </div>

            <div
              className="flex flex-wrap items-center gap-1"
              role="tablist"
              aria-label={t("workspaces.preview.catalogHeading")}
            >
              {(
                [
                  { id: "all", label: t("workspaces.preview.catalogFilterAll"), count: catalogCounts.all },
                  { id: "image", label: t("workspaces.preview.catalogFilterImages"), count: catalogCounts.image },
                  { id: "file", label: t("workspaces.preview.catalogFilterFiles"), count: catalogCounts.file },
                  { id: "website", label: t("workspaces.preview.catalogFilterLinks"), count: catalogCounts.website },
                ] as const
              )
                .filter((tab) => tab.id === "all" || tab.count > 0)
                .map((tab) => {
                  const active = catalogCategory === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setCatalogCategory(tab.id)}
                      className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 type-meta transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-focus)] ${
                        active
                          ? "border-[color-mix(in_srgb,var(--brand-ink)_36%,transparent)] bg-[color-mix(in_srgb,var(--brand-ink)_10%,transparent)] font-medium text-[var(--brand-ink)]"
                          : "border-[var(--border-1)] bg-[var(--background-fronted)] text-[var(--text-secondary)] hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className="tabular-nums opacity-75">{tab.count}</span>
                    </button>
                  );
                })}
            </div>

            <div
              className="flex flex-col gap-2"
              role="list"
              aria-label={t("workspaces.preview.catalogHeading")}
            >
              {filteredCatalog.map((item) => {
                const { Icon, badgeClass } = resolveCatalogItemVisual(item);
                const websiteSubtitle =
                  item.kind === "website" && item.subtitle && item.subtitle !== item.title
                    ? item.subtitle
                    : item.kind !== "website" && item.subtitle && item.subtitle !== item.title
                      ? item.subtitle
                      : "";
                const warmItem = () => {
                  if (item.kind === "website") {
                    warmWebsiteOrigin(normalizePreviewInput(item.subtitle || item.title));
                  } else {
                    preloadAttachmentPreviewPanel();
                    warmFileViewerForResource(item.fileName ?? item.title, item.mimeType);
                  }
                };
                return (
                  <div
                    key={item.key}
                    role="listitem"
                    className="group flex w-full items-center gap-1.5 rounded-xl border border-[var(--border-1)] bg-[var(--background-fronted)] p-1.5 transition-[background-color,border-color] duration-[var(--duration-press)] ease-[var(--ease-detent)] hover:border-[color-mix(in_srgb,var(--text-primary)_18%,var(--border-1))] hover:bg-[var(--background-soft)]"
                  >
                    <button
                      type="button"
                      onPointerEnter={warmItem}
                      onFocus={warmItem}
                      onClick={() => sidebar.openCatalogItem(item.key)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-2 py-1 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-focus)]"
                    >
                      {item.kind === "image" && item.imageUrl ? (
                        <span className="size-9 shrink-0 overflow-hidden rounded-lg border border-[var(--border-1)] bg-[var(--background-soft)]">
                          <img
                            src={item.imageUrl}
                            alt=""
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="size-full object-cover"
                          />
                        </span>
                      ) : (
                        <span
                          aria-hidden
                          className={`grid size-8 shrink-0 place-items-center rounded-lg ${badgeClass}`}
                        >
                          <Icon size={15} />
                        </span>
                      )}
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate type-small font-medium text-[var(--text-primary)]">
                          {item.title}
                        </span>
                        {websiteSubtitle ? (
                          <span className="truncate type-meta text-[var(--text-tertiary)]">
                            {websiteSubtitle}
                          </span>
                        ) : null}
                      </span>
                      <ArrowRightIcon
                        aria-hidden
                        size={14}
                        className="shrink-0 text-[var(--text-tertiary)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--text-secondary)]"
                      />
                    </button>
                    {item.attachmentId ? <DriveSaveAction input={{ kind: "attachment", id: item.attachmentId }} />
                      : item.imageUrl && /^https?:/i.test(item.imageUrl)
                        ? <DriveSaveAction input={{ kind: "external", url: item.imageUrl, name: item.fileName || item.title }} /> : null}
                    {item.canLocate ? (
                      <QuickTooltip label={t("workspaces.preview.catalogLocateInChat")}>
                        <BareIconButton
                          size="sm"
                          aria-label={t("workspaces.preview.catalogLocateInChat")}
                          title=""
                          onClick={(event) => {
                            event.stopPropagation();
                            sidebar.locateCatalogItem(item.key);
                          }}
                          className="shrink-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                        >
                          <LocateCrosshairLinedIcon aria-hidden size={14} />
                        </BareIconButton>
                      </QuickTooltip>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="m-auto flex w-full max-w-[300px] flex-col items-center gap-4 text-center">
            <div
              aria-hidden
              className="flex h-[76px] w-[112px] flex-col overflow-hidden rounded-[10px] border border-[var(--border-1)] bg-[color-mix(in_srgb,var(--background-fronted)_72%,transparent)] shadow-xs"
            >
              <div className="flex h-4 shrink-0 items-center gap-1 border-b border-[var(--border-1)] px-2">
                <span className="size-[5px] rounded-full bg-[color-mix(in_srgb,var(--text-tertiary)_35%,transparent)]" />
                <span className="size-[5px] rounded-full bg-[color-mix(in_srgb,var(--text-tertiary)_35%,transparent)]" />
                <span className="size-[5px] rounded-full bg-[color-mix(in_srgb,var(--text-tertiary)_35%,transparent)]" />
              </div>
              <div className="flex flex-1 flex-col gap-1.5 p-2">
                <div className="h-[26px] rounded border border-dashed border-[var(--border-1)] bg-[color-mix(in_srgb,var(--text-primary)_3%,transparent)]" />
                <div className="h-1 w-[70%] rounded-full bg-[color-mix(in_srgb,var(--text-tertiary)_20%,transparent)]" />
                <div className="h-1 w-[46%] rounded-full bg-[color-mix(in_srgb,var(--text-tertiary)_14%,transparent)]" />
              </div>
            </div>

            <div className="grid gap-1">
              <h2 className="m-0 type-body-strong text-[var(--text-primary)]">
                {t("workspaces.preview.emptyHeading")}
              </h2>
              <p className="m-0 type-meta leading-[1.6] text-[var(--text-tertiary)]">
                {t("workspaces.preview.emptyDescription")}
              </p>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}

/** Ordinary workbench content: the host supplies sibling geometry, never a modal. */
export function WebsitePreviewPanel({
  scopeKey,
  payload,
  visible = true,
  canGoBack,
  onShowHome,
  onBack,
}: {
  scopeKey: CompanionSidebarScopeKey;
  payload: WebsiteSidebarPayload;
  visible?: boolean;
  canGoBack: boolean;
  onShowHome(): void;
  onBack(): void;
}) {
  const { t } = useDokodI18n();
  const service = useService(IWebPreview);
  const [viewport, setViewport] = useState<PreviewViewport>("desktop");
  const [address, setAddress] = useState(payload.url);
  const [addressFocused, setAddressFocused] = useState(false);
  const [error, setError] = useState("");
  const [forceEmbedUrl, setForceEmbedUrl] = useState("");
  const { copy: copyMenuUrl, reset: resetMenuCopied } = useCopyFeedback({
    copiedLabel: t("workspaces.preview.embedBlocked.copiedTitle"),
  });
  useEffect(() => {
    setForceEmbedUrl("");
    resetMenuCopied();
  }, [payload.url, resetMenuCopied]);
  // A kept panel shown again starts from the page it shows, not from an abandoned entry.
  useEffect(() => {
    if (!visible) return;
    setAddress(payload.url);
    setError("");
  }, [payload.url, visible]);

  const handleCopyUrl = () => {
    if (!payload.url) return;
    void copyMenuUrl(payload.url, { playSound: true });
  };

  const annotationContext = payload.annotationContext ?? null;
  const embedPolicy = payload.url ? classifyWebsiteEmbedPolicy(payload.url) : null;
  const showEmbedBlocked = Boolean(embedPolicy?.blocked && forceEmbedUrl !== payload.url);
  const title = embedPolicy?.host || t("workspaces.preview.webPreview");
  const viewportMeta = getViewportMeta(t);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const candidate = normalizePreviewInput(address);
    const problem = service.open(candidate, scopeKey, { annotationContext });
    setError(problem ?? "");
  };

  const deviceWidth = viewportMeta[viewport].width;
  // Going back reaches an entry from before a reload; its page is the reloaded one.
  const frameVersion = service.frameVersion(scopeKey, payload);

  return (
    <aside aria-label={t("workspaces.preview.sitePreviewAria")} className="dokod-website-preview">
      <header
        className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--background)] px-3"
        role="toolbar"
        aria-label={t("workspaces.preview.siteToolbarAria")}
      >
        {canGoBack ? (
          <QuickTooltip label={t("workspaces.preview.backPreviousTitle")}>
            <BareIconButton
              aria-label={t("workspaces.preview.backPreviousAria")}
              title=""
              className="shrink-0"
              onClick={onBack}
            >
              <ArrowLeftIcon aria-hidden size={15} />
            </BareIconButton>
          </QuickTooltip>
        ) : null}

        <form
          className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-full border border-[var(--border-1)] bg-[var(--background-soft)] pr-1 pl-2.5 transition focus-within:border-[var(--border-focus)] focus-within:bg-[var(--background)] hover:border-[color-mix(in_srgb,var(--text-primary)_18%,var(--border-1))]"
          onKeyDown={preventImeSubmit}
          onSubmit={handleSubmit}
        >
          <LockFilledIcon
            aria-hidden
            size={12}
            className="shrink-0 text-[var(--status-success-strong)]"
          />
          <OverflowTooltip label={payload.url} disabled={addressFocused}>
            <input
              data-slot="website-preview-address"
              aria-label={t("workspaces.preview.addressAria")}
              type="text"
              inputMode="url"
              value={address}
              onFocus={(event) => {
                setAddressFocused(true);
                event.currentTarget.select();
              }}
              onBlur={() => setAddressFocused(false)}
              onKeyDown={(event) => {
                if (isImeKeyboardEvent(event)) return;
                if (event.key === "Escape") {
                  event.preventDefault();
                  setAddress(payload.url);
                  setError("");
                  event.currentTarget.blur();
                }
              }}
              onChange={(event) => {
                setAddress(event.target.value);
                setError("");
              }}
              placeholder={t("workspaces.preview.addressPlaceholder")}
              className="block w-full min-w-0 truncate border-0 bg-transparent p-0 type-meta text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
            />
          </OverflowTooltip>
          <QuickTooltip label={t("workspaces.preview.reloadTitle")}>
            <BareIconButton
              size="sm"
              className="size-6 shrink-0 rounded-full"
              aria-label={t("workspaces.preview.reloadSiteAria")}
              title=""
              onClick={() => void service.reload()}
            >
              <RefreshIcon aria-hidden size={13} />
            </BareIconButton>
          </QuickTooltip>
        </form>

        <div className="flex shrink-0 items-center gap-0.5">
          {!showEmbedBlocked && annotationContext ? <WebsiteAnnotationTools context={annotationContext} /> : null}
          <DropdownMenu modal={false}>
            <QuickTooltip label={t("common.actions.more")}>
              <DropdownMenuTrigger asChild>
                <BareIconButton
                  aria-label={t("common.actions.more")}
                  title=""
                >
                  <MoreHorizontalIcon aria-hidden size={15} />
                </BareIconButton>
              </DropdownMenuTrigger>
            </QuickTooltip>
            <DropdownMenuContent align="end" mobilePresentation="anchored" className="w-max min-w-[180px] p-1">
              {!showEmbedBlocked ? (
                <>
                  <DropdownMenuRadioGroup
                    value={viewport}
                    onValueChange={(next) => setViewport(next as PreviewViewport)}
                  >
                    {(["desktop", "tablet", "mobile"] as const).map((value) => (
                      <DropdownMenuRadioItem key={value} value={value}>
                        <PreviewViewportIcon variant={value} size={15} className="shrink-0" />
                        <span className="flex-1 whitespace-nowrap">{viewportMeta[value].menuLabel}</span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                </>
              ) : null}
              <DropdownMenuItem disabled={!payload.url} onSelect={handleCopyUrl}>
                <CopyIcon aria-hidden size={14} />
                <span>{t("workspaces.preview.embedBlocked.copyLinkTitle")}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!payload.url}
                onSelect={() => window.open(payload.url, "_blank", "noopener,noreferrer")}
              >
                <OpenLinkLinedIcon aria-hidden size={14} />
                <span>{t("workspaces.preview.openExternalTitle")}</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onShowHome}>
                <DashboardIcon aria-hidden size={14} />
                <span>{t("workspaces.preview.embedBlocked.backHome")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {error ? (
        <p
          role="alert"
          className="m-0 shrink-0 border-b border-[var(--border-1)] bg-[color-mix(in_srgb,var(--status-danger-strong)_8%,var(--background))] px-3 py-1.5 type-meta text-[var(--state-danger)]"
        >
          {error}
        </p>
      ) : null}

      {showEmbedBlocked && embedPolicy ? (
        <WebsiteEmbedBlockedView
          url={payload.url}
          host={embedPolicy.host}
          path={embedPolicy.path}
          onShowHome={onShowHome}
          onTryAnyway={() => setForceEmbedUrl(payload.url)}
        />
      ) : (
        <div
          className={`dokod-website-stage relative flex min-h-0 flex-1 flex-col overflow-auto ${
            deviceWidth ? "items-center gap-2.5 px-4 pt-3 pb-5" : ""
          }`}
        >
          {deviceWidth ? (
            <div className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-1)] bg-[var(--background-fronted)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)] shadow-xs">
              <PreviewViewportIcon aria-hidden variant={viewport} size={12} />
              <span>{viewportMeta[viewport].label}</span>
            </div>
          ) : null}
          <div
            className={`mx-auto flex min-h-0 flex-1 shrink-0 flex-col bg-[var(--background-fronted)] transition-[width] duration-200 ${
              deviceWidth
                ? "overflow-hidden rounded-2xl border border-[var(--border-1)] shadow-xl"
                : "h-full w-full"
            }`}
            style={deviceWidth ? { width: deviceWidth } : undefined}
          >
            <WebsitePreviewFrame
              key={frameVersion}
              url={payload.url}
              title={title}
              frameVersion={frameVersion}
              logicalUrl={payload.logicalUrl}
              context={annotationContext}
              visible={visible}
              onReload={() => void service.reload()}
            />
          </div>
        </div>
      )}
    </aside>
  );
}
