import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useService } from "@dokod/infra/di";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { Button } from "@dokod/ui-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import {
  CloudRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import {
  CheckIcon,
} from "@dokod/ui-system/icons/system-icons";
import { cloudComputerAccessStore } from "../../../shared/cloudComputerAccess";
import { AgentNavigationIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { AgentTileAvatar } from "../../../shared/chat/agentArtwork";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import {
  compareAgentKeys,
  type AgentManagementService,
  type Computer,
} from "../../agent-management/contract";
import { IWorkRegion } from "../../work-region/contract";
import { WorkRegionLabel, WorkRegionPill } from "../../work-region/presentation";
import { accountAgentInstallation } from "../domain/agentInstallation";
import { resolveCloudInstallRoute } from "../domain/serverlessLayout";
import { sharedAgents } from "../domain/sharedAgents";
import {
  computerAgentStatus,
  installableAgentKinds,
} from "./agentCatalog";

import "./installAgentDialog.css";

export function InstallAgentDialog({
  open,
  description,
  preferredComputerId,
  preferredComputerName,
  targetComputerName,
  onOpenChange,
  management,
  computers,
  labelOf,
  createDisabled: createBusy,
  createError,
  onInstall,
  onCreateForAgent,
}: {
  open: boolean;
  description?: string;
  initialLocalExpanded?: boolean;
  preferredComputerId?: string;
  preferredComputerName?: string;
  targetComputerName?: string;
  onOpenChange(open: boolean): void;
  management: AgentManagementService;
  /** The account's computers. */
  computers: readonly Computer[];
  labelOf(agentKey: string): string;
  createDisabled: boolean;
  createError: string;
  onInstall(computerId: string, agentKey: string): boolean;
  onCreateForAgent(agentKey: string, firstInstall: boolean): Promise<boolean>;
}) {
  const { t } = useDokodI18n();
  const state = usePaneSnapshot(management.store);
  const { canCreate: cloudAllowed } = usePaneSnapshot(cloudComputerAccessStore);
  const createDisabled = createBusy || !cloudAllowed;
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const expandedTriggerRef = useRef<HTMLButtonElement>(null);
  const [expandedAgentKey, setExpandedAgentKey] = useState<string | null>(null);
  const creating = useRef(false);
  const dialogSession = useRef(0);
  const [targetComputerUnavailable, setTargetComputerUnavailable] = useState(false);
  const [creatingAgentKey, setCreatingAgentKey] = useState<string | null>(null);

  const regionService = useService(IWorkRegion);
  const { workRegion } = usePaneSnapshot(regionService.store);

  const targetComputer = useMemo(
    () =>
      preferredComputerId
        ? computers.find((computer) => computer.computerId === preferredComputerId) ?? null
        : null,
    [computers, preferredComputerId],
  );

  useEffect(() => {
    if (open && !targetComputer) {
      void regionService.load();
    }
    return () => { dialogSession.current++; };
  }, [open, regionService, targetComputer]);

  const kinds = useMemo(
    () =>
      installableAgentKinds(
        state.directory.catalog,
        computers,
        state.agentsByComputer,
        labelOf,
      ),
    [state.directory.catalog, computers, state.agentsByComputer, labelOf],
  );

  const usableElsewhere = useMemo(
    () =>
      sharedAgents(
        computers.filter((computer) => computer.computerId !== targetComputer?.computerId),
        state.agentsByComputer,
        (left, right) => compareAgentKeys(left, right, state.directory.catalog),
      ).agentKeys,
    [computers, state.agentsByComputer, state.directory.catalog, targetComputer?.computerId],
  );

  const targetComputerHasInstalled = useMemo(
    () =>
      targetComputer
        ? kinds.some(
            (kind) =>
              computerAgentStatus(
                state.agentsByComputer,
                targetComputer.computerId,
                kind.agentKey,
              ) === "installed",
          )
        : false,
    [kinds, state.agentsByComputer, targetComputer],
  );

  const resolvedTargetComputerName = targetComputer
    ? preferredComputerName
    : targetComputerName;

  const showCrossMachineTip = Boolean(
    resolvedTargetComputerName &&
      !targetComputerHasInstalled &&
      usableElsewhere.length > 0,
  );

  const [regionHintBefore, regionHintAfter] = workRegion
    ? t("computers.computer.installDialog.allFullRegionHint").split("{{region}}")
    : [];

  const creationBlocked = createDisabled || creatingAgentKey !== null;
  const directoryNotReady = accountAgentInstallation(computers, state) === "unknown";

  // A named target can be a Mac. The generic cloud action must never
  // implicitly install software on a user's personal computer.
  const cloudComputers = useMemo(() => computers.filter(c => c.kind !== "local"), [computers]);
  const cloudRows = useMemo(
    () =>
      kinds.map((kind) => {
        const route = resolveCloudInstallRoute(
          kind.agentKey,
          cloudComputers,
          state.agentsByComputer,
          preferredComputerId,
        );
        const installingOnThisScope = targetComputerName
          ? false
          : cloudComputers.some(
              (computer) =>
                computerAgentStatus(state.agentsByComputer, computer.computerId, kind.agentKey) ===
                "installing",
            );
        const installedCloudCount = targetComputerName
          ? 0
          : cloudComputers.reduce(
              (count, computer) =>
                computerAgentStatus(state.agentsByComputer, computer.computerId, kind.agentKey) ===
                "installed"
                  ? count + 1
                  : count,
              0,
            );
        const busy = installingOnThisScope || creatingAgentKey === kind.agentKey;
        const canExpand = !targetComputerName && !busy && route.kind === "all_full";
        return {
          kind,
          route,
          installedCloudCount,
          busy,
          canExpand,
        };
      }),
    [kinds, cloudComputers, state.agentsByComputer, creatingAgentKey, preferredComputerId, targetComputerName],
  );

  const activeExpandedKey = cloudRows.find(
    (row) => row.kind.agentKey === expandedAgentKey && row.canExpand,
  )?.kind.agentKey ?? null;

  const closeExpanded = () => {
    expandedTriggerRef.current?.focus();
    setExpandedAgentKey(null);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      dialogSession.current++;
      setExpandedAgentKey(null);
      setTargetComputerUnavailable(false);
    }
    onOpenChange(nextOpen);
  };

  // Close once an install followed here leaves nothing to install on the target
  // computer. A dialog opened with everything already installed stays open.
  const targetComputerId = targetComputer?.computerId;
  const targetStatuses = targetComputerId
    ? kinds.map((kind) =>
        computerAgentStatus(state.agentsByComputer, targetComputerId, kind.agentKey),
      )
    : [];
  const targetInstalling = targetStatuses.includes("installing");
  const targetComplete =
    targetStatuses.length > 0 && targetStatuses.every((status) => status === "installed");
  const sawInstalling = useRef(false);
  useEffect(() => {
    sawInstalling.current = false;
  }, [open, targetComputerId]);
  useEffect(() => {
    if (!open) return;
    if (targetInstalling) sawInstalling.current = true;
    else if (targetComplete && sawInstalling.current) handleOpenChange(false);
  }, [open, targetComputerId, targetInstalling, targetComplete]);

  const startCreateCloudComputerForAgent = async (agentKey: string) => {
    if (createDisabled || creating.current) return;
    creating.current = true;
    const session = dialogSession.current;
    headingRef.current?.focus();
    setExpandedAgentKey(null);
    setCreatingAgentKey(agentKey);
    try {
      const firstInstall = accountAgentInstallation(computers, management.store) === "empty";
      if (
        (await onCreateForAgent(agentKey, firstInstall)) &&
        (firstInstall || Boolean(targetComputerName)) &&
        session === dialogSession.current
      ) {
        handleOpenChange(false);
      }
    } finally {
      creating.current = false;
      setCreatingAgentKey(null);
    }
  };

  const crossMachineTipNode = showCrossMachineTip ? (
    <div
      data-testid="install-cross-machine-tip"
      className="dokod-install-cross-machine-tip"
    >
      <span
        aria-hidden="true"
        className="dokod-install-cross-machine-tip__icon"
      >
        <AgentNavigationIcon size={13} filled />
      </span>
      <div className="min-w-0 flex-1">
        <p className="m-0 whitespace-pre-line text-pretty type-meta leading-[18px] text-[var(--text-secondary)]">
          {t("computers.computer.installDialog.crossMachineTip", {
            agent: labelOf(usableElsewhere[0]!),
            count: usableElsewhere.length,
          })}
          {" "}
          <button
            type="button"
            data-testid="install-cross-machine-tip-skip"
            className="dokod-install-cross-machine-tip__skip"
            onClick={() => handleOpenChange(false)}
          >
            {t("computers.computer.installDialog.crossMachineTipSkip")}
          </button>
        </p>
      </div>
    </div>
  ) : null;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        closeLabel={t("common.actions.close")}
        data-testid="install-agent-dialog"
        className={
          targetComputer || targetComputerName
            ? "dokod-dialog dokod-install-agent-dialog flex max-h-[85vh] flex-col gap-5 sm:max-w-[520px]"
            : "dokod-dialog dokod-install-agent-dialog flex max-h-[85vh] flex-col gap-5 sm:max-w-[600px]"
        }
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          headingRef.current?.focus();
        }}
        onEscapeKeyDown={(event) => {
          if (!activeExpandedKey) return;
          event.preventDefault();
          closeExpanded();
        }}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle
            ref={headingRef}
            tabIndex={-1}
            className="flex min-w-0 items-center gap-2 pr-8 outline-none"
          >
            <AgentNavigationIcon aria-hidden size={18} filled className="shrink-0 text-[var(--text-secondary)]" />
            <span className="shrink-0">{t("computers.computer.installDialog.title")}</span>
            {resolvedTargetComputerName ? (
              <OverflowTooltip label={resolvedTargetComputerName}>
                <span
                  data-testid="install-agent-target-computer"
                  className="dokod-install-target-pill"
                >
                  {resolvedTargetComputerName}
                </span>
              </OverflowTooltip>
            ) : null}
          </DialogTitle>
          {!targetComputer && !targetComputerName ? (
            <DialogDescription className="type-small text-[var(--text-secondary)]">
              {description ?? t("computers.computer.installDialog.description")}
            </DialogDescription>
          ) : null}
        </DialogHeader>

        {targetComputer ? (
          <div
            data-testid="install-computer-panel"
            className="-mx-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1 pb-1"
          >
            {crossMachineTipNode}
            {kinds.map(({ agentKey, label }) => {
              const status = computerAgentStatus(
                state.agentsByComputer,
                targetComputer.computerId,
                agentKey,
              );
              const installed = status === "installed";
              const busy = status === "installing";
              const offline = targetComputer.kind === "local" && targetComputer.status !== "ready";
              const actionLabel = offline ? t("workspaces.status.offline") : busy
                ? t("computers.computer.installDialog.installing")
                : t("computers.computer.installDialog.installAction");

              return (
                <div
                  key={agentKey}
                  data-testid={`install-computer-row-${agentKey}`}
                  className={
                    installed
                      ? "dokod-install-agent-row dokod-install-agent-row--installed"
                      : "dokod-install-agent-row"
                  }
                >
                  <span className="dokod-agent-avatar-ring shrink-0">
                    <AgentTileAvatar agentKey={agentKey} label={label} size={28} />
                  </span>
                  <OverflowTooltip label={label}>
                    <span className="min-w-0 flex-1 truncate type-small-strong text-[var(--text-primary)]">
                      {label}
                    </span>
                  </OverflowTooltip>
                  {installed ? (
                    <span
                      data-testid={`install-computer-installed-${agentKey}`}
                      className="inline-flex shrink-0 items-center gap-1 pr-1 type-meta text-[var(--text-tertiary)]"
                    >
                      <CheckIcon aria-hidden size={13} />
                      {t("computers.management.installation.status.installed")}
                    </span>
                  ) : (
                    <Button
                      type="button"
                      size="xs"
                      variant="default"
                      className="dokod-agent-install-action h-auto min-h-[var(--control-xs)] max-w-[65%] whitespace-normal [overflow-wrap:anywhere]"
                      data-testid={`install-computer-action-${agentKey}`}
                      disabled={offline || busy || directoryNotReady}
                      aria-label={`${label}: ${actionLabel}`}
                      aria-busy={busy || undefined}
                      onClick={() => {
                        if (onInstall(targetComputer.computerId, agentKey)) {
                          handleOpenChange(false);
                        }
                      }}
                    >
                      {busy ? <Spinner size={12} /> : null}
                      {actionLabel}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
        <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1 pb-1">
          {crossMachineTipNode}
          <section
            aria-labelledby={targetComputerName ? undefined : `${headingId}-cloud`}
            aria-label={targetComputerName ? t("computers.computer.installDialog.cloudTitle") : undefined}
            data-testid="install-cloud-panel"
            className="flex flex-col gap-2"
          >
            {!targetComputerName ? (
              <h3 id={`${headingId}-cloud`} className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 type-small-strong text-[var(--text-primary)]">
                <span className="inline-flex min-w-0 items-center gap-2">
                  <CloudRuntimeLinedIcon aria-hidden size={16} className="shrink-0 text-[var(--text-secondary)]" />
                  {t("computers.computer.installDialog.cloudTitle")}
                </span>
                <WorkRegionPill region={workRegion} />
              </h3>
            ) : null}
            {targetComputerUnavailable || createError ? (
              <WorkbenchError
                layout="compact"
                message={
                  targetComputerUnavailable ? t("computers.management.errors.computerUnavailable") : createError
                }
              />
            ) : null}
            {cloudRows.map(({ kind, route, installedCloudCount, busy, canExpand }) => {
              const { agentKey, label } = kind;
              const expanded = agentKey === activeExpandedKey;
              const panelId = `${headingId}-${agentKey}`;
              const actionLabel = busy
                ? t("computers.computer.installDialog.installing")
                : !targetComputerName && installedCloudCount >= 1
                  ? t("computers.computer.installDialog.installAnotherAction", {
                      count: installedCloudCount + 1,
                    })
                  : t("computers.computer.installDialog.installAction");
              const disabled =
                busy ||
                directoryNotReady ||
                (targetComputerName
                  ? creationBlocked
                  : route.kind !== "install_direct" && creationBlocked);

              return (
                <div
                  key={agentKey}
                  data-testid={`install-cloud-row-${agentKey}`}
                  className="min-w-0"
                >
                  <div className="dokod-install-agent-row">
                    <span className="dokod-agent-avatar-ring shrink-0">
                      <AgentTileAvatar agentKey={agentKey} label={label} size={28} />
                    </span>
                    <OverflowTooltip label={label}>
                      <span className="min-w-0 flex-1 truncate type-small-strong text-[var(--text-primary)]">
                        {label}
                      </span>
                    </OverflowTooltip>
                    <Button
                      ref={expanded ? expandedTriggerRef : undefined}
                      type="button"
                      size="xs"
                      variant="default"
                      className="dokod-agent-install-action h-auto min-h-[var(--control-xs)] max-w-[65%] whitespace-normal [overflow-wrap:anywhere]"
                      data-testid={`install-cloud-action-${agentKey}`}
                      disabled={disabled}
                      aria-label={`${label}: ${actionLabel}`}
                      aria-busy={busy || undefined}
                      aria-expanded={canExpand ? expanded : undefined}
                      aria-controls={canExpand ? panelId : undefined}
                      onClick={() => {
                        if (targetComputerName) {
                          setTargetComputerUnavailable(true);
                          return;
                        }
                        if (route.kind === "create_new") {
                          void startCreateCloudComputerForAgent(agentKey);
                          return;
                        }
                        if (route.kind === "install_direct") {
                          setExpandedAgentKey(null);
                          if (onInstall(route.computer.computerId, agentKey)) handleOpenChange(false);
                          return;
                        }
                        setExpandedAgentKey(expanded ? null : agentKey);
                      }}
                    >
                      {busy ? <Spinner size={12} /> : null}
                      {actionLabel}
                    </Button>
                  </div>

                  {!targetComputerName && route.kind === "all_full" ? (
                    <div
                      id={panelId}
                      role="group"
                      data-testid={`install-inline-confirm-${agentKey}`}
                      aria-label={t("computers.computer.installDialog.allFullTitle", {
                        agent: label,
                      })}
                      className="dokod-reveal-grid"
                      data-open={expanded}
                      inert={!expanded}
                    >
                      <div className="dokod-reveal-clip">
                        <div className="mt-2 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--surface-inset)] p-3.5">
                          <p className="m-0 type-meta text-[var(--text-secondary)] [overflow-wrap:anywhere]">
                            {t("computers.computer.installDialog.allFullDescription", {
                              agent: label,
                            })}
                          </p>
                          {workRegion ? (
                            <p className="m-0 mt-1 type-meta text-[var(--text-tertiary)]">
                              {regionHintBefore}
                              <span className="whitespace-nowrap align-middle">
                                <WorkRegionLabel region={workRegion} flagSize={12} />
                              </span>
                              {regionHintAfter}
                            </p>
                          ) : null}
                          <div className="mt-2 flex flex-wrap justify-end gap-1.5">
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              onClick={closeExpanded}
                            >
                              {t("common.actions.cancel")}
                            </Button>
                            <Button
                              type="button"
                              size="xs"
                              data-testid={`install-all-full-confirm-${agentKey}`}
                              className="h-auto min-h-[var(--control-xs)] max-w-full whitespace-normal [overflow-wrap:anywhere]"
                              disabled={creationBlocked}
                              onClick={() => void startCreateCloudComputerForAgent(agentKey)}
                            >
                              {t("computers.computer.installDialog.allFullConfirm")}
                            </Button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </section>
        </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
