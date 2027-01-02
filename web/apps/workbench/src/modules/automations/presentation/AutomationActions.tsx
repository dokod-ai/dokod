import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Snapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@dokod/ui-system/components/tooltip";
import {
  CopyIcon,
  DeleteIcon,
  EditIcon,
  EyeIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
  RecentLinedIcon,
  RefreshIcon,
} from "@dokod/ui-system/icons";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";
import { AssistantMonochromeIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { useDokodI18n } from "../../../i18n";
import type { Automation } from "../contract";
import { useAutomations } from "./shared";

/** Moves to the run in progress in the open automation's run history. */
export function focusActiveRun() {
  const row = document.getElementById("automation-active-run");
  row?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: "nearest" });
}

/** What can be done with one automation right now, for its detail and its list row alike. */
export function useAutomationActions(item: Snapshot<Automation>) {
  const { t } = useDokodI18n();
  const { state, service } = useAutomations();
  const resyncing = state.resyncingIds.includes(item.id);
  const activeRun = state.selectedId === item.id
    ? state.runs.find((r) => ["pending", "starting", "running"].includes(r.state))
    : state.runningAutomationIds.includes(item.id)
      ? service.cachedActiveRun(item.id)
      : undefined;
  const runPending =
    (state.pending?.action === "run" && state.pending.id === item.id) ||
    service.isRunningCommand(item.id);
  const githubOnly = item.triggers.every((trigger) => trigger.type === "github");
  const canRun =
    item.state === "enabled" ||
    (item.state === "paused" && !item.pauseReason && !githubOnly);
  const runDisabledReason = runPending
    ? t("automations.detail.runAlreadyRunning")
    : !canRun
      ? item.pauseReason
        ? t("automations.detail.runDisabledPaused")
        : githubOnly && item.state === "paused"
          ? t("automations.detail.runDisabledPausedGitHub")
          : t("automations.service.errors.AUTOMATION_NOT_ENABLED")
      : "";
  return {
    resyncing,
    syncFailed: item.syncState === "failed" && !resyncing,
    activeRun,
    runPending,
    githubOnly,
    runDisabled: !canRun || runPending,
    runDisabledReason,
    /** `reveal` shows the run in the run history when it has no conversation to open yet. */
    viewRun(reveal: () => void) {
      if (activeRun?.routerConversationId) void service.openResult(activeRun);
      else reveal();
    },
  };
}

