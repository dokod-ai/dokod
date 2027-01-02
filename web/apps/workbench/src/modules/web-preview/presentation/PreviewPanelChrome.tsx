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
import { ErrorStateAction, WorkbenchError } from "../../../shared/WorkbenchError";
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
}: { label: string; tooltip?: string | false } & Omit<ComponentProps<typeof BareIconButton>, "title" | "aria-label">) {
  const button = <BareIconButton aria-label={label} title="" {...props} />;
  return tooltip ? <QuickTooltip label={tooltip}>{button}</QuickTooltip> : button;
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
          <DropdownMenuTrigger asChild>
            <BareIconButton aria-label={t("common.actions.more")} title="" aria-busy={downloading || undefined}>
              {downloading ? <Spinner size={15} /> : <MoreHorizontalIcon aria-hidden size={15} />}
            </BareIconButton>
          </DropdownMenuTrigger>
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
  badge,
  toolbarLabel,
  downloading,
  tools,
  menu,
  backTitle,
  onBack,
  onReload,
}: {
  title: string;
  badge?: ReactNode;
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
          tooltip={backLabel || false}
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
        {badge}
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
              tooltip={backLabel || false}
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
              tooltip={false}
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
  if (alert) {
    return (
      <WorkbenchError
        layout="block"
        className="h-full"
        message={message}
        retryLabel={t("workspaces.preview.attachment.reload")}
        onRetry={onReload}
      >
        {onOpenExternal ? (
          <ErrorStateAction onClick={onOpenExternal}>
            <OpenLinkLinedIcon size={14} aria-hidden />
            {t("workspaces.preview.attachment.openInNewTab")}
          </ErrorStateAction>
        ) : null}
        {onDownload ? (
          <ErrorStateAction disabled={downloading} onClick={onDownload}>
            <DownloadIcon size={14} aria-hidden />
            {t("workspaces.preview.attachment.downloadFile")}
          </ErrorStateAction>
        ) : null}
      </WorkbenchError>
    );
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      {icon}
      <p
        role="status"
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

/** A notice over the page. Its close button has a column of its own, which no message can reach. */
export function FloatingNotice({
  closeLabel,
  onClose,
  children,
}: {
  closeLabel: string;
  onClose(): void;
  children: ReactNode;
}) {
  return (
    <div className="absolute bottom-3 left-3 right-3 z-20 mx-auto flex max-h-[calc(100%-24px)] max-w-md items-start gap-2 overflow-y-auto rounded-lg border border-[var(--border-1)] bg-[var(--background)] px-3 py-2 shadow-lg">
      {children}
      <PreviewToolButton size="sm" className="shrink-0" label={closeLabel} tooltip={false} sound="off" onClick={onClose}>
        <CloseIcon size={13} aria-hidden />
      </PreviewToolButton>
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
    <FloatingNotice closeLabel={t("common.actions.close")} onClose={onDismiss}>
      <WorkbenchError
        live="status"
        title={t("workspaces.preview.slowNotice")}
        retryLabel={t("workspaces.preview.reloadTitle")}
        onRetry={onReload}
      >
        {onOpenExternal ? (
          <ErrorStateAction onClick={onOpenExternal}>
            {t("workspaces.preview.openExternalTitle")}
          </ErrorStateAction>
        ) : null}
      </WorkbenchError>
    </FloatingNotice>
  );
}

/**
 * A viewer renders its fallback for a failed load as well as for an unsupported
 * format. The short wait lets the panel replace a failed load with its own notice.
 */
export function UnsupportedNotice(props: ComponentProps<typeof PreviewNotice>) {
  return useDelayedLoading(true, 60) ? <PreviewNotice {...props} /> : null;
}
