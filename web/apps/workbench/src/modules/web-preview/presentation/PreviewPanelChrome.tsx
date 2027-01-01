import type { ComponentProps, ReactNode } from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import {
  ArrowLeftIcon,
  CloseIcon,
  DownloadIcon,
  MoreHorizontalIcon,
  OpenLinkLinedIcon,
  RefreshIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { HtmlFileIcon } from "./HtmlFileIcon";
import { resolveFileVisual } from "./fileVisual";

export const PRESSED_TOOL_CLASS =
  "rounded-full bg-[var(--nav-active-bg)] text-[var(--text-primary-strong)] hover:bg-[var(--nav-active-bg)]";

export function PreviewToolButton({
  label,
  tooltip = label,
  ...props
}: { label: string; tooltip?: string } & Omit<ComponentProps<typeof BareIconButton>, "title" | "aria-label">) {
  return (
    <QuickTooltip label={tooltip}>
      <BareIconButton aria-label={label} title="" {...props} />
    </QuickTooltip>
  );
}

function PreviewHeaderActions({
  downloading,
  tools,
  menu,
}: {
  downloading: boolean;
  tools?: ReactNode;
  menu: ReactNode;
}) {
  const { t } = useDokodI18n();
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {tools}
      {menu ? (
        <DropdownMenu modal={false}>
          <QuickTooltip label={t("common.actions.more")}>
            <DropdownMenuTrigger asChild>
              <BareIconButton aria-label={t("common.actions.more")} title="" aria-busy={downloading || undefined}>
                {downloading ? <Spinner size={15} /> : <MoreHorizontalIcon aria-hidden size={15} />}
              </BareIconButton>
            </DropdownMenuTrigger>
          </QuickTooltip>
          <DropdownMenuContent
            align="end"
            mobilePresentation="anchored"
            className="w-max min-w-[180px] p-1"
          >
            {menu}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

/** Browser-style toolbar for HTML files rendered as pages, matching browser tabs in height and layout. */
export function HtmlPreviewHeader({
  title,
  meta,
  toolbarLabel,
  downloading,
  tools,
  menu,
  backTitle,
  onBack,
  onReload,
}: {
  title: string;
  meta: string;
  toolbarLabel: string;
  downloading: boolean;
  tools?: ReactNode;
  menu: ReactNode;
  backTitle?: string;
  onBack?(): void;
  onReload?(): void;
}) {
  const { t } = useDokodI18n();
  const backLabel = backTitle ? `${t("workspaces.preview.backPreviousTitle")} ${backTitle}` : "";
  return (
    <header
      className="dokod-desktop-browser-toolbar relative flex h-10 shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--background)] px-3"
      role="toolbar"
      aria-label={toolbarLabel}
    >
      {onBack ? (
        <PreviewToolButton
          label={backLabel || t("workspaces.preview.backPreviousAria")}
          tooltip={backLabel || t("workspaces.preview.backPreviousTitle")}
          className="shrink-0"
          onClick={onBack}
        >
          <ArrowLeftIcon aria-hidden size={15} />
        </PreviewToolButton>
      ) : null}
      <div className="@container flex h-7 min-w-0 flex-1 cursor-default select-none items-center gap-1.5 rounded-[var(--radius-control)] border border-transparent bg-[var(--background-soft)] pr-1 pl-2.5">
        <HtmlFileIcon aria-hidden size={14} className="shrink-0" />
        <OverflowTooltip label={title}>
          <span
            data-slot="html-preview-address"
            className="min-w-0 flex-1 truncate type-meta text-[var(--text-tertiary)]"
          >
            {title}
          </span>
        </OverflowTooltip>
        {meta ? (
          <OverflowTooltip label={meta}>
            <span className="max-w-[120px] shrink-0 truncate whitespace-nowrap text-[11px] tabular-nums text-[var(--text-tertiary)] @max-[240px]:hidden">
              {meta}
            </span>
          </OverflowTooltip>
        ) : null}
        <QuickTooltip label={t("workspaces.preview.attachment.reload")}>
          <BareIconButton
            size="sm"
            className="size-6 shrink-0 rounded-full"
            aria-label={t("workspaces.preview.attachment.reload")}
            title=""
            disabled={!onReload}
            onClick={onReload}
          >
            <RefreshIcon aria-hidden size={13} />
          </BareIconButton>
        </QuickTooltip>
      </div>
      <PreviewHeaderActions downloading={downloading} tools={tools} menu={menu} />
    </header>
  );
}

/** The title bar every saved file shares: what the file is, then its tools and its menu. */
export function PreviewPanelHeader({
  title,
  name,
  mimeType,
  meta,
  toolbarLabel,
  downloading,
  tools,
  menu,
  backTitle,
  onBack,
  onReload,
}: {
  title: string;
  name: string;
  mimeType?: string;
  meta: string;
  toolbarLabel: string;
  /** Shown on the menu, which has closed by the time the download it started is under way. */
  downloading: boolean;
  /** Tools of this kind of file, before the menu. */
  tools?: ReactNode;
  /** Menu items; `null` hides the menu. */
  menu: ReactNode;
  /** Name of what the back arrow returns to, when it has one. */
  backTitle?: string;
  onBack?(): void;
  onReload?(): void;
}) {
  const { t } = useDokodI18n();
  const { Icon, badgeClass } = resolveFileVisual([name], mimeType);
  const backLabel = backTitle ? `${t("workspaces.preview.backPreviousTitle")} ${backTitle}` : "";
  return (
    <div className="@container shrink-0">
      <header
        className="flex h-12 items-center justify-between gap-2 border-b border-[var(--border-1)] bg-[var(--background)] px-3"
        role="toolbar"
        aria-label={toolbarLabel}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          {onBack ? (
            <PreviewToolButton
              label={backLabel || t("workspaces.preview.backPreviousAria")}
              tooltip={backLabel || t("workspaces.preview.backPreviousTitle")}
              className="shrink-0"
              onClick={onBack}
            >
              <ArrowLeftIcon aria-hidden size={15} />
            </PreviewToolButton>
          ) : null}
          <span
            aria-hidden
            className={`hidden size-6 shrink-0 place-items-center rounded-md @md:grid ${badgeClass}`}
          >
            <Icon size={13} />
          </span>
          <OverflowTooltip label={title}>
            <span className="min-w-0 truncate type-small-strong text-[var(--text-primary)]">
              {title}
            </span>
          </OverflowTooltip>
          {meta ? (
            <OverflowTooltip label={meta}>
              <span className="hidden min-w-0 max-w-[min(140px,40%)] shrink-0 truncate whitespace-nowrap type-meta tabular-nums text-[var(--text-tertiary)] @lg:block">
                {meta}
              </span>
            </OverflowTooltip>
          ) : null}
          {onReload ? (
            <PreviewToolButton
              label={t("workspaces.preview.attachment.reload")}
              className="-ml-1 shrink-0"
              onClick={onReload}
            >
              <RefreshIcon aria-hidden size={15} />
            </PreviewToolButton>
          ) : null}
        </div>
        <PreviewHeaderActions downloading={downloading} tools={tools} menu={menu} />
      </header>
    </div>
  );
}

/** Says why there is no preview and offers the ways on. */
export function PreviewNotice({
  message,
  alert = false,
  downloading = false,
  icon,
  onReload,
  onOpenExternal,
  onDownload,
}: {
  message: string;
  alert?: boolean;
  downloading?: boolean;
  icon?: ReactNode;
  onReload?(): void;
  onOpenExternal?(): void;
  onDownload?(): void;
}) {
  const { t } = useDokodI18n();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      {icon}
      <p
        role={alert ? "alert" : "status"}
        className="m-0 max-w-sm type-small text-[var(--text-secondary)]"
      >
        {message}
      </p>
      {onReload || onOpenExternal || onDownload ? (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onReload ? (
            <Button size="sm" variant="outline" onClick={onReload}>
              <RefreshIcon size={14} aria-hidden />
              {t("workspaces.preview.attachment.reload")}
            </Button>
          ) : null}
          {onOpenExternal ? (
            <Button size="sm" variant="outline" onClick={onOpenExternal}>
              <OpenLinkLinedIcon size={14} aria-hidden />
              {t("workspaces.preview.attachment.openInNewTab")}
            </Button>
          ) : null}
          {onDownload ? (
            <Button size="sm" variant="outline" disabled={downloading} onClick={onDownload}>
              <DownloadIcon size={14} aria-hidden />
              {t("workspaces.preview.attachment.downloadFile")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Floats over a page that is slow to finish loading, so what it already shows stays usable. */
export function SlowPageNotice({
  onReload,
  onOpenExternal,
  onDismiss,
}: {
  onReload?(): void;
  onOpenExternal?(): void;
  onDismiss(): void;
}) {
  const { t } = useDokodI18n();
  return (
    <div
      role="status"
      className="absolute bottom-3 left-3 right-3 z-20 mx-auto flex max-w-md flex-wrap items-center gap-2 rounded-lg border border-[var(--border-1)] bg-[var(--background)] px-3 py-2 type-small text-[var(--text-secondary)] shadow-lg"
    >
      <span className="min-w-0 flex-1 whitespace-nowrap">{t("workspaces.preview.slowNotice")}</span>
      <div className="flex shrink-0 items-center gap-1">
        {onReload ? (
          <Button size="xs" variant="ghost" onClick={onReload}>
            {t("workspaces.preview.reloadTitle")}
          </Button>
        ) : null}
        {onOpenExternal ? (
          <Button size="xs" variant="ghost" onClick={onOpenExternal}>
            {t("workspaces.preview.openExternalTitle")}
          </Button>
        ) : null}
        <PreviewToolButton
          size="sm"
          label={t("common.actions.close")}
          sound="off"
          onClick={onDismiss}
        >
          <CloseIcon size={13} aria-hidden />
        </PreviewToolButton>
      </div>
    </div>
  );
}

/**
 * A viewer renders its fallback for a failed load as well as for an unsupported
 * format. The short wait lets the panel replace a failed load with its own notice.
 */
export function UnsupportedNotice(props: ComponentProps<typeof PreviewNotice>) {
  return useDelayedLoading(true, 60) ? <PreviewNotice {...props} /> : null;
}