/** The "…" button with its menu, and the delete confirmation that opens from the same button. */
export function AutomationActionsMenu({
  item,
  size = "icon",
  className = "inline-flex",
  disabled,
  leading,
  children,
  onCloseAutoFocus,
}: {
  item: Snapshot<Automation>;
  size?: "icon" | "icon-sm";
  className?: string;
  disabled?: boolean;
  /** Items above Edit. */
  leading?: (closeMenu: () => void) => ReactNode;
  /** Items between Duplicate and Delete. */
  children?: ReactNode;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useDokodI18n();
  const { state, service } = useAutomations();
  const { runPending, resyncing } = useAutomationActions(item);
  const [open, setOpen] = useState(false);
  // The list and the detail can both show this automation; only the one that was asked confirms.
  const [asked, setAsked] = useState(false);
  const confirming = asked && state.deleting?.id === item.id;
  const busy = runPending || resyncing;
  return (
    <ConfirmPopover
      open={confirming}
      onOpenChange={(open) => {
        if (open) return;
        setAsked(false);
        service.cancelDelete();
      }}
      tone="destructive"
      title={t("automations.page.deleteDialogTitle")}
      description={t("automations.page.deleteDialogDescription", {
        title: item.title,
      })}
      confirmLabel={t("automations.page.deleteConfirm")}
      cancelLabel={t("automations.page.deleteCancel")}
      onConfirm={() => {
        setAsked(false);
        void service.confirmDelete();
      }}
      anchor={
        <span className={className} data-confirming={confirming || undefined}>
          <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size={size}
                disabled={disabled}
                aria-label={t("automations.detail.moreActionsAria", {
                  title: item.title,
                })}
              >
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onCloseAutoFocus={(event) => {
                if (service.store.deleting?.id === item.id) {
                  event.preventDefault();
                }
                onCloseAutoFocus?.(event);
              }}
            >
              {leading?.(() => setOpen(false))}
              <DropdownMenuItem
                disabled={busy}
                onSelect={() => service.edit(item.id)}
              >
                <EditIcon />
                {t("common.actions.edit")}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={busy}
                onSelect={() => service.duplicate(item.id)}
              >
                <CopyIcon />
                {t("automations.detail.duplicate")}
              </DropdownMenuItem>
              {children}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                disabled={busy}
                onSelect={() => requestAnimationFrame(() => {
                  service.requestDelete(item.id);
                  setAsked(service.store.deleting?.id === item.id);
                })}
              >
                <DeleteIcon />
                {t("automations.detail.delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      }
    />
  );
}

/** Everything the detail offers, from a list row and without opening the automation. */
export function AutomationRowMenu({
  item,
  disabled,
  onOpen,
  onRevealRun,
  onAskAssistant,
}: {
  item: Snapshot<Automation>;
  disabled: boolean;
  onOpen: (id: string) => void;
  onRevealRun: (id: string) => void;
  onAskAssistant: (item: Snapshot<Automation>) => void;
}) {
  const { t } = useDokodI18n();
  const revealRun = useRef(false);
  return (
    <AutomationActionsMenu
      item={item}
      size="icon-sm"
      className="automation-rule-menu"
      disabled={disabled}
      leading={(closeMenu) => (
        <RowRunItems
          item={item}
          onCloseMenu={closeMenu}
          onShowRun={() => {
            revealRun.current = true;
            onOpen(item.id);
          }}
        />
      )}
      onCloseAutoFocus={(event) => {
        // The closing menu takes the focus back while the pointer is on it, so the run waits for it to go.
        if (!revealRun.current) return;
        revealRun.current = false;
        event.preventDefault();
        onRevealRun(item.id);
      }}
    >
      {/* The page plays the sound for this one. */}
      <DropdownMenuItem sound={false} onSelect={() => onAskAssistant(item)}>
        <AssistantMonochromeIcon size={16} aria-hidden />
        {t("automations.detail.sendToAssistant")}
      </DropdownMenuItem>
    </AutomationActionsMenu>
  );
}

/** Mounts with the open menu. */
function RowRunItems({ item, onCloseMenu, onShowRun }: {
  item: Snapshot<Automation>;
  onCloseMenu: () => void;
  onShowRun: () => void;
}) {
  const { t } = useDokodI18n();
  const { state, service } = useAutomations();
  const selected = state.selectedId === item.id;
  const { resyncing, syncFailed, activeRun, runDisabled, runDisabledReason, viewRun } = useAutomationActions(item);
  // Runs are only followed for the open automation. Until this read returns, a known run may be over,
  // and "View run" must not turn into "Run now" under the pointer.
  const [checking, setChecking] = useState(!selected);
  useEffect(() => {
    let current = true;
    void service.checkRuns(item.id).finally(() => {
      if (current) setChecking(false);
    });
    return () => {
      current = false;
    };
  }, [service, item.id]);
  const enabled = item.state === "enabled";
  return (
    <>
      {syncFailed && (
        <DropdownMenuItem onSelect={() => void service.resync(item.id)}>
          <RefreshIcon />
          {t("automations.detail.resync")}
        </DropdownMenuItem>
      )}
      {activeRun ? (
        <DropdownMenuItem
          disabled={checking}
          onSelect={() => viewRun(onShowRun)}
        >
          <EyeIcon />
          {t("automations.detail.viewRun")}
        </DropdownMenuItem>
      ) : runDisabled ? (
        <RunUnavailableItem reason={runDisabledReason} onCloseMenu={onCloseMenu} />
      ) : (
        <DropdownMenuItem
          onSelect={() => void service.command(item.id, "run")}
        >
          <PlayIcon />
          {t("automations.detail.runNow")}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        disabled={resyncing}
        onSelect={() => void service.command(item.id, enabled ? "pause" : "resume")}
      >
        {enabled ? <PauseIcon /> : <RecentLinedIcon />}
        {enabled ? t("common.mediaPlayer.pause") : t("common.actions.enable")}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
    </>
  );
}

/** "Run now" when it cannot run. It still takes the highlight, from the pointer or the keyboard, to say why. */
function RunUnavailableItem({ reason, onCloseMenu }: { reason: string; onCloseMenu: () => void }) {
  const { t } = useDokodI18n();
  const [highlighted, setHighlighted] = useState(false);
  return (
    <Tooltip open={highlighted}>
      <TooltipTrigger asChild>
        <DropdownMenuItem
          aria-disabled
          sound={false}
          className="cursor-default text-[var(--text-disabled)]"
          onFocus={() => setHighlighted(true)}
          onBlur={() => setHighlighted(false)}
          onSelect={(event) => event.preventDefault()}
        >
          <PlayIcon />
          {t("automations.detail.runNow")}
        </DropdownMenuItem>
      </TooltipTrigger>
      {/* Escape reaches only the topmost layer, which is this one. */}
      <TooltipContent
        side="right"
        onEscapeKeyDown={() => {
          setHighlighted(false);
          onCloseMenu();
        }}
      >
        {reason}
      </TooltipContent>
    </Tooltip>
  );
}
