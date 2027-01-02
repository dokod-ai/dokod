import { useState, type ReactNode } from "react";
import type { Snapshot } from "valtio";
import { StopTaskConfirmPopover, togglePendingTaskStop, type PendingTaskStop } from "../../../shared/StopTaskConfirmPopover";
import { Button } from "@dokod/ui-system/components/button";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { StatusBadge, type StatusBadgeTone } from "@dokod/ui-system/components/status-badge";
import { ArrowRightIcon, RefreshIcon } from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";
import { useActionPreview, type ShowActionPreview } from "../../../shared/actionPreview";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { automationRunReasonLabel, automationRunWaitLabel } from "../domain/runReasons";
import { automationDisplayTimezone, runTriggers, triggerFullLabel } from "../domain/summary";
import type { Automation, AutomationRun } from "../contract";
import { Problem, Timestamp, useAutomations } from "./shared";

const knownStates = new Set([
  "pending",
  "starting",
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "expired",
  "skipped",
]);

function runStateTone(value: string): StatusBadgeTone {
  if (value === "succeeded") return "ok";
  if (value === "failed" || value === "expired") return "err";
  if (value === "running") return "running";
  if (value === "pending" || value === "starting") return "info";
  return "idle";
}

function isInSight(element: Element): boolean {
  const { left, top, width, height } = element.getBoundingClientRect();
  const hit = document.elementFromPoint(left + Math.min(16, width / 2), top + height / 2);
  return Boolean(hit && element.contains(hit));
}

/**
 * One run. With several triggers, pointing at it tells which of them started it: they turn light blue
 * in the list above, or are named at the end of the row while the list is out of sight.
 */
function RunRow({ item, run, summary, instruction, onOpen, children }: {
  item: Automation;
  run: Snapshot<AutomationRun>;
  summary: string;
  instruction: boolean;
  onOpen?: () => void;
  children: ReactNode;
}) {
  const { t, locale } = useDokodI18n();
  const [cause, setCause] = useState("");
  const nameCause = (text: string) => {
    setCause(text);
    return () => setCause("");
  };
  const showCause: ShowActionPreview = (row) => {
    if (run.origin.kind === "manual") return nameCause(t("automations.history.manualRun"));
    const triggers = runTriggers(run, item);
    if (!triggers.length) return undefined;
    const listed = [...(row.closest(".automation-detail")?.querySelectorAll<HTMLElement>("[data-trigger-id]") ?? [])]
      .filter((element) => triggers.some((trigger) => trigger.id === element.dataset.triggerId));
    if (listed.length < triggers.length || !listed.every(isInSight)) {
      return nameCause(t("automations.history.triggeredBy", {
        trigger: triggers.map((trigger) => triggerFullLabel(trigger, locale)).join(t("automations.schedule.listSeparator")),
      }));
    }
    for (const element of listed) element.dataset.linkedHighlight = "true";
    return () => {
      for (const element of listed) delete element.dataset.linkedHighlight;
    };
  };
  const preview = useActionPreview(item.triggers.length > 1 ? showCause : null);
  const content = (
    <>
      {children}
      <span className="automation-history-summary" data-instruction={instruction || undefined} data-with-cause={cause ? true : undefined}>
        {cause ? <><span>{summary}</span><span className="automation-history-cause">{cause}</span></> : summary}
      </span>
    </>
  );
  return onOpen ? (
    <button type="button" className="automation-history-row-button" onClick={onOpen} {...preview}>
      {content}
      <span className="automation-history-tail">
        <span className="sr-only">{t("automations.history.openThread")}</span>
        <ArrowRightIcon size={14} aria-hidden className="automation-history-arrow" />
      </span>
    </button>
  ) : (
    <div className="automation-history-row-static" {...preview}>{content}</div>
  );
}

