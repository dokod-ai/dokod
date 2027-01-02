import "./agentModelSources.css";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { Badge } from "@dokod/ui-system/components/badge";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import { toast } from "@dokod/ui-system/components/sonner";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { playUiSound } from "@dokod/ui-system/sound";
import {
  ArrowUpRightIcon,
  CloseIcon,
  DeleteIcon,
  GripVerticalIcon,
  LaptopLinedIcon,
  MoreHorizontalIcon,
  RetryLinedIcon,
  UserLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { AgentTileAvatar } from "../../../shared/chat/agentArtwork";
import { CloudComputerIcon } from "../../../shared/WorkbenchSurfaceIcons";
import {
  ModelSourceKeyGlyph,
} from "../../../shared/chat/ModelSource";
import type { SwitchActiveModelToOfficialResult } from "../../../shared/AssistantRoutingInlineLink";
import {
  type AgentManagementService,
  type Computer,
  type AssistantAgentRole,
  type ManagedAgent,
} from "../contract";
import { agentBusyView } from "../domain/agentChange";
import { agentSignedInToastId, primaryConfiguredToastShown } from "../../../shared/agentSignInToast";
import {
  actionErrorMessage,
  actionPending,
  computerInstallationAction,
  computerOnline,
  computerStarting,
  installationProgressPhase,
  installationStatusLabel,
  isInstalled,
} from "../domain/installation";
import { AgentBusyPrompt } from "./AgentBusyPrompt";
import { AgentModelSources } from "./AgentModelSources";
import { formatPlanBadge, isAccentPlan } from "../domain/plan";
import { AgentOfficialAccount, finishedLoginLabelKey } from "./AgentOfficialAccount";
import { InstallationStatusIndicator } from "./InstallationStatus";
import {
  displayRemainingPercent,
  hasRemainingOfficialQuota,
  orderUsageWindows,
  remainingUsagePercent,
  selectCompactUsageWindows,
  usageRemainingLevel,
} from "../domain/usageLimits";
import { formatLocaleDateTime, useDokodI18n } from "../../../i18n";
import { ErrorStateAction, WorkbenchError } from "../../../shared/WorkbenchError";
import { IAgentWorkbench } from "../../agent/contract";
import { IComputerDirectory } from "../../computer-directory/contract";
import type { WorkRegion } from "../../work-region/contract";
import {
  IRouterMigrationService,
  type RouterOwnershipCheck,
} from "../../assistant/contract";
import {
  RouterMigrationSection,
  routerMigrationCandidateKey,
  type RouterMigrationAction,
  type RouterMigrationCandidate,
} from "../../assistant/presentation/RouterMigrationSection";
import "./agentCard.css";

type ConfirmAction = "upgrade" | "retry";

type AgentUnavailableKind =
  | "authentication_required"
  | "credential_missing"
  | "source_incompatible"
  | "no_source";

interface AgentUnavailableReason {
  readonly kind: AgentUnavailableKind;
  readonly short: string;
  readonly detail: string;
}

function sourceDisplayRank(kind: string): number {
  return kind === "official_subscription" ? 0 : 1;
}

function usagePercentLabel(usedPercent: number): number | string {
  const percent = displayRemainingPercent(usedPercent);
  return percent === 0 && remainingUsagePercent(usedPercent) > 0 ? "<1" : percent;
}

const compactUsageTimeFormat: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
};

function isComputerBooting(computer: Computer): boolean {
  return computerStarting(computer) && !computer.startupErrorCode;
}

/** Shared status & model source computation used identically by AgentCard and AgentConfigDrawer. */
function useAgentStatusModel({
  computer,
  managed,
  directoryReady,
}: {
  computer: Computer;
  managed: ManagedAgent;
  directoryReady: boolean;
}) {
  const { t } = useDokodI18n();
  const managedState = usePaneSnapshot(managed.store);
  const accountState = usePaneSnapshot(managed.account.store);
  const sourcesState = usePaneSnapshot(managed.sources.store);
  const workbench = useService(IAgentWorkbench);
  const mgmtState = usePaneSnapshot(workbench.management.store);

  const installed = isInstalled(managedState.management.state);
  const pendingAction = actionPending(managedState.action);
  const busy = managedState.operation.phase !== "idle" || pendingAction;
  const submitting =
    managedState.operation.phase === "submitting" &&
    (managedState.operation.kind === "install" ||
      managedState.operation.kind === "uninstall");
  const status = installationStatusLabel(
    managedState.management,
    managedState.action,
    managedState.operation,
    undefined,
    computer,
  );
  const progressPhase = installationProgressPhase(
    managedState.management,
    managedState.action,
    managedState.operation,
    undefined,
    computer,
  );
  const inProgress = !!progressPhase || submitting || pendingAction;
  const uninstalling = progressPhase === "uninstalling";
  const failed = !inProgress && managedState.management.state === "failed";
  const available = managedState.availability.status === "available";

  const officialSignedOut =
    accountState.status === "signed_out" ||
    (accountState.status === "unknown" &&
      managedState.management.account === "signed_out");
  const officialSignedIn =
    !officialSignedOut &&
    (accountState.status === "signed_in" ||
      managedState.management.account === "signed_in");
  const hasOfficialBound = managedState.sourceSummary.some(
    (source) => source.kind === "official_subscription",
  );
  const officialUnknown =
    hasOfficialBound && !officialSignedOut && !officialSignedIn;
  const officialLoginPending =
    accountState.login?.state === "pending" || accountState.busy === "login";
  const officialLoginSupported =
    !accountState.unsupported &&
    (accountState.loginMethods.length > 0 || officialLoginPending);
  const showOfficialLoginChip =
    installed && !officialSignedIn && officialLoginSupported;

  const displaySources = (
    officialSignedOut
      ? managedState.sourceSummary.filter(
          (source) => source.kind !== "official_subscription",
        )
      : [...managedState.sourceSummary]
  ).sort(
    (left, right) =>
      sourceDisplayRank(left.kind) - sourceDisplayRank(right.kind),
  );
  const nonOfficialSources = displaySources.filter(
    (source) => source.kind !== "official_subscription",
  );
  const hasUsableCustomSource =
    available &&
    nonOfficialSources.some((source) => {
      if (source.kind !== "api") return false;
      const detail =
        sourcesState.sources.find(
          (item) => item.modelSourceId === source.modelSourceId,
        ) ??
        mgmtState.sources.find(
          (item) => item.modelSourceId === source.modelSourceId,
        );
      if (!detail) return true;
      return Boolean(detail.baseUrl.trim());
    });
  const hasAlternativeSource =
    officialSignedIn || officialUnknown || hasUsableCustomSource;
  const hasUsableModelSource =
    !directoryReady ||
    hasAlternativeSource;
  const effectiveAvailable = available && hasUsableModelSource;

  const computerSleeping =
    directoryReady &&
    installed &&
    !inProgress &&
    !computerOnline(computer) &&
    !isComputerBooting(computer);

  const unavailableReason: AgentUnavailableReason | null = (() => {
    if (!installed || effectiveAvailable) return null;
    if (managedState.availability.status === "unavailable") {
      switch (managedState.availability.reason) {
        case "authentication_required":
          return {
            kind: "authentication_required",
            short: t("computers.management.card.unavailableReasons.authenticationRequiredShort"),
            detail: t("computers.management.card.unavailableReasons.authenticationRequiredDetail"),
          };
        case "credential_missing":
          return {
            kind: "credential_missing",
            short: t("computers.management.card.unavailableReasons.credentialMissingShort"),
            detail: t("computers.management.card.unavailableReasons.credentialMissingDetail"),
          };
        case "source_incompatible":
          return {
            kind: "source_incompatible",
            short: t("computers.management.card.unavailableReasons.sourceIncompatibleShort"),
            detail: t("computers.management.card.unavailableReasons.sourceIncompatibleDetail"),
          };
        case "no_source":
          return {
            kind: "no_source",
            short: t("computers.management.card.unavailableReasons.noSourceShort"),
            detail: t("computers.management.card.unavailableReasons.noSourceDetail"),
          };
        default:
          break;
      }
    }
    if (!hasUsableModelSource) {
      return {
        kind: "no_source",
        short: t("computers.management.card.unavailableReasons.noSourceShort"),
        detail: t("computers.management.card.unavailableReasons.noSourceDetail"),
      };
    }
    return null;
  })();

  return {
    managedState,
    accountState,
    installed,
    busy,
    status,
    progressPhase,
    inProgress,
    uninstalling,
    failed,
    effectiveAvailable,
    hasUsableCustomSource,
    computerSleeping,
    unavailableReason,
    officialSignedOut,
    officialSignedIn,
    hasOfficialBound,
    officialLoginPending,
    officialLoginSupported,
    showOfficialLoginChip,
    displaySources,
    nonOfficialSources,
    hasAlternativeSource,
  };
}

