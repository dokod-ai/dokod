import { useMemo, type ComponentType } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { OverflowTooltip, QuickTooltip } from "@dokod/ui-system/components/tooltip";
import {
  CpuLinedIcon,
  MemoryStickLinedIcon,
} from "@dokod/ui-system/icons/linear-icons";
import {
  HealthIcon,
} from "@dokod/ui-system/icons/system-icons";
import type { IconProps } from "@dokod/ui-system/icons/types";
import { formatLocaleDateTime, useDokodI18n, type DokodLocale } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { createComputerMentionMarkdown } from "../../../shared/chat/mentions";
import { AssistantMonochromeIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { isLocalComputer, type LocalConnectionPath } from "../../computer-directory/contract";
import {
  workspacePlatformLabel,
  type WorkspaceDetail,
  type Computer,
  type WorkspaceTelemetryHistory,
} from "../contract";
import {
  assessResources,
  classifyDiskPressure,
  diskPressureToAlertLevel,
  effectiveDiskUsedBytes,
  effectiveDiskUsedPercent,
  formatBytes,
  formatPercent,
  type WorkspaceMetrics,
} from "../domain/metrics";
import {
  clampMetricPercent,
  isHistoricalTelemetry,
  isLiveTelemetryPulseActive,
  resolveAlignedSparklineSeries,
  resolveMetricLevel,
  selectFreshestWorkspaceMetrics,
  type SparklineMetricKey,
  type SparklineMetricLevel,
} from "../domain/telemetrySparkline";
import { workspaceStatusDot } from "./DetailHeader";
import type { WorkspaceDiskResize } from "./DiskResizeDialog";
import { MetricSparkline } from "./MetricSparkline";
import "./workspaceStatus.css";

type MetricsState = WorkspaceDetail["metrics"];
type IconComponent = ComponentType<IconProps>;

const tones = { success: "green", warning: "amber", danger: "red", neutral: "neutral" } as const;

export function WorkspaceStatus({
  workspace,
  displayName,
  state,
  cardMetrics,
  metricsHistory,
  connectionPath,
  diskResize,
  onAskAssistant,
}: {
  workspace: Computer;
  displayName?: string;
  state: MetricsState;
  cardMetrics?: WorkspaceMetrics;
  metricsHistory?: WorkspaceTelemetryHistory;
  connectionPath?: LocalConnectionPath;
  diskResize?: WorkspaceDiskResize;
  onAskAssistant?(prompt: string): void;
}) {
  const { t, locale } = useDokodI18n();
  const local = isLocalComputer(workspace.kind);
  const isRunning = workspaceStatusDot(workspace.status) === "green";
  const freshestMetrics = selectFreshestWorkspaceMetrics(state.items, cardMetrics);
  const metrics = freshestMetrics?.available && local && workspace.status === "offline"
    ? { ...freshestMetrics, stale: true }
    : freshestMetrics;
  const sample = metrics?.available ? metrics.observation : null;
  const busy = state.phase === "loading" || state.refreshing;
  const cpuPercent = clampMetricPercent(sample ? sample.cpuUsedPct : null);
  const memoryPercent = clampMetricPercent(
    sample && sample.memoryTotal > 0
      ? (sample.memoryUsed / sample.memoryTotal) * 100
      : null,
  );
  const diskPercent = effectiveDiskUsedPercent(sample);
  const diskAlert = diskPressureToAlertLevel(classifyDiskPressure(sample));
  const pendingDiskMib = diskResize?.pendingMib || 0;
  const expandingDisk = pendingDiskMib > 0;
  const cpuCount = workspace.cpuCount || sample?.cpuCount;
  const memoryTotal = workspace.memoryMib ? workspace.memoryMib * 1024 ** 2 : sample?.memoryTotal;
  const diskTotal = workspace.diskMib ? workspace.diskMib * 1024 ** 2 : sample?.diskTotal;
  const assessment = state.error
    ? {
        tone: "neutral" as const,
        label: t("workspaces.metrics.assessment.fetchFailed"),
        message: t("workspaces.metrics.assessment.fetchFailedMessage"),
      }
    : assessResources(metrics);
  const historical = isHistoricalTelemetry(metrics, {
    isLocal: local,
    workspaceStatus: workspace.status,
  });
  const pulseActive = isLiveTelemetryPulseActive(metrics, {
    isRunning,
    isLocal: local,
    workspaceStatus: workspace.status,
  });
  const sampledAt = sample?.sampledAt ?? null;
  const cpuSeries = useMemo(
    () => resolveAlignedSparklineSeries(metricsHistory, "cpu", cpuPercent, sampledAt),
    [metricsHistory, cpuPercent, sampledAt],
  );
  const memorySeries = useMemo(
    () => resolveAlignedSparklineSeries(metricsHistory, "mem", memoryPercent, sampledAt),
    [metricsHistory, memoryPercent, sampledAt],
  );
  const diskSeries = useMemo(
    () => resolveAlignedSparklineSeries(metricsHistory, "disk", diskPercent, sampledAt),
    [metricsHistory, diskPercent, sampledAt],
  );

  const notAvailable = t("workspaces.common.notAvailable");
  const noSample = t("workspaces.common.noSample");
  const cpuArch = workspace.cpuArch === "amd64" ? "x86_64" : workspace.cpuArch;
  const connectionPathInfo = local && connectionPath ? describeConnectionPath(connectionPath, t) : null;
  const computerMention = createComputerMentionMarkdown({
    computerId: workspace.computerId,
    label: displayName || workspace.name || workspace.computerId,
  });

  const specRows: readonly { label: string; value: string; mono?: boolean }[] = [
    {
      label: t("workspaces.metrics.cpuSpec"),
      value: cpuCount ? t("workspaces.metrics.vcpu", { count: cpuCount }) : notAvailable,
      mono: Boolean(cpuCount),
    },
    {
      label: t("workspaces.metrics.memoryCapacity"),
      value: memoryTotal ? formatBytes(memoryTotal) : notAvailable,
      mono: Boolean(memoryTotal),
    },
    {
      label: t("workspaces.metrics.diskCapacity"),
      value: diskTotal ? formatBytes(diskTotal) : notAvailable,
      mono: Boolean(diskTotal),
    },
    {
      label: t("workspaces.metrics.platform"),
      value: workspacePlatformLabel(workspace.platform) || notAvailable,
    },
    {
      label: t("workspaces.metrics.osVersion"),
      value: workspace.osVersion || notAvailable,
      mono: Boolean(workspace.osVersion),
    },
    {
      label: t("workspaces.metrics.cpuArch"),
      value: cpuArch || notAvailable,
      mono: Boolean(cpuArch),
    },
    {
      label: t("workspaces.metrics.createdAt"),
      value: formatTime(workspace.createdAt, locale, notAvailable),
      mono: Boolean(workspace.createdAt),
    },
  ];

  const statusMessage = expandingDisk
    ? t("workspaces.metrics.expandDiskPendingMessage")
    : busy && !sample
      ? ""
      : t(assessment.message);

  return (
    <div className="dokod-ws-status-root mx-auto flex w-full max-w-5xl flex-col gap-6 pb-4">
      <div className="dokod-ws-status-header">
        <div
          className="dokod-ws-status-summary"
          role="status"
        >
          <div className="inline-flex shrink-0 items-center gap-2 type-body-strong">
            {expandingDisk ? (
              <span className="inline-flex items-center gap-2 tabular-nums">
                <Spinner size={14} />
                <span>
                  {t("workspaces.metrics.expandDiskPending", {
                    size: formatBytes(pendingDiskMib * 1024 ** 2),
                  })}
                </span>
              </span>
            ) : busy && !sample ? (
              <span className="dokod-wake-sweep inline-flex items-center gap-2 rounded-full border border-[color-mix(in_srgb,var(--status-info-strong)_30%,var(--border-1))] bg-[var(--card)] px-2.5 py-0.5 type-small text-[var(--text-secondary)]">
                <StatusDot tone="blue" size="sm" />
                <span>{t("workspaces.metrics.loadingStatus")}</span>
              </span>
            ) : (
              <>
                <StatusDot tone={tones[assessment.tone]} size="sm" />
                <span>{t(assessment.label)}</span>
              </>
            )}
          </div>
          {statusMessage ? (
            <OverflowTooltip label={statusMessage}>
              <p className="dokod-ws-status-message type-small text-[var(--text-secondary)]">
                {statusMessage}
              </p>
            </OverflowTooltip>
          ) : null}
        </div>
        {diskResize && !expandingDisk ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            data-testid="workspace-disk-expand"
            disabled={diskResize.busy}
            onClick={diskResize.onOpen}
          >
            {t("workspaces.card.expandDiskAction")}
          </Button>
        ) : null}
      </div>

      {state.error && !expandingDisk ? (
        <WorkbenchError
          message={state.error}
          note={sample ? `${t("workspaces.metrics.errorWithSnapshot", { error: "" }).trim()} ${t("workspaces.metrics.sampledAt")} ${formatTime(sample.sampledAt, locale, notAvailable)}` : undefined}
        />
      ) : null}

      <section
        aria-label={t("workspaces.metrics.resourceUsageAria")}
        className="dokod-ws-status-grid"
        data-snapshot={historical ? "" : undefined}
      >
        <ResourceCard
          metricId="cpu"
          identityKey={workspace.computerId}
          icon={CpuLinedIcon}
          title={t("workspaces.metrics.cpu")}
          percent={cpuPercent}
          value={cpuPercent !== null ? formatPercent(cpuPercent) : "—"}
          level={resolveMetricLevel(cpuPercent)}
          series={cpuSeries}
          detail={
            sample
              ? t("workspaces.metrics.vcpu", { count: sample.cpuCount })
              : cpuCount
                ? t("workspaces.metrics.vcpuNoSample", { count: cpuCount })
                : noSample
          }
          historical={historical}
          pulseActive={pulseActive}
          usageAriaLabel={t("workspaces.metrics.usageAria", { title: t("workspaces.metrics.cpu") })}
          action={
            onAskAssistant
              ? {
                  testId: "workspace-cpu-ask-doko",
                  label: t("workspaces.metrics.inspectResourceWithDoko"),
                  ariaLabel: t("workspaces.metrics.inspectCpuAria"),
                  onClick: () =>
                    onAskAssistant(
                      t("workspaces.metrics.inspectCpuPrompt", { mention: computerMention }),
                    ),
                }
              : undefined
          }
        />
        <ResourceCard
          metricId="mem"
          identityKey={workspace.computerId}
          icon={MemoryStickLinedIcon}
          title={t("workspaces.metrics.memory")}
          percent={memoryPercent}
          value={memoryPercent !== null ? formatPercent(memoryPercent) : "—"}
          level={resolveMetricLevel(memoryPercent)}
          series={memorySeries}
          detail={
            sample && sample.memoryTotal > 0
              ? `${formatBytes(sample.memoryUsed)} / ${formatBytes(sample.memoryTotal)}`
              : memoryTotal
                ? t("workspaces.metrics.bytesNoSample", { size: formatBytes(memoryTotal) })
                : noSample
          }
          historical={historical}
          pulseActive={pulseActive}
          usageAriaLabel={t("workspaces.metrics.usageAria", { title: t("workspaces.metrics.memory") })}
          action={
            onAskAssistant
              ? {
                  testId: "workspace-memory-ask-doko",
                  label: t("workspaces.metrics.inspectResourceWithDoko"),
                  ariaLabel: t("workspaces.metrics.inspectMemoryAria"),
                  onClick: () =>
                    onAskAssistant(
                      t("workspaces.metrics.inspectMemoryPrompt", { mention: computerMention }),
                    ),
                }
              : undefined
          }
        />
        <ResourceCard
          metricId="disk"
          identityKey={workspace.computerId}
          icon={HealthIcon}
          title={t("workspaces.metrics.disk")}
          percent={diskPercent}
          value={diskPercent !== null ? formatPercent(diskPercent) : "—"}
          level={
            expandingDisk
              ? diskPercent === null
                ? undefined
                : "idle"
              : (diskAlert ?? (diskPercent === null ? undefined : "ok"))
          }
          series={diskSeries}
          detail={
            sample && sample.diskTotal > 0
              ? `${formatBytes(effectiveDiskUsedBytes(sample))} / ${formatBytes(sample.diskTotal)}`
              : diskTotal
                ? t("workspaces.metrics.bytesNoSample", { size: formatBytes(diskTotal) })
                : noSample
          }
          historical={historical}
          pulseActive={pulseActive}
          warn={!historical && !expandingDisk && Boolean(diskAlert)}
          usageAriaLabel={t("workspaces.metrics.usageAria", { title: t("workspaces.metrics.disk") })}
          action={
            onAskAssistant
              ? {
                  testId: "workspace-disk-clean-doko",
                  label: t("workspaces.metrics.cleanDiskWithDoko"),
                  ariaLabel: t("workspaces.metrics.cleanDiskAria"),
                  onClick: () =>
                    onAskAssistant(
                      t("common.chat.recovery.cleanDiskPrompt", { mention: computerMention }),
                    ),
                }
              : undefined
          }
        />
      </section>

      {sample ? (
        <div className="-mt-3 flex justify-end font-mono text-[11px] tabular-nums text-[var(--text-tertiary)]">
          <span>
            {t("workspaces.metrics.sampledAt")}{" "}
            <time dateTime={new Date(sample.sampledAt).toISOString()}>
              {formatTime(sample.sampledAt, locale, notAvailable)}
            </time>
          </span>
        </div>
      ) : null}

      {/* Apple Settings-style Hairline Key-Value Spec List (zero decorative colored icons) */}
      <section aria-labelledby="workspace-configuration-heading" className="flex flex-col gap-2.5">
        <h2
          id="workspace-configuration-heading"
          className="dokod-drawer-sec-title m-0"
        >
          {t("workspaces.metrics.configurationHeading")}
        </h2>
        <dl className="dokod-settings-kv-list m-0">
          {connectionPathInfo ? (
            <div className="dokod-settings-kv-row" data-testid="workspace-connection-path">
              <dt className="shrink-0 text-[var(--text-secondary)]">
                {t("workspaces.metrics.connectionPath")}
              </dt>
              <dd className="m-0 flex min-w-0 flex-col items-end gap-1 text-right tabular-nums text-[var(--text-primary)]">
                <span className="inline-flex items-center justify-end gap-2">
                  <StatusDot tone={connectionPathInfo.tone} size="sm" />
                  <span>{connectionPathInfo.label}</span>
                </span>
                {connectionPathInfo.showRelayHint ? (
                  <p className="m-0 max-w-md type-small text-[var(--text-secondary)]">
                    {t("workspaces.metrics.connectionPathRelayHint")}
                  </p>
                ) : null}
              </dd>
            </div>
          ) : null}
          {specRows.map((row) => (
            <div key={row.label} className="dokod-settings-kv-row">
              <dt className="shrink-0 text-[var(--text-secondary)]">
                {row.label}
              </dt>
              <dd
                className={`m-0 min-w-0 text-right break-words tabular-nums text-[var(--text-primary)] ${
                  row.mono ? "font-mono text-[12.5px]" : ""
                }`}
              >
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

type ResourceCardAction = {
  testId: string;
  label: string;
  ariaLabel: string;
  onClick(): void;
};

function ResourceCard({
  metricId,
  identityKey,
  icon: Icon,
  title,
  value,
  percent,
  level,
  series,
  detail,
  historical = false,
  pulseActive = false,
  warn = false,
  usageAriaLabel,
  action,
}: {
  metricId: SparklineMetricKey;
  identityKey: string;
  icon: IconComponent;
  title: string;
  value: string;
  percent: number | null;
  level?: SparklineMetricLevel;
  series: readonly number[];
  detail: string;
  historical?: boolean;
  pulseActive?: boolean;
  warn?: boolean;
  usageAriaLabel: string;
  action?: ResourceCardAction;
}) {
  return (
    <div
      className="dokod-ws-status-card"
      data-metric={metricId}
      data-level={level}
      data-historical={historical ? "true" : undefined}
      data-empty={percent === null ? "true" : undefined}
      data-warn={warn ? "true" : undefined}
    >
      <div className="dokod-ws-status-card-head">
        <div className="dokod-ws-status-card-title-row">
          <h3 className="dokod-ws-status-card-title">
            <Icon aria-hidden size={13} className="shrink-0" />
            <span className="dokod-ws-status-card-title-text">{title}</span>
          </h3>
          {action ? (
            <QuickTooltip label={action.ariaLabel}>
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-testid={action.testId}
                aria-label={action.ariaLabel}
                className="dokod-ws-card-ask-btn"
                onClick={action.onClick}
              >
                <AssistantMonochromeIcon aria-hidden size={12} className="shrink-0" />
                <span className="truncate">{action.label}</span>
              </Button>
            </QuickTooltip>
          ) : null}
        </div>
        <div className="dokod-ws-status-card-value">
          {percent === null ? value : <RollingText text={value} identityKey={identityKey} />}
        </div>
      </div>
      <div className="dokod-ws-status-card-well">
        <MetricSparkline
          values={series}
          pulseActive={pulseActive}
          historical={historical}
          ariaLabel={usageAriaLabel}
          ariaValueNow={percent}
          ariaValueText={percent === null ? undefined : value}
        />
        <p className="dokod-ws-status-card-detail">
          {percent === null ? detail : <RollingText text={detail} identityKey={identityKey} />}
        </p>
      </div>
    </div>
  );
}

function describeConnectionPath(
  path: LocalConnectionPath,
  t: (key: string, params?: Record<string, string | number>) => string,
): { tone: "green" | "amber" | "neutral"; label: string; showRelayHint: boolean } {
  const { direct, relay, last } = path;
  if (direct > 0 && relay > 0) {
    return { tone: "amber", label: t("workspaces.metrics.connectionPathMixed", { direct, relay }), showRelayHint: true };
  }
  if (direct > 0) {
    const label =
      direct > 1
        ? t("workspaces.metrics.connectionPathDirectCount", { count: direct })
        : t("workspaces.metrics.connectionPathDirect");
    return { tone: "green", label, showRelayHint: false };
  }
  if (relay > 0) {
    const label =
      relay > 1
        ? t("workspaces.metrics.connectionPathRelayCount", { count: relay })
        : t("workspaces.metrics.connectionPathRelay");
    return { tone: "amber", label, showRelayHint: true };
  }
  const label =
    last === "direct"
      ? t("workspaces.metrics.connectionPathIdleLastDirect")
      : last === "relay"
        ? t("workspaces.metrics.connectionPathIdleLastRelay")
        : t("workspaces.metrics.connectionPathIdle");
  return { tone: "neutral", label, showRelayHint: last === "relay" };
}

function formatTime(input: string | number, locale: DokodLocale, fallback: string): string {
  if (!input) return fallback;
  const formatted = formatLocaleDateTime(
    input,
    { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false },
    locale,
  );
  return formatted || fallback;
}
