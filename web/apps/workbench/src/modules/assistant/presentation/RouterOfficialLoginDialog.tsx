import { useEffect, useMemo, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import {
  CheckIcon,
  DownloadIcon,
} from "@dokod/ui-system/icons/system-icons";
import { AgentTileAvatar } from "../../../shared/chat/agentArtwork";
import { IAgentWorkbench, type ThreadService } from "../../agent/contract";
import {
  actionPending,
  agentDisplayName,
  computerOnline,
  installationProgressPhase,
  installationStatusLabel,
  isInstalled,
  type Computer,
  type ManagedAgent,
} from "../../agent-management/contract";
import {
  AgentOfficialAccount,
  InstallationStatusIndicator,
} from "../../agent-management/presentation";
import { useDokodI18n } from "../../../i18n";
import { IAssistantRouterProfile } from "../contract";
import {
  collectRouterOfficialCandidates,
  type OfficialUpgradeTarget,
  type RouterOfficialCandidate,
} from "../domain/officialUpgrade";
import { resolveEffectivePrimaryTarget } from "../domain/primaryRouterSendGate";

export type { OfficialUpgradeTarget };

/**
 * Lightweight dialog focused on Agent installation and official subscription
 * sign-in. Model and reasoning selection always happen in AssistantSettingsDialog's native form.
 */
export function RouterOfficialLoginDialog({
  open,
  onOpenChange,
  thread,
  routerComputerId: explicitRouterComputerId,
  initialTarget,
  focusInitialTarget = false,
  offlineLoginRequestToken,
  onReadyTarget,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  thread?: ThreadService | null;
  routerComputerId?: string;
  initialTarget?: OfficialUpgradeTarget | null;
  /** When opened from a specific Agent's sign-in CTA, skip the Agent picker and focus directly on that Agent. */
  focusInitialTarget?: boolean;
  /** Bumped by the caller when opening for an offline computer so the wake-and-login confirmation appears immediately. */
  offlineLoginRequestToken?: number;
  onReadyTarget(target: OfficialUpgradeTarget): void;
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const managementState = useSnapshot(workbench.management.store);
  const directoryState = useSnapshot(workbench.computers.store);
  const routerProfileStore = useSnapshot(useService(IAssistantRouterProfile).store);
  const threadTarget = thread?.store.thread.agentComputerId
    ? {
        computerId: thread.store.thread.agentComputerId,
        agentKey: thread.store.thread.agentKey,
        modelSourceId: thread.store.thread.modelSourceId,
        model: thread.store.thread.model,
      }
    : null;
  const effectiveTarget = resolveEffectivePrimaryTarget(
    threadTarget,
    routerProfileStore.profile,
    routerProfileStore.profileState,
  );
  const routerComputerId = explicitRouterComputerId || effectiveTarget?.computerId || "";
  const candidates = useMemo(
    () =>
      collectRouterOfficialCandidates(
        workbench.management,
        managementState,
        directoryState.directory.computers,
        routerComputerId,
      ),
    [workbench.management, managementState, directoryState, routerComputerId],
  );

  const [selected, setSelected] = useState<OfficialUpgradeTarget | null>(null);

  // Sync the initial target whenever the dialog opens.
  useEffect(() => {
    if (!open) return;
    if (focusInitialTarget && initialTarget) {
      setSelected(initialTarget);
      return;
    }
    if (
      initialTarget &&
      candidates.some(
        (item) =>
          item.computerId === initialTarget.computerId &&
          item.agentKey === initialTarget.agentKey,
      )
    ) {
      setSelected(initialTarget);
      return;
    }
    const currentAgentKey = initialTarget?.agentKey || thread?.store.thread.agentKey || "";
    const preferred =
      candidates.find(
        (item) =>
          item.sameComputer &&
          !item.signedIn &&
          item.agentKey === currentAgentKey,
      ) ??
      candidates.find((item) => item.sameComputer && !item.signedIn) ??
      candidates.find((item) => item.signedIn && item.sameComputer) ??
      candidates.find((item) => item.signedIn) ??
      candidates[0] ??
      null;
    setSelected(
      preferred
        ? { computerId: preferred.computerId, agentKey: preferred.agentKey }
        : null,
    );
  }, [open, focusInitialTarget, initialTarget?.computerId, initialTarget?.agentKey]);

  // Keep selection valid if candidates update while open.
  useEffect(() => {
    if (!open || focusInitialTarget || !candidates.length) return;
    if (
      selected &&
      candidates.some(
        (item) =>
          item.computerId === selected.computerId && item.agentKey === selected.agentKey,
      )
    ) {
      return;
    }
    const first = candidates[0]!;
    setSelected({ computerId: first.computerId, agentKey: first.agentKey });
  }, [open, focusInitialTarget, candidates, selected]);

  const focusedTarget = focusInitialTarget ? initialTarget ?? null : null;
  const activeCandidate: RouterOfficialCandidate | null =
    focusedTarget
      ? (candidates.find(
          (item) =>
            item.computerId === focusedTarget.computerId &&
            item.agentKey === focusedTarget.agentKey,
        ) ?? {
          computerId: focusedTarget.computerId,
          agentKey: focusedTarget.agentKey,
          label: (() => {
            try {
              return workbench.management.agent(focusedTarget).label || agentDisplayName(focusedTarget.agentKey);
            } catch {
              return agentDisplayName(focusedTarget.agentKey);
            }
          })(),
          installed: true,
          signedIn: false,
          sameComputer: focusedTarget.computerId === routerComputerId,
        })
      : (selected
          ? candidates.find(
              (item) =>
                item.computerId === selected.computerId &&
                item.agentKey === selected.agentKey,
            )
          : null) ??
        candidates[0] ??
        null;

  const activeComputer: Computer | undefined = activeCandidate
    ? directoryState.directory.computers.find(
        (computer) => computer.computerId === activeCandidate.computerId,
      )
    : undefined;

  let activeManaged: ManagedAgent | null = null;
  if (activeCandidate) {
    try {
      activeManaged = workbench.management.agent({
        computerId: activeCandidate.computerId,
        agentKey: activeCandidate.agentKey,
      });
    } catch {
      activeManaged = null;
    }
  }

  const handleContinue = (target: OfficialUpgradeTarget) => {
    onOpenChange(false);
    onReadyTarget(target);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        layer="nested"
        closeLabel={t("common.actions.close")}
        className="dokod-dialog flex max-h-[min(86dvh,760px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px] max-[641px]:p-0"
      >
        <DialogHeader className="shrink-0 border-b border-[var(--border-1)] px-5 py-4 pr-14">
          <DialogTitle>
            {focusInitialTarget && activeCandidate
              ? t("common.chat.modelPicker.officialAccountPromptTitle", {
                  agent: activeCandidate.label,
                })
              : t("assistant.officialUpgrade.drawer.title")}
          </DialogTitle>
          <DialogDescription>
            {t("assistant.officialUpgrade.drawer.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {!activeCandidate ? (
            <p className="m-0 type-small text-[var(--text-secondary)]">
              {t("assistant.officialUpgrade.drawer.noCandidates")}
            </p>
          ) : (
            <div className="flex flex-col gap-5">
              {!focusInitialTarget ? (
                <section aria-label={t("assistant.officialUpgrade.drawer.agentHeading")}>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="type-meta font-medium text-[var(--text-secondary)]">
                      {t("assistant.officialUpgrade.drawer.agentHeading")}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("assistant.officialUpgrade.drawer.agentHeading")}>
                    {candidates.map((candidate) => {
                      const isSelected =
                        activeCandidate?.computerId === candidate.computerId &&
                        activeCandidate?.agentKey === candidate.agentKey;
                      return (
                        <button
                          key={`${candidate.computerId}/${candidate.agentKey}`}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          onClick={() =>
                            setSelected({
                              computerId: candidate.computerId,
                              agentKey: candidate.agentKey,
                            })
                          }
                          className={`inline-flex cursor-pointer items-center gap-2 rounded-[var(--radius-control)] border px-2.5 py-1.5 text-left transition-colors ${
                            isSelected
                              ? "border-[var(--border-focus)] bg-[var(--background-fronted)] text-[var(--text-primary)]"
                              : "border-[var(--border-1)] bg-[var(--background-soft)] text-[var(--text-secondary)] hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <AgentTileAvatar
                            agentKey={candidate.agentKey}
                            label={candidate.label}
                            size={18}
                          />
                          <span className="type-small font-medium">
                            {candidate.label}
                          </span>
                          {candidate.signedIn ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--state-success)_12%,transparent)] px-1.5 py-0.5 text-[10px] font-medium leading-3 text-[var(--state-success)]">
                              <CheckIcon aria-hidden size={10} />
                              {t("assistant.officialUpgrade.drawer.badgeSignedIn")}
                            </span>
                          ) : !candidate.installed ? (
                            <span className="rounded-full bg-[var(--transparency-block)] px-1.5 py-0.5 text-[10px] leading-3 text-[var(--text-tertiary)]">
                              {t("assistant.officialUpgrade.drawer.badgeNotInstalled")}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              {activeCandidate && activeComputer && activeManaged ? (
                <OfficialLoginAgentBody
                  key={`${activeCandidate.computerId}/${activeCandidate.agentKey}`}
                  open={open}
                  computer={activeComputer}
                  managed={activeManaged}
                  label={activeCandidate.label}
                  offlineLoginRequestToken={offlineLoginRequestToken}
                  onContinue={() =>
                    handleContinue({
                      computerId: activeCandidate.computerId,
                      agentKey: activeCandidate.agentKey,
                    })
                  }
                />
              ) : null}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function OfficialLoginAgentBody({
  open,
  computer,
  managed,
  label,
  offlineLoginRequestToken,
  onContinue,
}: {
  open: boolean;
  computer: Computer;
  managed: ManagedAgent;
  label: string;
  offlineLoginRequestToken?: number;
  onContinue(): void;
}) {
  const { t } = useDokodI18n();
  const managedState = useSnapshot(managed.store);
  const accountState = useSnapshot(managed.account.store);
  const [confirmWakeInstall, setConfirmWakeInstall] = useState(false);

  const installed = isInstalled(managedState.management.state);
  const signedIn =
    installed &&
    (accountState.status === "signed_in" ||
      (accountState.status !== "signed_out" &&
        managedState.management.account === "signed_in"));

  // Follow installation actions while not yet installed; observe online account
  // once installed. Neither call wakes an offline computer.
  useEffect(() => {
    if (!open) return;
    if (installed) return managed.observe();
    return managed.watch();
  }, [open, installed, managed]);

  const installPending =
    managedState.operation.phase !== "idle" ||
    actionPending(managedState.action);
  const progressPhase = installationProgressPhase(
    managedState.management,
    managedState.action,
    managedState.operation,
  );
  const statusLabel = installationStatusLabel(
    managedState.management,
    managedState.action,
    managedState.operation,
  );

  if (!installed) {
    return (
      <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="m-0 type-small-strong text-[var(--text-primary)]">
              {t("assistant.officialUpgrade.drawer.installTitle", { label })}
            </p>
            <p className="mt-1 mb-0 type-meta text-[var(--text-secondary)]">
              {t("assistant.officialUpgrade.drawer.installDesc", { label })}
            </p>
          </div>
          {!installPending ? (
            <ConfirmPopover
              open={confirmWakeInstall}
              onOpenChange={setConfirmWakeInstall}
              title={t("assistant.officialUpgrade.drawer.wakeInstallTitle", { label })}
              description={t("assistant.officialUpgrade.drawer.wakeInstallDesc")}
              confirmLabel={t("assistant.officialUpgrade.drawer.wakeAndInstallButton")}
              cancelLabel={t("common.actions.cancel")}
              onConfirm={() => {
                setConfirmWakeInstall(false);
                void managed.install();
              }}
              anchor={
                <Button
                  size="sm"
                  variant="default"
                  onClick={() => {
                    if (!computerOnline(computer)) {
                      setConfirmWakeInstall((prev) => !prev);
                      return;
                    }
                    void managed.install();
                  }}
                >
                  <DownloadIcon aria-hidden size={14} />
                  <span>
                    {computerOnline(computer)
                      ? t("assistant.officialUpgrade.drawer.installButton")
                      : t("assistant.officialUpgrade.drawer.wakeAndInstallButton")}
                  </span>
                </Button>
              }
            />
          ) : null}
        </div>
        {installPending ? (
          <InstallationStatusIndicator
            phase={progressPhase ?? "installing"}
            label={statusLabel || t("assistant.officialUpgrade.drawer.installing")}
          />
        ) : null}
        {managedState.error ? (
          <p role="alert" className="m-0 type-meta text-[var(--state-danger)]">
            {managedState.error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <AgentOfficialAccount
        service={managed.account}
        agentKey={managed.ref.agentKey}
        label={label}
        online={computerOnline(computer)}
        glyph={<AgentTileAvatar agentKey={managed.ref.agentKey} label={label} size={20} />}
        offlineLoginRequestToken={offlineLoginRequestToken}
        onSignedIn={() => {
          void managed.sources.refresh();
          onContinue();
        }}
      />

      {signedIn ? (
        <div className="flex justify-end">
          <Button size="sm" onClick={onContinue}>
            {t("assistant.settings.modelConfig.selectModel")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