/** Shared uninstall dialog with Router migration safety protection for both AgentCard and AgentConfigDrawer. */
function AgentUninstallDialog({
  open,
  onOpenChange,
  computer,
  computerName,
  managed,
  onUninstalled,
  layer,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  computer: Computer;
  computerName: string;
  managed: ManagedAgent;
  onUninstalled?: () => void;
  layer?: "default" | "nested";
}) {
  const { t } = useDokodI18n();
  const managedState = usePaneSnapshot(managed.store);
  const label = managed.label || managed.ref.agentKey;
  const needsWake = computerInstallationAction(computer) === "confirm-wake";
  const busy = managedState.operation.phase !== "idle" || actionPending(managedState.action);

  const [uninstallOwnership, setUninstallOwnership] =
    useState<RouterOwnershipCheck>({ status: "unaffected" });
  const [uninstallOwnershipAttempt, setUninstallOwnershipAttempt] = useState(0);
  const [uninstallMigrationAction, setUninstallMigrationAction] =
    useState<RouterMigrationAction>("migrate");
  const [uninstallMigrationKey, setUninstallMigrationKey] = useState("");
  const [uninstallMigrationBusy, setUninstallMigrationBusy] = useState(false);
  const [uninstallMigrationError, setUninstallMigrationError] = useState("");
  const uninstallMigrationInitRef = useRef(false);
  const uninstallAffectsRouterRef = useRef(false);

  const workbench = useService(IAgentWorkbench);
  const mgmtState = usePaneSnapshot(workbench.management.store);
  const directoryState = usePaneSnapshot(useService(IComputerDirectory).store);
  const routerMigration = useService(IRouterMigrationService);

  const agentMigrationCandidates = useMemo<readonly RouterMigrationCandidate[]>(() => {
    if (!open || uninstallOwnership.status !== "affects_router") return [];
    void directoryState.directory.computers;
    void mgmtState.agentsByComputer;
    return routerMigration.candidatesForAgentUninstall(
      managed.ref.computerId,
      managed.ref.agentKey,
      computerName,
    );
  }, [
    computerName,
    open,
    managed.ref.agentKey,
    managed.ref.computerId,
    mgmtState.agentsByComputer,
    directoryState.directory.computers,
    routerMigration,
    uninstallOwnership.status,
  ]);

  const usableMigrationCandidates = useMemo(
    () => agentMigrationCandidates.filter((item) => !item.unavailable),
    [agentMigrationCandidates],
  );

  useEffect(() => {
    if (!open) {
      setUninstallOwnership({ status: "unaffected" });
      setUninstallMigrationError("");
      setUninstallMigrationBusy(false);
      uninstallMigrationInitRef.current = false;
      return;
    }
    const controller = new AbortController();
    setUninstallOwnership({ status: "loading" });
    setUninstallMigrationError("");
    void routerMigration
      .inspectAgentOwnership(
        managed.ref.computerId,
        managed.ref.agentKey,
        controller.signal,
      )
      .then((result) => {
        if (!controller.signal.aborted) {
          setUninstallOwnership(result);
        }
      });
    return () => controller.abort();
  }, [
    open,
    managed.ref.agentKey,
    managed.ref.computerId,
    routerMigration,
    uninstallOwnershipAttempt,
  ]);

  useEffect(() => {
    if (!open || uninstallOwnership.status !== "affects_router") return;
    if (!uninstallMigrationInitRef.current) {
      uninstallMigrationInitRef.current = true;
      if (usableMigrationCandidates.length > 0) {
        setUninstallMigrationAction("migrate");
        setUninstallMigrationKey(
          routerMigrationCandidateKey(usableMigrationCandidates[0]!),
        );
      } else {
        setUninstallMigrationAction("fallback");
        setUninstallMigrationKey("");
      }
      return;
    }
    if (usableMigrationCandidates.length === 0) {
      setUninstallMigrationAction("fallback");
      setUninstallMigrationKey("");
      return;
    }
    setUninstallMigrationKey((current) =>
      usableMigrationCandidates.some(
        (item) => routerMigrationCandidateKey(item) === current,
      )
        ? current
        : routerMigrationCandidateKey(usableMigrationCandidates[0]!),
    );
  }, [usableMigrationCandidates, open, uninstallOwnership.status]);

  useEffect(() => {
    if (!uninstallAffectsRouterRef.current) return;
    if (managedState.management.state === "not_installed") {
      uninstallAffectsRouterRef.current = false;
      routerMigration.notifyRouterEnvironmentChanged();
    }
  }, [managedState.management.state, routerMigration]);

  return (
    <ConfirmationDialog
      layer={layer}
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && uninstallMigrationBusy) return;
        onOpenChange(nextOpen);
      }}
      title={
        needsWake
          ? t("computers.management.card.uninstallWakeTitle", { label })
          : t("computers.management.card.uninstallTitle", { label })
      }
      description={
        needsWake
          ? t("computers.management.card.uninstallWakeDescription")
          : t("computers.management.card.uninstallDescription")
      }
      cancelLabel={t("common.actions.cancel")}
      confirmLabel={
        needsWake
          ? t("computers.management.card.uninstallWakeConfirm")
          : t("computers.management.card.uninstallConfirm")
      }
      tone="destructive"
      confirmBusy={busy || uninstallMigrationBusy}
      confirmDisabled={
        uninstallOwnership.status === "loading" ||
        uninstallOwnership.status === "error" ||
        (uninstallOwnership.status === "affects_router" &&
          uninstallMigrationAction === "migrate" &&
          !usableMigrationCandidates.some(
            (item) => routerMigrationCandidateKey(item) === uninstallMigrationKey,
          ))
      }
      onConfirm={() => {
        if (
          uninstallOwnership.status === "loading" ||
          uninstallOwnership.status === "error"
        ) {
          return;
        }
        const affectsRouter = uninstallOwnership.status === "affects_router";
        void (async () => {
          const clearingRouterProfile = affectsRouter && uninstallMigrationAction === "fallback";
          if (affectsRouter && uninstallMigrationAction === "migrate") {
            const target = usableMigrationCandidates.find(
              (candidate) =>
                routerMigrationCandidateKey(candidate) === uninstallMigrationKey,
            );
            if (!target) {
              setUninstallMigrationError(t("assistant.errors.selectTargetPrompt"));
              return;
            }
            setUninstallMigrationError("");
            setUninstallMigrationBusy(true);
            try {
              const result = await routerMigration.migrateRouterTarget({
                computerId: target.computerId,
                agentKey: target.agentKey,
              });
              if (!result.ok) {
                setUninstallMigrationError(
                  result.error || t("assistant.errors.dokodUnavailable"),
                );
                return;
              }
            } finally {
              setUninstallMigrationBusy(false);
            }
            uninstallAffectsRouterRef.current = true;
          } else if (clearingRouterProfile) {
            uninstallAffectsRouterRef.current = true;
          }
          onOpenChange(false);
          onUninstalled?.();
          await managed.uninstall(
            clearingRouterProfile ? { clearRouterProfile: true } : undefined,
          );
          if (affectsRouter) {
            routerMigration.notifyRouterEnvironmentChanged();
            if (clearingRouterProfile && !managed.store.error && !managed.store.agentBusy) {
              toast.message(t("assistant.routerMigration.routerResetToast"));
            }
          }
        })();
      }}
    >
      <RouterMigrationSection
        mode="uninstall-agent"
        ownership={uninstallOwnership}
        onRetryOwnership={() => setUninstallOwnershipAttempt((n) => n + 1)}
        candidates={agentMigrationCandidates}
        action={uninstallMigrationAction}
        selectedKey={uninstallMigrationKey}
        onActionChange={setUninstallMigrationAction}
        onSelectTarget={setUninstallMigrationKey}
        disabled={busy || uninstallMigrationBusy}
        error={uninstallMigrationError}
      />
    </ConfirmationDialog>
  );
}

