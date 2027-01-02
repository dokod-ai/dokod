import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent, preventImeSubmit } from "@dokod/ui-system/utils";
import {
  ArrowRightIcon,
  CloudLinedIcon,
  DeleteIcon,
  EditIcon,
  GripVerticalIcon,
  HealthIcon,
  LaptopLinedIcon,
  MoreHorizontalIcon,
  RefreshIcon,
} from "@dokod/ui-system/icons/system-icons";
import { formatLocaleDateTime, formatLocaleNumber, useDokodI18n, type DokodLocale } from "../../../i18n";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { RunningBars } from "../../../shared/RunningBars";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { WorkRegionLabel } from "../../work-region/presentation";
import type { Computer } from "../contract";
import {
  classifyDiskPressure,
  diskPressureToAlertLevel,
  effectiveDiskAvailBytes,
  effectiveDiskUsedPercent,
  formatPercent,
  type WorkspaceMetrics,
} from "../domain/metrics";
import {
  clampMetricPercent,
  isHistoricalTelemetry,
  resolveWorkspaceMetricAlert,
  type SparklineMetricKey,
} from "../domain/telemetrySparkline";
import {
  workspacePlatformLabel,
  workspaceStatusLabel,
} from "../domain/workspace";
import { ComputerDeletionBadge } from "./ComputerRetention";
import { workspaceStatusDot, type WorkspaceStatusTone } from "./DetailHeader";
import { DiskResizeProgress, type WorkspaceDiskResize } from "./DiskResizeDialog";
import { isCloudComputer, isLocalComputer } from "../../computer-directory/contract";
import "./workspaceCard.css";

export type { WorkspaceDiskResize } from "./DiskResizeDialog";

/** The bar turns orange here. How much space is really left decides about alerts, see `classifyDiskPressure`. */
const DISK_NEARLY_FULL_PERCENT = 90;

interface CompactMetricItem {
  readonly id: SparklineMetricKey;
  readonly label: string;
  readonly spec: string;
  readonly percent: number | null;
  readonly value: string | null;
}