export function AutomationRunHistory({ item, activeId, onOpenAssistantSettings }: {
  item: Automation;
  activeId?: string;
  onOpenAssistantSettings: () => void;
}) {
  const [pendingStop, setPendingStop] = useState<PendingTaskStop | null>(null);
  const { t } = useDokodI18n();
  const { state, service } = useAutomations();
  const showHistorySkeleton = useDelayedLoading(
    state.historyLoading && !state.runs.length,
    120,
  );
  const stateLabel = (value: string) =>
    knownStates.has(value) ? t(`automations.history.states.${value}`) : value;
  const waitLabel = (value: string) =>
    automationRunWaitLabel(t, value) || t("automations.history.waitingForAgent");
  const reasonLabel = (value: string) => automationRunReasonLabel(t, value);

  return (
    <section
      className="automation-history"
      aria-label={t("automations.history.sectionAria", { title: item.title })}
    >
      <header>
        <h3>{t("automations.history.title")}</h3>
        <div className="automation-inline">
          {state.runs.length > 0 && (
            <span className="tabular-nums">
              <RollingText
                identityKey={item.id}
                text={t("automations.history.recentCount", {
                  count: state.runs.length,
                })}
              />
            </span>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("automations.history.refreshAria")}
            aria-busy={state.historyLoading}
            disabled={state.historyLoading}
            onClick={() => void service.refreshHistory()}
          >
            <RefreshIcon
              size={14}
              className={
                state.historyLoading
                  ? "animate-spin motion-reduce:animate-none"
                  : undefined
              }
            />
          </Button>
        </div>
      </header>
      {state.historyError && state.unconfirmedRuns[item.id] !== undefined ? (
        // The usual text says to try again, which here could be read as running it again.
        <WorkbenchError
          className="py-2"
          message={t("automations.history.readFailed")}
          retryLabel={t("automations.page.refreshHistory")}
          onRetry={() => void service.refreshHistory()}
        />
      ) : (
        <Problem
          message={state.historyError}
          retry={() => void service.refreshHistory()}
        />
      )}
      {showHistorySkeleton ? (
        <div
          className="automation-history-skeleton"
          role="status"
          aria-busy="true"
          aria-label={t("automations.history.loadingAria")}
        >
          {Array.from({ length: 4 }, (_, index) => (
            <div className="automation-history-skeleton-row" key={index} aria-hidden="true">
              <Skeleton className="h-5 w-16 rounded-[var(--radius-badge)]" />
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3.5 flex-1 max-w-sm" />
            </div>
          ))}
        </div>
      ) : state.historyLoading && !state.runs.length ? null : !state.runs.length && !state.historyError ? (
        <div className="automation-history-empty">
          <strong>{t("automations.history.emptyTitle")}</strong>
          <p>{t("automations.history.emptyDescription")}</p>
        </div>
      ) : (
        <ol className="automation-history-list">
          {state.runs.map((run) => {
            const active = ["pending", "starting", "running"].includes(
              run.state,
            );
            const date = run.origin.schedule?.scheduledAt || run.createdAt;
            const cancelling = state.cancellingRunIds.includes(run.id);
            const waiting = active && automationRunWaitLabel(t, run.waitReason);
            // doko's model or model source failed its check, so the Run never started.
            const modelRefused = run.state === "failed" && run.reason === "model_unavailable";
            const summaryText = waiting || (modelRefused && t("automations.history.checkAssistantModel")) || (run.reason && reasonLabel(run.reason)) ||
              stripMarkdownForPlainText(run.resultPreview) ||
              (run.routerConversationId ? t("automations.history.openThread") : active ? waitLabel(run.waitReason) : "—");
            return (
              <li key={run.id} className="automation-history-item"
                id={activeId === run.id ? "automation-active-run" : undefined}
                tabIndex={activeId === run.id ? -1 : undefined}>
                <RunRow item={item} run={run} summary={summaryText} instruction={modelRefused}
                  onOpen={run.routerConversationId ? () => void service.openResult(run) : undefined}>
                  <span className="automation-history-status">
                    <StatusBadge size="sm" tone={runStateTone(run.state)}
                      label={waiting ? stateLabel("pending") : stateLabel(run.state)} />
                  </span>
                  <span className="automation-history-time">
                    <Timestamp value={date} timezone={automationDisplayTimezone(item.triggers)} />
                  </span>
                </RunRow>
                {modelRefused && (
                  <Button type="button" variant="outline" size="xs" onClick={onOpenAssistantSettings}>
                    {t("common.chat.recovery.assistantSettings")}
                  </Button>
                )}
                {active && (cancelling || service.canCancelRun(run.id)) && (
                  <Button type="button" variant="ghost" size="xs"
                    disabled={cancelling} aria-busy={cancelling}
                    onClick={(event) => {
                      if (run.state === "running") setPendingStop(togglePendingTaskStop(run.id, event.currentTarget));
                      else void service.cancelRun(run.id);
                    }}>
                    {cancelling && <Spinner size={12} />}
                    {cancelling ? t("automations.history.cancelling") : t("automations.history.cancel")}
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <StopTaskConfirmPopover
        pending={pendingStop && state.runs.some(run => run.id === pendingStop.targetId && run.state === "running") ? pendingStop : null}
        onClose={() => setPendingStop(null)}
        onConfirm={(runId) => {
          setPendingStop(null);
          void service.cancelRun(runId);
        }}
      />
      {state.runsToken && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="automation-load-more"
          disabled={state.historyLoading}
          onClick={() => void service.loadMoreRuns()}
        >
          {state.historyLoading && <Spinner size={14} />}
          {t("automations.history.loadMore")}
        </Button>
      )}
    </section>
  );
}