function ModelSourceRowSkeleton({ labelWidth = "w-16", metaWidth = "w-9" }: { labelWidth?: string; metaWidth?: string }) {
  return (
    <div
      aria-hidden="true"
      className="flex h-[22px] min-w-0 items-center justify-between gap-2"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <Skeleton className="size-3.5 shrink-0 rounded-sm" />
        <Skeleton className={`h-3 rounded-sm ${labelWidth}`} />
      </span>
      <Skeleton className={`h-3 shrink-0 rounded-sm ${metaWidth}`} />
    </div>
  );
}

function UpgradeAvailableGlyph() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 14 14"
      className="dokod-line-icon dokod-agent-upgrade-icon"
      fill="none"
    >
      <path
        d="M7 10.75V3.5M4 6.25 7 3.25l3 3"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** One Agent card in the Agent-first grid. Never wakes or probes offline sandboxes. */
export function AgentCard({
  computer,
  computerName,
  dispatchable,
  managed,
  directoryReady,
  focused,
  canReorder = true,
  spotlightNonce,
  assistantRole = null,
  suppressLoginToast = false,
  onOpenAssistantSettings,
  onReturnToDoko,
  onSwitchPrimaryAgent,
  onPreloadPrimaryAgent,
  wrapDragHandle,
  onOpenConfig,
}: {
  computer: Computer;
  computerName: string;
  dispatchable?: boolean;
  managed: ManagedAgent;
  directoryReady: boolean;
  focused: boolean;
  canReorder?: boolean;
  spotlightNonce?: number;
  assistantRole?: AssistantAgentRole | null;
  /** Suppresses the background sign-in toast while this Agent's inline config drawer is open. */
  suppressLoginToast?: boolean;
  onOpenAssistantSettings?: () => void;
  /** Returns to doko Home after signing into an Agent so new users can start chatting immediately. */
  onReturnToDoko?: () => void;
  /**
   * In-place primary router switcher handler triggered when clicking the
   * `当前主控` / `切换主控` pill. Pass `null` to explicitly disable fallback
   * navigation to Assistant settings.
   */
  onSwitchPrimaryAgent?: (() => void) | null;
  onPreloadPrimaryAgent?: () => void;
  wrapDragHandle?: (content: ReactNode) => ReactNode;
  onOpenConfig(options?: { startOfficialLogin?: boolean; focusOfficial?: boolean }): void;
}) {
  const { t } = useDokodI18n();
  const statusModel = useAgentStatusModel({ computer, managed, directoryReady });
  const {
    managedState,
    accountState,
    installed,
    busy,
    status,
    progressPhase,
    inProgress,
    uninstalling,
    failed,
    effectiveAvailable,
    computerSleeping,
    unavailableReason,
    officialSignedIn,
    officialSignedOut,
    officialLoginPending,
    showOfficialLoginChip,
    displaySources,
    nonOfficialSources,
  } = statusModel;

  const officialAccountName =
    accountState.status === "signed_out" ? "" : accountState.accountLabel.trim();
  const officialPlanLabel = officialSignedIn ? formatPlanBadge(accountState.plan) : "";
  const officialPlanAccent = isAccentPlan(officialPlanLabel);
  const officialUsageWindows = useMemo(
    () =>
      officialSignedIn
        ? orderUsageWindows(
            accountState.usageLimits?.windows ?? [],
            managed.ref.agentKey,
          )
        : [],
    [officialSignedIn, accountState.usageLimits?.windows, managed.ref.agentKey],
  );
  const compactUsageItems = useMemo(() => {
    const picked = selectCompactUsageWindows(
      officialUsageWindows,
      managed.ref.agentKey,
    );
    return picked.map((w) => {
      const percent = displayRemainingPercent(w.usedPercent);
      const shortLabel =
        w.kind === "session" &&
        typeof w.windowMinutes === "number" &&
        w.windowMinutes >= 60 &&
        w.windowMinutes % 60 === 0
          ? t("computers.management.officialAccount.usageWindowHoursShort", {
              count: Math.round(w.windowMinutes / 60),
            })
          : w.kind === "weekly"
            ? t("computers.management.officialAccount.usageWeeklyShort")
            : w.kind === "monthly"
              ? t("computers.management.officialAccount.usageMonthlyShort")
              : w.scope ||
                (w.kind === "session"
                  ? t("computers.management.officialAccount.usageSession")
                  : w.id);
      return {
        id: w.id,
        shortLabel,
        percent,
        percentLabel: usagePercentLabel(w.usedPercent),
        level: usageRemainingLevel(percent),
      };
    });
  }, [officialUsageWindows, managed.ref.agentKey, t]);

  const usageLimitsTooltip = useMemo(() => {
    if (officialUsageWindows.length === 0) return "";
    const lines = officialUsageWindows.map((w) => {
      const base =
        w.kind === "session" &&
        typeof w.windowMinutes === "number" &&
        w.windowMinutes >= 60 &&
        w.windowMinutes % 60 === 0
          ? t("computers.management.officialAccount.usageWindowHours", {
              count: Math.round(w.windowMinutes / 60),
            })
          : w.kind === "weekly"
            ? t("computers.management.officialAccount.usageWeekly")
            : w.kind === "monthly"
              ? t("computers.management.officialAccount.usageMonthly")
              : w.kind === "session"
                ? t("computers.management.officialAccount.usageSession")
                : w.id;
      const period = w.scope ? `${base} / ${w.scope}` : base;
      const summary = t("computers.management.officialAccount.usageSummary", {
        period,
        percent: usagePercentLabel(w.usedPercent),
      });
      if (!w.resetsAt) return summary;
      const resetText = t("computers.management.officialAccount.usageResets", {
        time: formatLocaleDateTime(w.resetsAt, compactUsageTimeFormat),
      });
      return `${summary} (${resetText})`;
    });
    if (accountState.usageLimits?.checkedAt) {
      lines.push(
        t("computers.management.officialAccount.usageCheckedAt", {
          time: formatLocaleDateTime(accountState.usageLimits.checkedAt, compactUsageTimeFormat),
        }),
      );
    }
    return lines.join("\n");
  }, [officialUsageWindows, accountState.usageLimits?.checkedAt, t]);
  const cardRef = useRef<HTMLElement>(null);
  const label = managed.label || managed.ref.agentKey;
  const needsWake = computerInstallationAction(computer) === "confirm-wake";
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [removalMounted, setRemovalMounted] = useState(false);
  if (confirmRemoval && !removalMounted) {
    setRemovalMounted(true);
  }
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [confirmActionMounted, setConfirmActionMounted] = useState(false);
  if (confirmAction === "upgrade" && !managedState.management.upgradeAvailable) {
    setConfirmAction(null);
  } else if (confirmAction !== null && !confirmActionMounted) {
    setConfirmActionMounted(true);
  }
  const [menuOpen, setMenuOpen] = useState(false);

  const hasPendingLogin = accountState.login?.state === "pending";
  useEffect(() => {
    if (installed && hasPendingLogin) return managed.observe();
  }, [installed, hasPendingLogin, managed]);

  useEffect(() => {
    if (directoryReady) return managed.watch();
  }, [managed, directoryReady]);

  const prevOfficialLoginRef = useRef<{
    inProgress: boolean;
    cancellation: number;
  }>({
    inProgress: officialLoginPending,
    cancellation: accountState.loginCancellationRevision ?? 0,
  });
  useEffect(() => {
    const prev = prevOfficialLoginRef.current;
    const cancellation = accountState.loginCancellationRevision ?? 0;
    prevOfficialLoginRef.current = { inProgress: officialLoginPending, cancellation };
    if (!directoryReady || !installed || !prev.inProgress || officialLoginPending || officialSignedIn || focused) {
      return;
    }
    const login = accountState.login;
    if (cancellation !== prev.cancellation || login?.state === "cancelled") {
      return;
    }
    const failureText =
      login && (login.state === "failed" || login.state === "expired")
        ? t(finishedLoginLabelKey(login))
        : accountState.mutationError?.kind === "login"
          ? accountState.mutationError.message
          : accountState.error;
    if (failureText) {
      toast.error(failureText);
    }
  }, [
    directoryReady,
    installed,
    officialLoginPending,
    officialSignedIn,
    focused,
    accountState.login,
    accountState.loginCancellationRevision,
    accountState.mutationError,
    accountState.error,
    t,
  ]);

  const prevOfficialSignedInRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (!directoryReady || !installed) return;
    const prev = prevOfficialSignedInRef.current;
    prevOfficialSignedInRef.current = officialSignedIn;
    if (prev === false && officialSignedIn && !suppressLoginToast && !primaryConfiguredToastShown(managed.ref)) {
      toast.success(t("computers.management.card.loginSuccessForDoko", { label }), {
        id: agentSignedInToastId(managed.ref),
        action: onReturnToDoko
          ? {
              label: t("computers.management.card.returnToDoko"),
              onClick: onReturnToDoko,
            }
          : onOpenAssistantSettings
            ? {
                label: t("computers.management.card.openDokoSettings"),
                onClick: onOpenAssistantSettings,
              }
            : undefined,
      });
    }
  }, [directoryReady, installed, officialSignedIn, suppressLoginToast, label, managed.ref, onOpenAssistantSettings, onReturnToDoko, t]);

  useEffect(() => {
    if (!focused) return;
    cardRef.current?.scrollIntoView({ block: "nearest" });
  }, [focused]);

  useEffect(() => {
    if (!spotlightNonce) return;
    const el = cardRef.current;
    if (!el) return;
    el.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "center",
    });
    el.removeAttribute("data-spotlight");
    void el.offsetWidth;
    el.setAttribute("data-spotlight", "true");
    const timer = window.setTimeout(() => {
      el.removeAttribute("data-spotlight");
    }, 1300);
    return () => {
      window.clearTimeout(timer);
      el.removeAttribute("data-spotlight");
    };
  }, [spotlightNonce]);

  const showOfficialRow = installed && (officialSignedIn || showOfficialLoginChip);
  const maxOtherRows = showOfficialRow ? 2 : 3;
  const visibleOtherSources = nonOfficialSources.slice(0, maxOtherRows);
  const hiddenSourceCount = Math.max(
    0,
    nonOfficialSources.length - visibleOtherSources.length,
  );
  const showOfficialUsage = officialSignedIn && compactUsageItems.length > 0;
  const sourcesLoading = !directoryReady;
  const missingSources = installed && directoryReady && displaySources.length === 0;

  // A refused install leaves nothing on the computer: the card says so, why, and offers it again.
  const refused = !inProgress && managedState.management.state === "not_installed" && Boolean(managedState.error);

  const triggerAction = (kind: ConfirmAction) => {
    if (kind === "upgrade" || needsWake) {
      requestAnimationFrame(() => setConfirmAction(kind));
      return;
    }
    void managed.retry();
  };

  const progressStepMeta =
    progressPhase === "waking"
      ? "1/3"
      : progressPhase === "downloading"
        ? "2/3"
        : progressPhase === "uninstalling"
          ? t("computers.management.card.keepAccountHint")
          : "3/3";

  const canTakeTasks =
    directoryReady &&
    dispatchable &&
    installed &&
    !inProgress &&
    effectiveAvailable &&
    (statusModel.hasUsableCustomSource ||
      (officialSignedIn && hasRemainingOfficialQuota(officialUsageWindows, Date.now())));

  // The sign-in button on this card already says what is missing.
  const signInTellsWhy =
    showOfficialLoginChip &&
    (unavailableReason?.kind === "authentication_required" || unavailableReason?.kind === "no_source");
  const statusBadge =
    !inProgress && !failed && installed && !effectiveAvailable && !signInTellsWhy
      ? (() => {
          const statusAriaLabel = unavailableReason
            ? t("computers.management.card.unavailableWithReason", {
                reason: unavailableReason.short,
              })
            : t("computers.management.card.unavailable");
          const tooltipLabel =
            unavailableReason?.detail ??
            t("computers.management.card.unavailable");
          const indicator = (
            <span
              role="status"
              aria-label={statusAriaLabel}
              data-tone="warn"
              className="dokod-agent-quiet-status inline-flex size-6 items-center justify-center"
            >
              <StatusDot
                tone="amber"
                size="xs"
                className="dokod-agent-status-dot dokod-agent-status-dot--warn"
              />
            </span>
          );
          return <QuickTooltip label={tooltipLabel}>{indicator}</QuickTooltip>;
        })()
      : null;

  const primaryBadgeClick =
    onSwitchPrimaryAgent !== undefined
      ? onSwitchPrimaryAgent
      : onOpenAssistantSettings;

  const showDokoRoleBadge =
    installed &&
    !uninstalling &&
    (assistantRole === "primary" ||
      assistantRole === "backup" ||
      (assistantRole === "configured" && Boolean(primaryBadgeClick)));

  const dokoRoleAttr = assistantRole === "backup" ? "backup" : "primary";
  const dokoRoleTooltip =
    assistantRole === "configured"
      ? t("computers.management.card.dokoSwitchPrimaryBadge")
      : assistantRole === "backup"
        ? t("computers.management.card.dokoBackupTooltip")
        : t("computers.management.card.dokoPrimaryTooltip");
  const dokoRoleRestingLabel =
    assistantRole === "configured"
      ? t("computers.management.card.dokoSwitchPrimaryBadge")
      : assistantRole === "backup"
        ? t("computers.management.card.dokoBackupBadge")
        : t("computers.management.card.dokoPrimaryBadge");

  const dokoRoleBadge = showDokoRoleBadge ? (
    <QuickTooltip
      side="top"
      contentClassName="max-w-[260px] rounded-[var(--radius-control)] px-2.5 py-1.5 text-left"
      label={dokoRoleTooltip}
    >
      {primaryBadgeClick ? (
        <button
          type="button"
          data-doko-role={dokoRoleAttr}
          aria-label={t("computers.management.card.dokoSwitchPrimaryBadge")}
          className="dokod-agent-doko-badge dokod-agent-doko-badge--interactive shrink-0"
          onMouseEnter={() => onPreloadPrimaryAgent?.()}
          onPointerDown={(event) => {
            event.stopPropagation();
            onPreloadPrimaryAgent?.();
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          onFocus={() => onPreloadPrimaryAgent?.()}
          onClick={(event) => {
            event.stopPropagation();
            playUiSound("tick", { event });
            primaryBadgeClick();
          }}
        >
          {assistantRole === "backup" ? (
            dokoRoleRestingLabel
          ) : (
            <>
              <span className="dokod-agent-doko-badge__resting">
                {dokoRoleRestingLabel}
              </span>
              <span className="dokod-agent-doko-badge__hover" aria-hidden="true">
                {t("computers.management.card.dokoSwitchPrimaryBadge")}
              </span>
            </>
          )}
        </button>
      ) : (
        <Badge
          variant="pending"
          data-doko-role={dokoRoleAttr}
          className="dokod-agent-doko-badge shrink-0"
        >
          {dokoRoleRestingLabel}
        </Badge>
      )}
    </QuickTooltip>
  ) : null;

  const confirmTitle =
    confirmAction === "upgrade"
      ? needsWake
        ? t("computers.management.card.wakeUpgradeTitle", { label })
        : managedState.management.availableAgentVersion
          ? t("computers.management.card.upgradeConfirmTitleWithVersion", {
              label,
              version: managedState.management.availableAgentVersion,
            })
          : t("computers.management.card.upgradeConfirmTitle", { label })
      : t("computers.management.card.wakeRetryTitle", { label });
  const confirmDescription =
    confirmAction === "upgrade" && !needsWake
      ? t("computers.management.card.upgradeConfirmDescription")
      : t("computers.management.card.wakeDescription");
  const confirmLabel =
    confirmAction === "upgrade"
      ? needsWake
        ? t("computers.management.card.wakeConfirmUpgrade")
        : t("computers.management.card.upgradeConfirm")
      : t("computers.management.card.wakeConfirmRetry");

  return (
    <>
      <article
        ref={cardRef}
        data-agent={managed.ref.agentKey.trim().toLowerCase().replace(/[_\s]+/gu, "-")}
        data-focused={focused ? "true" : undefined}
        data-sleeping={computerSleeping ? "true" : undefined}
        data-menu-open={menuOpen ? "true" : undefined}
        data-official-signed-in={officialSignedIn ? "true" : undefined}
        data-signed-out={showOfficialLoginChip && nonOfficialSources.length === 0 ? "true" : undefined}
        data-installing={inProgress && !uninstalling ? "true" : undefined}
        data-uninstalling={uninstalling ? "true" : undefined}
        data-failed={failed ? "true" : undefined}
        aria-label={`${label} (${computerName})`}
        className={`dokod-agent-card flex h-full w-full min-w-0 select-none flex-col ${installed && !uninstalling ? "cursor-pointer" : ""}`}
        onPointerEnter={() => {
          if (installed && !uninstalling && managed.sources.store.phase === "idle") {
            void managed.sources.refreshConfiguration();
          }
        }}
        onFocus={() => {
          if (installed && !uninstalling && managed.sources.store.phase === "idle") {
            void managed.sources.refreshConfiguration();
          }
        }}
        onClick={(event) => {
          if (installed && !uninstalling) {
            playUiSound("tick", { event });
            onOpenConfig();
          }
        }}
        onKeyDown={(event) => {
          if (!installed || uninstalling) return;
          if (
            event.target === event.currentTarget &&
            (event.key === "Enter" || event.key === " ")
          ) {
            event.preventDefault();
            event.stopPropagation();
            playUiSound("tick", { event });
            onOpenConfig();
          }
        }}
        tabIndex={installed && !uninstalling ? 0 : undefined}
      >
        <div
          className="dokod-agent-head relative flex min-w-0 items-center gap-2"
        >
          {!inProgress && canReorder && wrapDragHandle ? (
            <span className="dokod-card-drag-btn" aria-hidden="true">
              <GripVerticalIcon aria-hidden size={12} className="size-3" />
            </span>
          ) : null}
          <span className="dokod-agent-avatar-ring shrink-0">
            <AgentTileAvatar
              agentKey={managed.ref.agentKey}
              label={label}
              size={22}
            />
          </span>
          <div
              className="dokod-agent-title-group flex min-w-0 flex-1 flex-col justify-center"
          >
            <div className="dokod-agent-title-row flex min-w-0 items-center gap-1.5">
              <h3 className="dokod-agent-title m-0 min-w-0 truncate">
                {label}
              </h3>
              {canTakeTasks ? (
                <span className="dokod-agent-ready">
                  <span aria-hidden="true">✓</span> {t("computers.management.card.canTakeTasks")}
                </span>
              ) : null}
            </div>
          </div>
          {(() => {
            const hasCardActions =
              !inProgress &&
              (installed || failed || managedState.management.upgradeAvailable);
            if (!statusBadge && !hasCardActions && !dokoRoleBadge) return null;
            return (
              <div className="dokod-agent-head-end flex shrink-0 items-center gap-1">
                {statusBadge || hasCardActions ? (
                  <div
                    data-has-actions={hasCardActions ? "true" : undefined}
                    className="dokod-agent-head-tail shrink-0"
                  >
                    {statusBadge ? (
                      <div className="dokod-agent-head-status flex min-w-0 items-center justify-end">
                        {statusBadge}
                      </div>
                    ) : null}
                    {hasCardActions ? (
                      <div className="dokod-agent-card-actions flex shrink-0 items-center gap-1">
                        <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
                          <DropdownMenuTrigger asChild>
                            <BareIconButton
                              aria-label={t("computers.management.card.moreActionsAria", { label })}
                              title=""
                              size="sm"
                              className="dokod-card-more-btn size-6 shrink-0 text-[var(--text-tertiary)] hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)]"
                              onPointerDown={(event) => event.stopPropagation()}
                              onMouseDown={(event) => event.stopPropagation()}
                              onTouchStart={(event) => event.stopPropagation()}
                              onClick={(event) => event.stopPropagation()}
                            >
                              <MoreHorizontalIcon aria-hidden size={15} className="size-3.5" />
                            </BareIconButton>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            align="end"
                            className="min-w-[164px]"
                            onCloseAutoFocus={(event) => {
                              if (confirmAction !== null) event.preventDefault();
                            }}
                            onPointerDown={(event) => event.stopPropagation()}
                            onMouseDown={(event) => event.stopPropagation()}
                            onTouchStart={(event) => event.stopPropagation()}
                            onClick={(event) => event.stopPropagation()}
                          >
                            {managedState.management.upgradeAvailable ? (
                              <DropdownMenuItem
                                disabled={busy}
                                onSelect={() => triggerAction("upgrade")}
                              >
                                <span className="inline-flex size-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
                                  <UpgradeAvailableGlyph />
                                </span>
                                <span>
                                  {managedState.management.availableAgentVersion
                                    ? t("computers.management.card.upgradeToVersion", {
                                        version: managedState.management.availableAgentVersion,
                                      })
                                    : t("common.actions.upgrade")}
                                </span>
                              </DropdownMenuItem>
                            ) : null}
                            {failed ? (
                              <DropdownMenuItem
                                disabled={busy}
                                onSelect={() => triggerAction("retry")}
                              >
                                <RetryLinedIcon aria-hidden size={15} />
                                <span>{t("common.actions.retry")}</span>
                              </DropdownMenuItem>
                            ) : null}
                            {installed ? (
                              <>
                                {managedState.management.upgradeAvailable || failed ? (
                                  <DropdownMenuSeparator />
                                ) : null}
                                <DropdownMenuItem
                                  variant="destructive"
                                  disabled={busy}
                                  onSelect={() => setConfirmRemoval(true)}
                                >
                                  <DeleteIcon aria-hidden size={15} />
                                  <span>{t("common.actions.uninstall")}</span>
                                </DropdownMenuItem>
                              </>
                            ) : null}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {dokoRoleBadge}
              </div>
            );
          })()}
        </div>

        <div className="dokod-agent-brain-bar">
          {inProgress ? (
            <div role="status" className="my-auto w-full">
              {progressPhase ? (
                <InstallationStatusIndicator
                  layout="card"
                  phase={progressPhase}
                  label={status}
                  meta={progressStepMeta}
                />
              ) : (
                <div className="flex min-h-[38px] items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                  <Spinner size={12} />
                  <span>{status}</span>
                </div>
              )}
            </div>
          ) : failed || refused ? (
            <div className="my-auto min-w-0">
              {refused ? <p className="m-0 mb-1 type-meta text-[var(--text-tertiary)]">{status}</p> : null}
              <WorkbenchError
                layout="compact"
                message={
                  managedState.error ||
                  actionErrorMessage(managedState.management.errorCode) ||
                  t("computers.management.card.installFailedFallback")
                }
              >
                <ErrorStateAction
                  disabled={busy}
                  onPointerDown={(event) => event.stopPropagation()}
                  onMouseDown={(event) => event.stopPropagation()}
                  onTouchStart={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    triggerAction("retry");
                  }}
                >
                  {t("common.actions.retry")}
                </ErrorStateAction>
              </WorkbenchError>
            </div>
          ) : installed ? (
            missingSources && !showOfficialLoginChip ? (
              <div className="my-auto flex min-h-[44px] items-center justify-between gap-2 text-[12px]">
                <span className="shrink-0 text-[var(--text-tertiary)]">
                  {t("computers.management.card.modelSources")}
                </span>
                <span className="dokod-agent-missing-cta truncate">
                  {t("computers.management.card.noModelSourcesCta")}
                </span>
              </div>
            ) : showOfficialRow ||
              sourcesLoading ||
              (directoryReady && visibleOtherSources.length > 0) ? (
              <div
                className="dokod-agent-source-rows flex flex-col text-[12px]"
              >
                {showOfficialRow ? (
                  <div
                    className={
                      showOfficialUsage
                        ? "dokod-agent-source-row dokod-agent-source-row--official-stacked"
                        : "dokod-agent-source-row"
                    }
                  >
                    <span
                      className="dokod-agent-official-identity flex min-w-0 flex-1 items-center gap-1.5 text-[12px] leading-4 text-[var(--text-secondary)]"
                    >
                      <span className="inline-flex size-3.5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
                        <UserLinedIcon aria-hidden size={13} className="shrink-0" />
                      </span>
                      {officialSignedIn && officialAccountName ? (
                        <OverflowTooltip label={officialAccountName}>
                          <span
                            data-testid="agent-card-official-account-name"
                            className="dokod-agent-official-account-name"
                          >
                            {officialAccountName}
                          </span>
                        </OverflowTooltip>
                      ) : (
                        <span className="truncate">
                          {t("computers.management.card.officialAccount")}
                        </span>
                      )}
                      {officialSignedIn && officialPlanLabel ? (
                        <span
                          data-testid="agent-card-official-plan"
                          data-tier={officialPlanAccent ? "accent" : undefined}
                          className="dokod-agent-plan-pill"
                        >
                          {officialPlanLabel}
                        </span>
                      ) : null}
                    </span>
                    {showOfficialLoginChip ? (
                      <QuickTooltip
                        label={
                          officialLoginPending
                            ? t("computers.management.card.officialLoginPendingTitle")
                            : officialSignedOut
                              ? t("computers.management.card.officialLoginTitle")
                              : t("computers.management.officialAccount.statusUnknown")
                        }
                      >
                        <button
                          type="button"
                          data-pending={officialLoginPending ? "true" : undefined}
                          aria-label={
                            officialLoginPending
                              ? t("computers.management.card.officialLoginPendingAria", { label })
                              : t("computers.management.card.officialLoginAria", { label })
                          }
                          className="dokod-agent-signin-pill group/official"
                          onPointerDown={(event) => event.stopPropagation()}
                          onMouseDown={(event) => event.stopPropagation()}
                          onTouchStart={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            playUiSound("tick", { event });
                            onOpenConfig(
                              officialLoginPending
                                ? { focusOfficial: true }
                                : { startOfficialLogin: true, focusOfficial: true },
                            );
                          }}
                        >
                          {officialLoginPending ? (
                            <span>{t("computers.management.card.signingInShort")}</span>
                          ) : (
                            <>
                              <span>{t("computers.management.card.signInShort")}</span>
                              <ArrowUpRightIcon
                                aria-hidden="true"
                                size={11}
                                className="shrink-0 opacity-75 transition-[transform,opacity] duration-150 group-hover/official:translate-x-[1px] group-hover/official:-translate-y-[1px] group-hover/official:opacity-100"
                              />
                            </>
                          )}
                        </button>
                      </QuickTooltip>
                    ) : showOfficialUsage ? (
                      <QuickTooltip label={usageLimitsTooltip}>
                        <span
                          role="status"
                          data-testid="agent-card-usage-pill"
                          className="dokod-agent-usage-pill"
                        >
                          {compactUsageItems.map((item) => (
                            <span
                              key={item.id}
                              className="dokod-agent-usage-item"
                              data-level={item.level}
                            >
                              <span className="dokod-agent-usage-item__label">
                                {item.shortLabel}
                              </span>
                              <span className="dokod-agent-usage-item__val">
                                {item.percentLabel}%
                              </span>
                              <span className="dokod-agent-usage-item__track" aria-hidden="true">
                                <i style={{ width: `${item.percent > 0 ? Math.max(4, item.percent) : 0}%` }} />
                              </span>
                            </span>
                          ))}
                        </span>
                      </QuickTooltip>
                    ) : null}
                  </div>
                ) : null}
                {sourcesLoading ? (
                  !showOfficialRow ? (
                    <ModelSourceRowSkeleton labelWidth="w-20" metaWidth="w-12" />
                  ) : null
                ) : directoryReady ? (
                  visibleOtherSources.map((source) => (
                    <div
                      key={source.modelSourceId}
                      className="dokod-agent-source-row"
                    >
                      <span className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-[var(--text-secondary)]">
                        <span className="inline-flex size-3.5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
                          <ModelSourceKeyGlyph size="sm" />
                        </span>
                        <span className="[overflow-wrap:anywhere]">
                          {source.name}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] leading-4 tabular-nums text-[var(--text-tertiary)]">
                        {t("computers.management.card.apiKeyTag")}
                      </span>
                    </div>
                  ))
                ) : null}
                {directoryReady && hiddenSourceCount > 0 ? (
                  <div className="flex items-center justify-end">
                    <span className="text-[11px] leading-4 text-[var(--text-tertiary)]">
                      <RollingText
                        text={t("computers.management.card.moreSourcesCount", {
                          count: hiddenSourceCount,
                        })}
                      />
                    </span>
                   </div>
                ) : null}
              </div>
            ) : (
              <div className="flex min-h-[38px] items-center justify-between gap-1.5 text-[12px]">
                <span className="shrink-0 text-[var(--text-tertiary)]">
                  {t("computers.management.card.modelSources")}
                </span>
                <span className="text-[var(--text-tertiary)]">—</span>
              </div>
            )
          ) : (
            <div className="flex min-h-[38px] items-center text-[12px] text-[var(--text-tertiary)]">
              {status}
            </div>
          )}

          {!failed && !refused && managedState.error ? (
            <WorkbenchError layout="compact" message={managedState.error} />
          ) : null}

          {managedState.agentBusy ? (
            <div
              onPointerDown={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.stopPropagation()}
              onTouchStart={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <AgentBusyPrompt
                view={agentBusyView(managedState.agentBusy)}
                disabled={busy}
                onLater={() => managed.dismissAgentBusy()}
                onInterrupt={() => {
                  void managed.interrupt();
                }}
              />
            </div>
          ) : null}
        </div>
      </article>

      {removalMounted ? (
        <AgentUninstallDialog
          open={confirmRemoval}
          onOpenChange={setConfirmRemoval}
          computer={computer}
          computerName={computerName}
          managed={managed}
        />
      ) : null}

      {confirmActionMounted ? (
        <ConfirmPopover
          open={confirmAction !== null}
          onOpenChange={(open) => {
            if (!open) setConfirmAction(null);
          }}
          anchorVirtualRef={cardRef}
          title={confirmTitle}
          description={confirmDescription}
          cancelLabel={t("common.actions.cancel")}
          confirmLabel={confirmLabel}
          confirmBusy={busy}
          onConfirm={() => {
            const action = confirmAction;
            setConfirmAction(null);
            if (action === "upgrade") void managed.upgrade();
            else if (action === "retry") void managed.retry();
          }}
        />
      ) : null}
    </>
  );
}

/** Centered modal dialog for configuring model sources & official account of an installed Agent. */
export function AgentConfigDrawer({
  open,
  onOpenChange,
  computer,
  computerName,
  computerIsLocal = false,
  computerKind,
  managed,
  management,
  offlineLoginRequestToken,
  officialTabRequestToken,
  onSwitchToOfficial,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  computer: Computer;
  computerName: string;
  computerIsLocal?: boolean;
  computerKind?: "cloud" | "local" | "unknown";
  computerWorkRegion?: WorkRegion | "";
  managed: ManagedAgent;
  management: AgentManagementService;
  offlineLoginRequestToken?: number;
  officialTabRequestToken?: number;
  onSwitchToOfficial?(): Promise<SwitchActiveModelToOfficialResult>;
}) {
  const { t } = useDokodI18n();
  const mgmtState = usePaneSnapshot(management.store);
  const directoryReady = mgmtState.directory.phase === "ready";
  const statusModel = useAgentStatusModel({ computer, managed, directoryReady });
  const {
    managedState,
    accountState,
    installed,
    inProgress,
    uninstalling,
    failed,
    effectiveAvailable,
    computerSleeping,
    unavailableReason,
    officialSignedIn,
    hasOfficialBound,
    officialLoginPending,
    officialLoginSupported,
  } = statusModel;
  const label = managed.label || managed.ref.agentKey;
  const [openSession, setOpenSession] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  const [prevManaged, setPrevManaged] = useState(managed);
  const [consumedOfflineRequest, setConsumedOfflineRequest] = useState<{
    account: ManagedAgent["account"];
    token: number;
  } | null>(null);
  if (open !== wasOpen || managed !== prevManaged) {
    if (open !== wasOpen) {
      setWasOpen(open);
      if (open) {
        setOpenSession((session) => session + 1);
      }
    }
    if (managed !== prevManaged) {
      setPrevManaged(managed);
    }
  }

  const handleOfficialSignedIn = () => {
    void managed.sources.refresh().catch(() => undefined);
  };

  void onSwitchToOfficial;

  useEffect(() => {
    if (open && installed) return managed.observe();
  }, [open, installed, managed]);

  const effectiveOfflineLoginToken =
    offlineLoginRequestToken !== undefined &&
    !(
      consumedOfflineRequest?.account === managed.account &&
      consumedOfflineRequest.token === offlineLoginRequestToken
    )
      ? offlineLoginRequestToken
      : undefined;

  const showOfficialSegment =
    officialSignedIn ||
    officialLoginPending ||
    (!accountState.unsupported &&
      (officialLoginSupported || hasOfficialBound || !directoryReady)) ||
    Boolean(accountState.mutationError || accountState.error);

  const officialLoginInProgress =
    officialLoginPending || accountState.busy === "login";
  const hideDrawerUnavailableStatus =
    unavailableReason?.kind === "authentication_required" ||
    (officialLoginInProgress && unavailableReason?.kind === "no_source");

  // Quiet single-dot header status (never fake green). Omit redundant sign-in
  // unavailable hints inside the sign-in/config modal while keeping real errors.
  const drawerStatusNode = inProgress ? (
    <span
      role="status"
      data-tone={uninstalling ? "idle" : "running"}
      className="dokod-agent-config-dialog__status"
    >
      <StatusDot tone={uninstalling ? "neutral" : "blue"} emphasis="strong" size="xs" pulse />
      <span>{statusModel.status}</span>
    </span>
  ) : failed ? (
    <span
      role="status"
      data-tone="err"
      className="dokod-agent-config-dialog__status"
    >
      <StatusDot tone="red" size="xs" />
      <span>{t("computers.management.card.installFailed")}</span>
    </span>
  ) : installed && effectiveAvailable ? (
    <span
      role="status"
      data-tone={computerSleeping ? "idle" : "ok"}
      className="dokod-agent-config-dialog__status"
    >
      <StatusDot
        tone={computerSleeping ? "neutral" : "green"}
        size="xs"
        className={
          computerSleeping
            ? "bg-transparent border-[1.25px] border-[var(--text-tertiary)]"
            : undefined
        }
      />
      <span>
        {computerSleeping
          ? computer.kind === "local" ? t("workspaces.status.offline") : t("computers.management.card.waitingToWake")
          : t("computers.management.drawer.availableBadge")}
      </span>
    </span>
  ) : installed && !hideDrawerUnavailableStatus ? (
    <QuickTooltip label={unavailableReason?.detail}>
      <span
        role="status"
        data-tone="warn"
        className="dokod-agent-config-dialog__status"
      >
        <StatusDot tone="amber" size="xs" />
        <span>
          {unavailableReason
            ? t("computers.management.card.unavailableWithReason", {
                reason: unavailableReason.short,
              })
            : t("computers.management.card.unavailable")}
        </span>
      </span>
    </QuickTooltip>
  ) : null;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          showCloseButton={false}
          className="dokod-agent-config-dialog flex max-h-[min(86dvh,760px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px] max-[641px]:max-h-[calc(var(--dialog-viewport-height,100dvh)-12px)] max-[641px]:p-0"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus({ preventScroll: true });
          }}
        >
          <DialogHeader className="dokod-agent-config-dialog__header">
            <div className="dokod-agent-config-dialog__identity">
              <span className="dokod-agent-config-dialog__avatar">
                <AgentTileAvatar
                  agentKey={managed.ref.agentKey}
                  label={label}
                  size={38}
                />
              </span>
              <div className="dokod-agent-config-dialog__info">
                <div className="dokod-agent-config-dialog__title-row">
                  <DialogTitle className="dokod-agent-config-dialog__title truncate">
                    {label}
                  </DialogTitle>
                  {drawerStatusNode}
                </div>
                <DialogDescription className="dokod-agent-config-dialog__sub">
                  <span className="dokod-agent-config-dialog__location">
                    {(computerKind ?? (computerIsLocal ? "local" : "cloud")) === "local" ? (
                      <LaptopLinedIcon aria-hidden size={13} className="shrink-0" />
                    ) : (computerKind ?? (computerIsLocal ? "local" : "cloud")) === "cloud" ? (
                      <CloudComputerIcon aria-hidden size={13} className="shrink-0" />
                    ) : null}
                    <span className="truncate">{computerName}</span>
                  </span>
                  {managedState.management.agentVersion ? (
                    <span className="dokod-agent-config-dialog__version">
                      v{managedState.management.agentVersion}
                    </span>
                  ) : null}
                </DialogDescription>
              </div>
            </div>
            <div className="dokod-agent-config-dialog__actions">
              <DialogClose asChild>
                <BareIconButton
                  aria-label={t("computers.management.drawer.closeAria", { label })}
                  title=""
                  size="md"
                  className="size-[var(--control-md)] text-[var(--text-secondary)] hover:bg-[var(--background-hover)] hover:text-[var(--text-primary)] max-[641px]:size-9"
                >
                  <CloseIcon aria-hidden size={18} />
                </BareIconButton>
              </DialogClose>
            </div>
          </DialogHeader>

          <div className="dokod-agent-config-dialog__body">
            <AgentModelSources
              service={managed.sources}
              account={management}
              officialSegment={{
                visible: showOfficialSegment,
                signedIn: officialSignedIn,
                pending: officialLoginPending,
                content: ({ active }) => (
                  <AgentOfficialAccount
                    service={managed.account}
                    agentKey={managed.ref.agentKey}
                    label={label}
                    online={computerOnline(computer)}
                    layout="panel"
                    active={active}
                    offlineLoginRequestToken={effectiveOfflineLoginToken}
                    onOfflineLoginHandled={(token) => {
                      setConsumedOfflineRequest({ account: managed.account, token });
                    }}
                    onSignedIn={handleOfficialSignedIn}
                    usageLimitsResetKey={openSession}
                  />
                ),
              }}
              sourceSummary={managedState.sourceSummary}
              resetKey={openSession}
              forceOfficialToken={officialTabRequestToken ?? offlineLoginRequestToken}
              onCancelAdding={() => onOpenChange(false)}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
