import "../../../shared/chat/composerPreview.css";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Badge } from "@dokod/ui-system/components/badge";
import { Button } from "@dokod/ui-system/components/button";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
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
import { Switch } from "@dokod/ui-system/components/switch";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  DeleteIcon,
  EditIcon,
  FileIcon,
  MoreHorizontalIcon,
  PlayIcon,
} from "@dokod/ui-system/icons";
import { AgentMessageMarkdown } from "../../../shared/chat/ChatMarkdown";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";
import { OverflowTooltip, Tooltip, TooltipContent, TooltipTrigger } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { useSurfaceBootReady } from "../../../shared/useSurfaceBootReady";
import { AssistantMonochromeIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { useDokodI18n } from "../../../i18n";
import { threadIdFromLink } from "../../agent/contract";
import type { Automation } from "../contract";
import { automationRunReasonLabel } from "../domain/runReasons";
import { timeZoneLabel } from "../../../shared/timeZoneLabel";
import { automationDisplayTimezone, triggerLabel } from "../domain/summary";
import { AutomationMentionPill } from "./AutomationMentionCard";
import { AutomationRunHistory } from "./AutomationRunHistory";
import { Hint, Timestamp, useAutomations } from "./shared";

export function AutomationDetail({
  item,
  onBackToList,
  onAskAssistant,
  onOpenAssistantSettings,
}: {
  item: Automation;
  onBackToList?: () => void;
  onAskAssistant?: (item: Automation) => void;
  onOpenAssistantSettings: () => void;
}) {
  const { t, locale } = useDokodI18n();
  const { state, service } = useAutomations();
  useSurfaceBootReady(true);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [promptOverflows, setPromptOverflows] = useState(false);
  const { copied: copiedPrompt, copy: copyWithFeedback, reset: resetCopiedPrompt } = useCopyFeedback();
  const promptBodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPromptExpanded(false);
    resetCopiedPrompt();
  }, [item.id, resetCopiedPrompt]);

  useLayoutEffect(() => {
    const el = promptBodyRef.current;
    if (!el) {
      setPromptOverflows(false);
      return;
    }
    const measure = () => {
      if (promptExpanded) return;
      setPromptOverflows(el.scrollHeight > el.clientHeight + 2);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [item.id, item.prompt, promptExpanded]);

  const handleCopyPrompt = useCallback(
    async (anchor: HTMLElement | null) => {
      if (!item.prompt) return;
      await copyWithFeedback(item.prompt, { anchor });
    },
    [copyWithFeedback, item.prompt],
  );

  const resyncing = state.resyncingIds.includes(item.id);
  const activeRun = state.runs.find((r) =>
    ["pending", "starting", "running"].includes(r.state),
  );
  const runPending =
    (state.pending?.action === "run" && state.pending.id === item.id) ||
    service.isRunningCommand(item.id);
  const githubOnly = item.triggers.every((trigger) => trigger.type === "github");
  const canRun =
    item.state === "enabled" ||
    (item.state === "paused" && !item.pauseReason && !githubOnly);
  const runDisabled = !canRun || runPending;
  const runDisabledReason = runPending
    ? t("automations.detail.runAlreadyRunning")
    : !canRun
      ? item.pauseReason
        ? t("automations.detail.runDisabledPaused")
        : githubOnly && item.state === "paused"
          ? t("automations.detail.runDisabledPausedGitHub")
          : t("automations.service.errors.AUTOMATION_NOT_ENABLED")
      : "";
  const executionModeLabel =
    item.executionMode === "project"
      ? t("automations.editor.independentProject")
      : t("automations.editor.mainConversation");

  return (
    <article
      className="automation-detail"
      aria-labelledby="automation-detail-title"
    >
      {onBackToList ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="automation-narrow-back -ml-2 mb-2 h-7 px-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          onClick={onBackToList}
        >
          <ArrowLeftIcon size={14} aria-hidden />
          {t("automations.detail.backToList")}
        </Button>
      ) : null}
      <header className="automation-detail-header">
        <div className="automation-detail-heading">
          <div className="automation-detail-title-row">
            <OverflowTooltip label={item.title}>
              <h2 id="automation-detail-title">{item.title}</h2>
            </OverflowTooltip>
          </div>
          <div className="automation-detail-status-row">
            <label className="automation-detail-switch">
              <Switch
                size="compact"
                disabled={resyncing}
                checked={item.state === "enabled"}
                aria-label={
                  item.state === "enabled"
                    ? t("automations.detail.pauseAria", { title: item.title })
                    : t("automations.detail.resumeAria", { title: item.title })
                }
                onCheckedChange={(next) =>
                  void service.command(item.id, next ? "resume" : "pause")
                }
              />
              {item.state === "enabled" ? t("automations.status.enabled") : t("automations.status.paused")}
            </label>
            <span className="contents" role="status">
              {item.syncState === "pending" || resyncing ? (
                <StatusBadge size="sm" tone="warn" label={t("automations.detail.scheduleSyncPending")} />
              ) : item.state === "enabled" && item.syncState === "synced" ? (
                githubOnly ? t("automations.detail.waitingForGitHubEvents") : (
                  <span className="automation-next-run">
                    {item.nextRuns[0] ? (
                      <>
                        {t("automations.detail.nextRunLabel")}
                        <Timestamp value={item.nextRuns[0]} timezone={automationDisplayTimezone(item.triggers)} full />
                      </>
                    ) : item.nextRunsError ? t("automations.detail.nextRunUnavailable") : t("automations.detail.noUpcomingRuns")}
                  </span>
                )
              ) : null}
            </span>
          </div>
        </div>
        <div className="automation-detail-actions">
          {onAskAssistant ? (
            <Tooltip disableHoverableContent>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  className="automation-ask-assistant"
                  onClick={() => onAskAssistant(item)}
                >
                  <AssistantMonochromeIcon size={14} aria-hidden />
                  <span>{t("automations.detail.sendToAssistant")}</span>
                </Button>
              </TooltipTrigger>
              {/* The composer is on another page, so what the click puts into it is shown here. */}
              <TooltipContent variant="card" side="bottom" align="start" className="flex-col items-start gap-1.5 p-2.5">
                <span className="chat-composer-preview flex max-w-full">
                  <AutomationMentionPill title={item.title} tooltipEnabled={false} />
                </span>
                <span className="text-[var(--text-secondary)]">{t("automations.detail.sendToAssistantHint")}</span>
              </TooltipContent>
            </Tooltip>
          ) : null}
          {activeRun ? (
            <Button
              type="button"
              variant="ghost"
              className="automation-view-run"
              onClick={() => {
                if (activeRun.routerConversationId) {
                  void service.openResult(activeRun);
                } else {
                  const row = document.getElementById("automation-active-run");
                  row?.focus({ preventScroll: true });
                  row?.scrollIntoView({ block: "nearest" });
                }
              }}
            >
              <StatusDot tone="brand" pulse />
              {t("automations.detail.viewRun")}
            </Button>
          ) : (
            <Hint reason={runDisabledReason}>
              <Button
                type="button"
                variant="outline"
                aria-busy={runPending}
                disabled={runDisabled}
                onClick={() => void service.command(item.id, "run")}
              >
                {runPending ? <Spinner size={13} /> : <PlayIcon size={13} aria-hidden />}
                <span>{t("automations.detail.runNow")}</span>
              </Button>
            </Hint>
          )}
          <ConfirmPopover
            open={state.deleting?.id === item.id}
            onOpenChange={(open) => {
              if (!open) service.cancelDelete();
            }}
            tone="destructive"
            title={t("automations.page.deleteDialogTitle")}
            description={t("automations.page.deleteDialogDescription", {
              title: item.title,
            })}
            confirmLabel={t("automations.page.deleteConfirm")}
            cancelLabel={t("automations.page.deleteCancel")}
            onConfirm={() => void service.confirmDelete()}
            onCancel={() => service.cancelDelete()}
            anchor={
              <span className="inline-flex">
                <DropdownMenu modal={false}>
                  <QuickTooltip label={t("automations.detail.moreActionsAria", { title: item.title })}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("automations.detail.moreActionsAria", {
                          title: item.title,
                        })}
                      >
                        <MoreHorizontalIcon />
                      </Button>
                    </DropdownMenuTrigger>
                  </QuickTooltip>
                  <DropdownMenuContent
                    align="end"
                    onCloseAutoFocus={(event) => {
                      if (service.store.deleting?.id === item.id) {
                        event.preventDefault();
                      }
                    }}
                  >
                    <DropdownMenuItem
                      disabled={runPending || resyncing}
                      onSelect={() => service.edit(item.id)}
                    >
                      <EditIcon />
                      {t("common.actions.edit")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={runPending || resyncing}
                      onSelect={() => service.duplicate(item.id)}
                    >
                      <CopyIcon />
                      {t("automations.detail.duplicate")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={runPending || resyncing}
                      onSelect={() => requestAnimationFrame(() => service.requestDelete(item.id))}
                    >
                      <DeleteIcon />
                      {t("automations.detail.delete")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            }
          />
        </div>
      </header>

      {item.syncState === "failed" && !resyncing ? (
        <div role="status" className="automation-detail-callout automation-detail-callout--danger">
          <span>{t("automations.detail.syncFailedNotice")}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void service.resync(item.id)}>
            {t("automations.detail.resync")}
          </Button>
        </div>
      ) : null}
      {item.pauseReason ? (
        <div className="automation-detail-callout automation-detail-callout--muted">
          {t("automations.detail.pauseReason", {
            reason: automationRunReasonLabel(t, item.pauseReason),
          })}
        </div>
      ) : null}

      <div className="automation-detail-meta">
        <ul aria-label={t("automations.detail.triggerLabel")}>
          {item.triggers.map((trigger, index) => (
            <li key={trigger.id ?? index} data-trigger-id={trigger.id}>
              {triggerLabel(trigger, locale)}
              {trigger.type === "cron" && (() => {
                const tzLabel = timeZoneLabel(trigger.timezone, locale);
                return (
                  <OverflowTooltip label={trigger.timezone} alwaysShow={tzLabel !== trigger.timezone}>
                    <span>{tzLabel}</span>
                  </OverflowTooltip>
                );
              })()}
            </li>
          ))}
        </ul>
        <span>{executionModeLabel}</span>
      </div>
      {item.prompt || item.attachments.length > 0 ? (
        <section
          className="automation-detail-prompt-card"
          aria-label={t("automations.detail.promptLabel")}
        >
          <div className="automation-detail-prompt-head">
            <span className="type-meta font-medium text-[var(--text-secondary)]">
              {t("automations.detail.promptLabel")}
            </span>
            <div className="automation-detail-prompt-actions">
              {item.prompt ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  onClick={(event) => void handleCopyPrompt(event.currentTarget)}
                >
                  <CopyStateIcon
                    copied={copiedPrompt}
                    idleIcon={<CopyIcon size={13} />}
                    copiedIcon={<CheckIcon size={13} />}
                  />
                  <span>
                    {copiedPrompt ? t("common.actions.copied") : t("common.actions.copy")}
                  </span>
                </Button>
              ) : null}
              {promptOverflows || promptExpanded ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  aria-expanded={promptExpanded}
                  onClick={() => setPromptExpanded((prev) => !prev)}
                >
                  <span>
                    {promptExpanded
                      ? t("common.actions.collapse")
                      : t("automations.detail.expandPrompt")}
                  </span>
                  {promptExpanded ? (
                    <ChevronUpIcon size={13} aria-hidden />
                  ) : (
                    <ChevronDownIcon size={13} aria-hidden />
                  )}
                </Button>
              ) : null}
            </div>
          </div>
          {item.prompt ? (
            <div
              ref={promptBodyRef}
              className="automation-detail-prompt-body"
              data-collapsed={!promptExpanded || undefined}
              data-overflows={promptOverflows || undefined}
            >
              <AgentMessageMarkdown
                content={item.prompt}
                onLinkClick={(href) => {
                  const id = threadIdFromLink(href, window.location.origin);
                  if (id) {
                    service.openThread(id);
                    return;
                  }
                  try {
                    const url = new URL(href);
                    if (
                      !["http:", "https:"].includes(url.protocol) ||
                      url.username ||
                      url.password
                    ) {
                      return;
                    }
                    window.open(url.href, "_blank", "noopener,noreferrer");
                  } catch {
                    // Relative or non-URL links have no automation detail target.
                  }
                }}
              />
            </div>
          ) : null}
          {item.attachments.length > 0 ? (
            <div
              className="automation-detail-attachments"
              aria-label={t("automations.detail.attachmentsAria")}
            >
              {item.attachments.map((attachment, index) => (
                <Badge key={index} variant="secondary">
                  <FileIcon size={12} aria-hidden />
                  {attachment.name || attachment.resourceId}
                </Badge>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="automation-detail-setting-row">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="type-small-strong text-[var(--text-primary)]">
            {t("automations.detail.inboxLabel")}
          </span>
          <span className="type-meta text-[var(--text-secondary)]">
            {item.publishToInbox
              ? t("automations.detail.inboxEnabledDesc")
              : t("automations.detail.inboxDisabledDesc")}
          </span>
        </div>
        <Switch
          size="compact"
          className="shrink-0"
          disabled={resyncing}
          checked={item.publishToInbox}
          aria-label={t("automations.detail.inboxSwitchAria", {
            title: item.title,
          })}
          onCheckedChange={(enabled) =>
            void service.setPublishToInbox(item.id, enabled)
          }
        />
      </div>

      <AutomationRunHistory
        key={item.id}
        item={item}
        activeId={activeRun?.id}
        onOpenAssistantSettings={onOpenAssistantSettings}
      />
    </article>
  );
}