function formatSpecBytes(bytes: number): string {
  if (bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  const raw = bytes / 1024 ** index;
  const rounded =
    raw >= 100 || Number.isInteger(Math.round(raw * 10) / 10)
      ? Math.round(raw)
      : Math.round(raw * 10) / 10;
  return `${rounded}${units[index]}`;
}

function stopCardPointer(event: { stopPropagation(): void }) {
  event.stopPropagation();
}


type WorkspaceStatusVisual =
  | "running"
  | "paused"
  | "pausing"
  | "waking"
  | "offline"
  | "error"
  | "fallback";

function resolveWorkspaceStatusVisual(
  status: string,
  tone: WorkspaceStatusTone,
): WorkspaceStatusVisual {
  switch (status) {
    case "ready":
      return "running";
    case "paused":
      return "paused";
    case "pausing":
      return "pausing";
    case "waking":
    case "starting":
    case "creating":
      return "waking";
    case "offline":
      return "offline";
    case "failed":
    case "lost":
      return "error";
    default:
      if (tone === "green") return "running";
      if (tone === "blue") return "waking";
      if (tone === "red") return "error";
      return "fallback";
  }
}

function WorkspaceStatusMicroIcon({
  visual,
  tone,
}: {
  visual: WorkspaceStatusVisual;
  tone: WorkspaceStatusTone;
}) {
  switch (visual) {
    case "running":
      return (
        <RunningBars
          className="dokod-thread-status-eq dokod-ws-running-eq"
          aria-hidden="true"
        />
      );
    case "paused":
      return (
        <span className="dokod-ws-ico dokod-ws-ico--paused" aria-hidden="true">
          <svg viewBox="0 0 16 16">
            <path
              className="dokod-ws-moon-body"
              d="M9.6 11.45a4.35 4.35 0 0 1-4.8-5.95 4.45 4.45 0 1 0 5.95 5.95 4.4 4.4 0 0 1-1.15 0Z"
            />
            <path
              className="dokod-ws-sleep-z"
              d="M10.4 3.5h2.9l-2.9 3.1h2.9"
            />
          </svg>
        </span>
      );
    case "pausing":
      return (
        <span className="dokod-ws-ico dokod-ws-ico--pausing" aria-hidden="true">
          <svg viewBox="0 0 16 16">
            <circle className="dokod-ws-moon-halo" cx="8" cy="8.2" r="5.6" />
            <path
              className="dokod-ws-moon-settle"
              d="M10.4 10.75a4.2 4.2 0 0 1-4.65-5.7 4.3 4.3 0 1 0 5.75 5.7 4.2 4.2 0 0 1-1.1 0Z"
            />
          </svg>
        </span>
      );
    case "waking":
      return (
        <span className="dokod-ws-ico dokod-ws-ico--waking" aria-hidden="true">
          <svg viewBox="0 0 16 16">
            <circle className="dokod-ws-wake-ring-base" cx="8" cy="8" r="5.5" />
            <circle className="dokod-ws-wake-ring" cx="8" cy="8" r="5.5" />
            <path className="dokod-ws-wake-wave-1" d="M5.4 7.7 8 5.2l2.6 2.5" />
            <path className="dokod-ws-wake-wave-2" d="M6.1 10.6 8 8.8l1.9 1.8" />
          </svg>
        </span>
      );
    case "offline":
      return (
        <span className="dokod-ws-ico dokod-ws-ico--offline" aria-hidden="true">
          <svg viewBox="0 0 16 16">
            <circle cx="8" cy="8" r="4.9" />
          </svg>
        </span>
      );
    case "error":
      return (
        <span className="dokod-ws-ico dokod-ws-ico--error" aria-hidden="true">
          <svg viewBox="0 0 16 16">
            <circle className="dokod-ws-err-bg" cx="8" cy="8" r="6" />
            <rect
              className="dokod-ws-err-mark"
              x="7.25"
              y="4.5"
              width="1.5"
              height="4.4"
              rx="0.75"
            />
            <circle className="dokod-ws-err-mark" cx="8" cy="10.9" r="0.9" />
          </svg>
        </span>
      );
    default:
      return <StatusDot tone={tone} size="xs" />;
  }
}

function WorkspaceCardStatusIcon({
  status,
  tone,
  label,
  badge = false,
}: {
  status: string;
  tone: WorkspaceStatusTone;
  label: string;
  badge?: boolean;
}) {
  const visual = resolveWorkspaceStatusVisual(status, tone);
  const visualTone =
    visual === "running"
      ? "green"
      : visual === "paused" || visual === "pausing"
        ? "sleep"
        : visual === "waking"
          ? "blue"
          : visual === "offline"
            ? "offline"
            : visual === "error"
              ? "red"
              : tone;

  return (
    <QuickTooltip label={label}>
      <span
        role={visual === "running" ? "status" : "img"}
        aria-label={label}
        data-tone={visualTone}
        data-slot={badge ? "workspace-status-badge" : undefined}
        className={
          badge
            ? "dokod-ws-status dokod-ws-status--badge"
            : "dokod-ws-status dokod-ws-status--icon"
        }
      >
        <WorkspaceStatusMicroIcon visual={visual} tone={tone} />
      </span>
    </QuickTooltip>
  );
}

export function WorkspaceLocationIcon({
  local,
  badge,
}: {
  local: boolean;
  badge?: ReactNode;
}) {
  return (
    <span
      className="dokod-ws-avatar"
      data-kind={local ? "local" : "cloud"}
      data-has-badge={badge ? "true" : undefined}
      aria-hidden={badge ? undefined : "true"}
    >
      {local ? (
        <LaptopLinedIcon size={18} aria-hidden="true" />
      ) : (
        <CloudLinedIcon size={18} aria-hidden="true" />
      )}
      {badge}
    </span>
  );
}

function recordedAtLabel(
  sampledAt: number | undefined,
  locale: DokodLocale,
  translate: (key: string) => string,
): string {
  if (!sampledAt || !Number.isFinite(sampledAt)) return "";
  const formatted = formatLocaleDateTime(
    sampledAt,
    { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false },
    locale,
  );
  return formatted ? `${translate("workspaces.metrics.sampledAt")} ${formatted}` : "";
}

/** Compact bar card for one computer. Never wakes sandboxes. */
export const WorkspaceCard = memo(function WorkspaceCard({
  workspace,
  displayName,
  metrics,
  metricsRefreshing = false,
  onRefreshMetrics,
  runningThreadCount,
  selected,
  highlighted = false,
  deleteDisabled,
  sortable,
  wrapDragHandle,
  headerAction,
  onOpen,
  onOpenStatus,
  onOpenLiveWall,
  onRename,
  renaming = false,
  renameValue = "",
  renameError = "",
  onRenameChange,
  onRenameSubmit,
  onRenameCancel,
  onDelete,
  diskResize,
}: {
  workspace: Computer;
  displayName: string;
  metrics?: WorkspaceMetrics;
  metricsRefreshing?: boolean;
  onRefreshMetrics?: () => void;
  runningThreadCount?: number;
  selected: boolean;
  highlighted?: boolean;
  deleteDisabled: boolean;
  sortable?: boolean;
  wrapDragHandle?: (handle: ReactNode) => ReactNode;
  headerAction?: ReactNode;
  onOpen(workspace: Computer): void;
  onOpenStatus?(workspace: Computer): void;
  onOpenLiveWall?: () => void;
  onRename?: (workspace: Computer, title: string) => void;
  renaming?: boolean;
  renameValue?: string;
  renameError?: string;
  onRenameChange?: (value: string) => void;
  onRenameSubmit?: (value?: string) => void;
  onRenameCancel?: () => void;
  onDelete?: (workspace: Computer) => void;
  diskResize?: WorkspaceDiskResize;
}) {
  const { t, locale } = useDokodI18n();
  const cardRef = useRef<HTMLElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameComposingRef = useRef(false);
  const pendingRenameBlurRef = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!renaming) {
      renameComposingRef.current = false;
      pendingRenameBlurRef.current = false;
      return;
    }
    const frame = requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [renaming]);

  useEffect(() => {
    if (!highlighted) return;
    cardRef.current?.scrollIntoView({
      behavior: prefersReducedMotion() ? "instant" : "smooth",
      block: "center",
    });
  }, [highlighted]);

  const local = isLocalComputer(workspace.kind);
  const computer = isCloudComputer(workspace.kind);
  const isBooting =
    !local &&
    (workspace.status === "pending" ||
      workspace.status === "creating" ||
      workspace.status === "starting") &&
    !workspace.startupErrorCode;
  const compactTitle = isBooting
    ? t("computers.computer.page.creatingComputerAria", { computer: displayName })
    : displayName;
  const tone = workspaceStatusDot(workspace.status);
  const statusVisual = resolveWorkspaceStatusVisual(workspace.status, tone);
  const isErrorStatus = statusVisual === "error";
  const isOfflineStatus = statusVisual === "offline";
  const isRunning = tone === "green";
  const hasActiveTasks = isRunning && (runningThreadCount ?? 0) > 0;
  const statusText =
    local && workspace.status === "ready"
      ? t("workspaces.common.online")
      : workspaceStatusLabel(workspace.status);
  const platformLabel = workspacePlatformLabel(workspace.platform);
  const platformText = local
    ? t("workspaces.common.localComputerBadge")
    : platformLabel || t("workspaces.common.cloud");

  const sample = metrics?.available ? metrics.observation : null;
  const cpuCount = workspace.cpuCount || sample?.cpuCount || 0;
  const memoryTotal = workspace.memoryMib
    ? workspace.memoryMib * 1024 ** 2
    : sample?.memoryTotal || 0;
  const diskTotal = workspace.diskMib
    ? workspace.diskMib * 1024 ** 2
    : sample?.diskTotal || 0;

  const cpuPercent = clampMetricPercent(sample ? sample.cpuUsedPct : null);
  const memoryPercent = clampMetricPercent(
    sample && sample.memoryTotal > 0
      ? (sample.memoryUsed / sample.memoryTotal) * 100
      : null,
  );
  const diskPercent = effectiveDiskUsedPercent(sample);

  const coresCompact = cpuCount ? t("workspaces.card.coresCompact", { count: cpuCount }) : "";
  const memorySpecText = memoryTotal > 0 ? formatSpecBytes(memoryTotal) : "";
  const diskSpecText = diskTotal > 0 ? formatSpecBytes(diskTotal) : "";
  const specText = [coresCompact, memorySpecText, diskSpecText]
    .filter(Boolean)
    .join(" / ");
  const fallbackSubText = !specText && local
    ? workspace.osVersion || t("workspaces.common.directLocalExtension")
    : "";

  const historical = isHistoricalTelemetry(metrics, {
    isLocal: local,
    workspaceStatus: workspace.status,
  });

  const compactMetrics: CompactMetricItem[] = [];
  if (coresCompact || cpuPercent !== null) {
    compactMetrics.push({
      id: "cpu",
      label: t("workspaces.card.cpu"),
      spec: coresCompact,
      percent: cpuPercent,
      value: cpuPercent !== null ? formatPercent(cpuPercent) : null,
    });
  }
  if (memorySpecText || memoryPercent !== null) {
    compactMetrics.push({
      id: "mem",
      label: t("workspaces.card.memory"),
      spec: memorySpecText,
      percent: memoryPercent,
      value: memoryPercent !== null ? formatPercent(memoryPercent) : null,
    });
  }
  if (diskSpecText || diskPercent !== null) {
    compactMetrics.push({
      id: "disk",
      label: t("workspaces.card.disk"),
      spec: diskSpecText,
      percent: diskPercent,
      value: diskPercent !== null ? formatPercent(diskPercent) : null,
    });
  }

  const expandingDisk = Boolean(diskResize?.pendingMib);
  const diskAlert = diskPressureToAlertLevel(classifyDiskPressure(sample));
  const metricAlertFor = (item: CompactMetricItem) =>
    item.id === "disk"
      ? (expandingDisk ? undefined : diskAlert)
      : resolveWorkspaceMetricAlert(item.id, item.percent, { historical });
  const metricAlerts = compactMetrics.map(metricAlertFor);
  const cardAlert =
    isErrorStatus || metricAlerts.includes("danger")
      ? "danger"
      : isOfflineStatus || metricAlerts.includes("warn")
        ? "warn"
        : undefined;

  const diskAction = diskResize?.pendingMib ? (
    <DiskResizeProgress mib={diskResize.pendingMib} />
  ) : diskAlert && sample ? (
    <>
      <span className="type-meta tabular-nums text-[var(--status-warning-strong)]">
        {t("workspaces.metrics.diskRemaining", {
          size: formatLocaleNumber(effectiveDiskAvailBytes(sample) / 1024 ** 3, { maximumFractionDigits: 1 }),
        })}
      </span>
      {diskResize ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="dokod-ws-disk-expand-btn"
          disabled={diskResize.busy}
          aria-label={t("workspaces.card.expandDiskAction")}
          onPointerDown={stopCardPointer}
          onClick={(event) => {
            event.stopPropagation();
            diskResize.onOpen();
          }}
        >
          {t("workspaces.metrics.expandDisk")}
        </Button>
      ) : null}
    </>
  ) : null;
  const diskAdjustable = diskResize?.pendingMib ? undefined : diskResize;
  const hasNonDestructiveActions = onRename || onRefreshMetrics || diskAdjustable;
  const hasMenuActions = Boolean(hasNonDestructiveActions || onDelete);
  const moreMenu = hasMenuActions ? (
    <span className="inline-flex">
      <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <BareIconButton
            aria-label={t("workspaces.card.moreActionsAria", { name: displayName })}
            aria-busy={metricsRefreshing || undefined}
            title=""
            size="sm"
            className="dokod-card-more-btn !size-6 shrink-0 text-[var(--text-tertiary)] hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)]"
            onPointerDown={stopCardPointer}
            onMouseDown={stopCardPointer}
            onTouchStart={stopCardPointer}
            onClick={stopCardPointer}
          >
            {metricsRefreshing
              ? <Spinner size={14} />
              : <MoreHorizontalIcon aria-hidden size={15} className="size-3.5" />}
          </BareIconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-[164px]"
          onPointerDown={stopCardPointer}
          onMouseDown={stopCardPointer}
          onTouchStart={stopCardPointer}
          onClick={stopCardPointer}
        >
          {onRename ? (
            <DropdownMenuItem onSelect={() => onRename(workspace, displayName)}>
              <EditIcon aria-hidden size={15} />
              <span>{t("workspaces.card.rename")}</span>
            </DropdownMenuItem>
          ) : null}
          {onRefreshMetrics ? (
            <DropdownMenuItem disabled={metricsRefreshing} onSelect={onRefreshMetrics}>
              <RefreshIcon aria-hidden size={15} />
              <span>{t(metricsRefreshing ? "workspaces.metrics.refreshing" : "workspaces.card.refreshMetrics")}</span>
            </DropdownMenuItem>
          ) : null}
          {diskAdjustable ? (
            <DropdownMenuItem
              data-testid="ws-menu-expand-disk"
              disabled={diskAdjustable.busy}
              onSelect={diskAdjustable.onOpen}
            >
              <HealthIcon aria-hidden size={15} />
              <span>{t("workspaces.card.expandDiskAction")}</span>
            </DropdownMenuItem>
          ) : null}
          {onDelete ? (
            <>
              {hasNonDestructiveActions ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem
                variant="destructive"
                disabled={deleteDisabled}
                onSelect={() => onDelete(workspace)}
              >
                <DeleteIcon aria-hidden size={15} />
                <span>{t("workspaces.card.delete")}</span>
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  ) : null;

  const runningTasksText = hasActiveTasks
    ? t("workspaces.card.runningTasks", { count: runningThreadCount ?? 0 })
    : "";
  const runningTasksSummary = hasActiveTasks
    ? `${statusText} - ${runningTasksText}`
    : "";

  const dragHandleNode =
    sortable && !renaming ? (
      wrapDragHandle ? (
        wrapDragHandle(
          <button
            type="button"
            className="dokod-ws-drag-btn"
            onClick={stopCardPointer}
          >
            <GripVerticalIcon aria-hidden size={12} className="size-3" />
          </button>,
        )
      ) : (
        <span className="dokod-ws-drag-btn" aria-hidden="true">
          <GripVerticalIcon aria-hidden size={12} className="size-3" />
        </span>
      )
    ) : null;

  const renameFormNode = (
    <form
      className="flex min-w-0 flex-1 flex-col gap-1"
      onClick={stopCardPointer}
      onPointerDown={stopCardPointer}
      onMouseDown={stopCardPointer}
      onTouchStart={stopCardPointer}
      onKeyDown={preventImeSubmit}
      onSubmit={(event) => {
        event.preventDefault();
        onRenameSubmit?.(renameInputRef.current?.value);
      }}
    >
      <input
        ref={renameInputRef}
        aria-label={t("workspaces.page.renameDialog.inputAria")}
        value={renameValue}
        maxLength={128}
        onChange={(event) => onRenameChange?.(event.target.value)}
        onCompositionStart={() => {
          renameComposingRef.current = true;
          pendingRenameBlurRef.current = false;
        }}
        onCompositionEnd={(event) => {
          renameComposingRef.current = false;
          const latestValue = event.currentTarget.value;
          if (latestValue !== renameValue) {
            onRenameChange?.(latestValue);
          }
          if (pendingRenameBlurRef.current) {
            pendingRenameBlurRef.current = false;
            const trimmed = latestValue.trim();
            if (trimmed && trimmed !== displayName) {
              onRenameSubmit?.(latestValue);
            } else {
              onRenameCancel?.();
            }
          }
        }}
        onKeyDown={(event) => {
          if (isImeKeyboardEvent(event)) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onRenameCancel?.();
          }
        }}
        onBlur={(event) => {
          const input = event.currentTarget;
          const settle = (value: string) => {
            if (value !== renameValue) {
              onRenameChange?.(value);
            }
            const trimmed = value.trim();
            if (trimmed && trimmed !== displayName) {
              onRenameSubmit?.(value);
            } else {
              onRenameCancel?.();
            }
          };
          if (renameComposingRef.current) {
            pendingRenameBlurRef.current = true;
            window.setTimeout(() => {
              if (pendingRenameBlurRef.current && document.activeElement !== input) {
                renameComposingRef.current = false;
                pendingRenameBlurRef.current = false;
                settle(input.value);
              }
            }, 0);
            return;
          }
          settle(input.value);
        }}
        className="h-6 min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--border-focus)] bg-[var(--background-fronted)] px-2 type-small-strong text-[var(--text-primary)] outline-none"
      />
      {renameError ? (
        <p role="alert" className="m-0 type-meta text-[var(--state-danger)]">
          {t(renameError)}
        </p>
      ) : null}
    </form>
  );

  const activeTasksNode = hasActiveTasks ? (
    <QuickTooltip label={runningTasksSummary}>
      {onOpenLiveWall ? (
        <button
          type="button"
          className="dokod-ws-task-link"
          aria-label={runningTasksSummary}
          onPointerDown={stopCardPointer}
          onMouseDown={stopCardPointer}
          onTouchStart={stopCardPointer}
          onClick={(event) => {
            event.stopPropagation();
            playUiSound("tick", { event });
            onOpenLiveWall();
          }}
        >
          <RollingText text={runningTasksText} />
          <ArrowRightIcon
            aria-hidden
            size={12}
            className="dokod-ws-task-link-chevron"
          />
        </button>
      ) : (
        <span
          role="status"
          className="dokod-ws-task-link dokod-ws-task-link--static"
          aria-label={runningTasksSummary}
        >
          <RollingText text={runningTasksText} />
        </span>
      )}
    </QuickTooltip>
  ) : null;

  const compactStatusBadge = (
    <WorkspaceCardStatusIcon
      status={workspace.status}
      tone={tone}
      label={statusText}
      badge
    />
  );

  const metaItemsNode = (
    <div className="dokod-ws-card-meta">
      <span className="dokod-ws-card-platform">{platformText}</span>
      {!local && workspace.workRegion ? (
        <span className="inline-flex shrink-0 items-center text-[var(--text-secondary)]">
          <WorkRegionLabel region={workspace.workRegion} flagSize={12} />
        </span>
      ) : null}
      {fallbackSubText ? (
        <span className="dokod-ws-card-specs">{fallbackSubText}</span>
      ) : null}
      <ComputerDeletionBadge computer={workspace} />
    </div>
  );

  const cardBody = (
    <div
      className="dokod-ws-compact-bar"
      data-active-tasks={hasActiveTasks ? "true" : undefined}
    >
      {dragHandleNode}
      <div className="dokod-ws-compact-bar__lead">
        <div className="dokod-ws-compact-bar__host">
          <WorkspaceLocationIcon local={local} badge={compactStatusBadge} />
          {renaming ? (
            renameFormNode
          ) : (
            <div className="dokod-ws-compact-bar__identity">
              <div className="dokod-ws-compact-bar__title-row">
                <OverflowTooltip label={compactTitle}>
                  <h3
                    className="dokod-ws-card-title"
                    data-booting={isBooting ? "true" : undefined}
                  >
                    {compactTitle}
                  </h3>
                </OverflowTooltip>
              </div>
              <div className="dokod-ws-compact-bar__sub-row">
                {metaItemsNode}
              </div>
            </div>
          )}
        </div>
        {!renaming && compactMetrics.length > 0 ? (() => {
          const statusTabLabel = t("workspaces.page.tabs.status");
          const recordedLabel = recordedAtLabel(sample?.sampledAt, locale, t);
          const metricsPill = (
            <div
              className="dokod-ws-inline-metrics"
              data-interactive={onOpenStatus ? "true" : undefined}
              role={onOpenStatus ? "button" : undefined}
              tabIndex={onOpenStatus ? 0 : undefined}
              aria-label={onOpenStatus ? statusTabLabel : undefined}
              aria-live="polite"
              onPointerDown={onOpenStatus ? stopCardPointer : undefined}
              onMouseDown={onOpenStatus ? stopCardPointer : undefined}
              onTouchStart={onOpenStatus ? stopCardPointer : undefined}
              onClick={
                onOpenStatus
                  ? (event) => {
                      event.stopPropagation();
                      playUiSound("tick", { event });
                      onOpenStatus(workspace);
                    }
                  : undefined
              }
              onKeyDown={
                onOpenStatus
                  ? (event) => {
                      if (
                        event.target === event.currentTarget &&
                        (event.key === "Enter" || event.key === " ")
                      ) {
                        event.preventDefault();
                        event.stopPropagation();
                        playUiSound("tick", { event });
                        onOpenStatus(workspace);
                      }
                    }
                  : undefined
              }
            >
              {compactMetrics.map((item) => {
                const valueNode =
                  item.value !== null ? (
                    <strong className="dokod-ws-inline-metric__val">
                      {item.value}
                    </strong>
                  ) : null;
                return (
                  <span
                    key={item.id}
                    className="dokod-ws-inline-metric"
                    data-metric={item.id}
                    data-alert={metricAlertFor(item)}
                    data-nearly-full={
                      item.id === "disk" && !expandingDisk && (item.percent ?? 0) > DISK_NEARLY_FULL_PERCENT
                        ? "true"
                        : undefined
                    }
                  >
                    <span className="dokod-ws-inline-metric__body">
                      <span className="dokod-ws-inline-metric__top">
                        <span className="dokod-ws-inline-metric__head">
                          <span className="dokod-ws-inline-metric__label">{item.label}</span>
                          {item.spec ? (
                            <span
                              className="dokod-ws-inline-metric__spec"
                              data-standalone={item.value === null ? "true" : undefined}
                            >
                              {item.spec}
                            </span>
                          ) : null}
                        </span>
                        {valueNode}
                      </span>
                      <span className="dokod-ws-inline-metric__bar-row">
                        <span
                          className="dokod-ws-inline-metric__track"
                          data-empty={item.percent === null ? "true" : undefined}
                          aria-hidden="true"
                        >
                          {item.percent !== null ? (
                            <i
                              style={{
                                width: `${Math.max(4, Math.min(100, Math.round(item.percent)))}%`,
                              }}
                            />
                          ) : null}
                        </span>
                      </span>
                    </span>
                    {item.id === "disk" ? diskAction : null}
                  </span>
                );
              })}
            </div>
          );
          return recordedLabel ? (
            <QuickTooltip label={recordedLabel}>{metricsPill}</QuickTooltip>
          ) : (
            metricsPill
          );
        })() : null}
      </div>
      {!renaming && (headerAction || activeTasksNode || moreMenu) ? (
        <div className="dokod-ws-compact-bar__tail">
          {headerAction}
          {activeTasksNode}
          {moreMenu ? (
            <div className="dokod-ws-compact-bar__more">
              {moreMenu}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  return (
    <article
      ref={cardRef}
      data-location={local ? "local" : "cloud"}
      data-group={computer ? "cloud" : "local"}
      data-tone={tone}
      data-alert={cardAlert}
      data-working={hasActiveTasks ? "true" : undefined}
      data-initializing={!local && workspace.status === "creating" ? "true" : undefined}
      data-focused={selected ? "true" : undefined}
      data-menu-open={menuOpen ? "true" : undefined}
      data-spotlight={highlighted ? "true" : undefined}
      data-compact-bar="true"
      aria-label={hasActiveTasks ? `${displayName} - ${runningTasksSummary}` : `${displayName} - ${statusText}`}
      tabIndex={0}
      onClick={(event) => {
        playUiSound("tick", { event });
        onOpen(workspace);
      }}
      onKeyDown={(event) => {
        if (
          event.target === event.currentTarget &&
          (event.key === "Enter" || event.key === " ")
        ) {
          event.preventDefault();
          event.stopPropagation();
          playUiSound("tick", { event });
          onOpen(workspace);
        }
      }}
      className="dokod-ws-card group"
    >
      {cardBody}
    </article>
  );
});

/** This Mac still installing. A badge takes no row of its own, so finishing moves nothing. */
export function LocalInitializingBadge({ progress }: { progress: number | null }) {
  const { t } = useDokodI18n();
  return (
    <StatusBadge
      role="status"
      data-testid="local-mac-initializing"
      tone="running"
      size="sm"
      label={progress === null
        ? t("workspaces.status.initializing")
        : `${t("workspaces.status.initializing")} ${progress}%`}
    />
  );
}

/** This Mac before the directory lists it, laid out like the card that replaces it. */
export function InitializingWorkspaceCard({ name, status, error }: {
  name: string;
  status: ReactNode;
  error?: string;
}) {
  const { t } = useDokodI18n();
  const statusText = error || t("workspaces.status.initializing");

  return (
    <article
      data-location="local"
      data-group="local"
      data-tone={error ? "danger" : "blue"}
      data-optimistic="true"
      data-compact-bar="true"
      aria-busy={!error}
      aria-label={`${name} - ${statusText}`}
      className="dokod-ws-card"
    >
      <div className="dokod-ws-compact-bar">
        <div className="dokod-ws-compact-bar__lead">
          <div className="dokod-ws-compact-bar__host">
            <WorkspaceLocationIcon local />
            <div className="dokod-ws-compact-bar__identity">
              <div className="dokod-ws-compact-bar__title-row">
                <OverflowTooltip label={name}>
                  <h3 className="dokod-ws-card-title">{name}</h3>
                </OverflowTooltip>
              </div>
              <div className="dokod-ws-compact-bar__sub-row">
                <div className="dokod-ws-card-meta">
                  <span className="dokod-ws-card-platform">{t("workspaces.common.localComputerBadge")}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="dokod-ws-compact-bar__tail">{status}</div>
      </div>
    </article>
  );
}
