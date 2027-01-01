import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useService } from "@dokod/infra/di";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { toast } from "@dokod/ui-system/components/sonner";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { useDokodI18n } from "../../../i18n";
import { ASSISTANT_SETTINGS_PATH } from "../../../shared/AssistantRoutingInlineLink";
import { ENTITY_TITLE_SLOT, TruncatedEntityTitle } from "../../../shared/TruncatedEntityTitle";
import { AgentTileAvatar } from "../../../shared/chat/agentArtwork";
import { ModelSourceKeyGlyph } from "../../../shared/chat/ModelSource";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import {
  agentDisplayName,
  compareAgentKeys,
  isInstalled,
  type AgentManagementService,
  type ManagedAgent,
} from "../../agent-management/contract";
import { IRouterMigrationService, type RouterOwnershipCheck } from "../../assistant/contract";
import {
  RouterMigrationSection,
  routerMigrationCandidateKey,
  type RouterMigrationAction,
  type RouterMigrationCandidate,
} from "../../assistant/presentation";
import {
  computerDirectoryGroups,
  computerTitle,
  IComputerDirectory,
  isCloudComputer,
} from "../../computer-directory/contract";
import type { Computer } from "../contract";

export interface ComputerDeleteTarget {
  readonly kind: "local" | "cloud";
  readonly computerId: string;
}

/** Whether a computer can be deleted now, and the one whose deletion is being confirmed. */
export function useComputerDeletion() {
  const computerDirectory = useService(IComputerDirectory);
  const { directory, activity } = usePaneSnapshot(computerDirectory.store);
  const [target, setTarget] = useState<ComputerDeleteTarget | null>(null);
  const request = useCallback((computer: Computer) => {
    computerDirectory.prepareRemove();
    setTarget({ kind: computer.kind, computerId: computer.computerId });
  }, [computerDirectory]);
  const clear = useCallback(() => setTarget(null), []);
  return { target, request, clear, disabled: directory.phase !== "ready" || !!activity.deletingId };
}

/** Confirms deleting one computer, and where doko moves when it ran there. */
export function ComputerDeleteDialog({
  target,
  management: mgmt,
  onClose,
  onDeleted,
}: {
  target: ComputerDeleteTarget;
  management: AgentManagementService;
  onClose(): void;
  onDeleted(computerId: string): void;
}) {
  const { t } = useDokodI18n();
  const navigate = useNavigate();
  const computerDirectory = useService(IComputerDirectory);
  const { directory, activity: directoryActivity } = usePaneSnapshot(computerDirectory.store);
  const { cloud } = useMemo(() => computerDirectoryGroups(directory.computers), [directory.computers]);
  const mgmtState = usePaneSnapshot(mgmt.store);
  const routerMigration = useService(IRouterMigrationService);
  const [computerOwnership, setComputerOwnership] = useState<RouterOwnershipCheck>({
    status: target.kind === "cloud" ? "loading" : "unaffected",
  });
  const [computerOwnershipAttempt, setComputerOwnershipAttempt] = useState(0);
  const [computerMigrationAction, setComputerMigrationAction] =
    useState<RouterMigrationAction>("migrate");
  const [computerMigrationKey, setComputerMigrationKey] = useState("");
  const [computerMigrationBusy, setComputerMigrationBusy] = useState(false);
  const [computerMigrationError, setComputerMigrationError] = useState("");
  const computerMigrationInitForRef = useRef("");
  const displayNameFor = (computer: Computer): string =>
    isCloudComputer(computer.kind) ? computerTitle(computer, cloud) : computer.name;
  const deleting = directory.computers.find((item) => item.computerId === target.computerId);
  const deletingInstalledAgents = useMemo(() => {
    const entries = mgmtState.agentsByComputer[target.computerId] ?? {};
    return Object.entries(entries)
      .filter(([, entry]) => isInstalled(entry.management.state))
      .map(([agentKey]) => {
        let managed: ManagedAgent | null = null;
        let label = agentDisplayName(agentKey, undefined, mgmtState.directory.catalog);
        try {
          managed = mgmt.agent({ computerId: target.computerId, agentKey });
          label = managed.label || label;
        } catch {
          // Use fallback display name.
        }
        return { agentKey, label, managed };
      })
      .sort((left, right) => compareAgentKeys(left.agentKey, right.agentKey, mgmtState.directory.catalog));
  }, [target, mgmt, mgmtState.agentsByComputer, mgmtState.directory.catalog]);

  const computerMigrationCandidates = useMemo<readonly RouterMigrationCandidate[]>(() => {
    void cloud;
    void mgmtState.agentsByComputer;
    return routerMigration.candidatesForComputerDeletion(target.computerId);
  }, [
    target,
    mgmtState.agentsByComputer,
    cloud,
    routerMigration,
  ]);

  const usableMigrationCandidates = useMemo(
    () => computerMigrationCandidates.filter((item) => !item.unavailable),
    [computerMigrationCandidates],
  );

  useEffect(() => {
    if (target.kind !== "cloud") return;
    const controller = new AbortController();
    setComputerOwnership({ status: "loading" });
    setComputerMigrationError("");
    void routerMigration
      .inspectComputerOwnership(target.computerId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setComputerOwnership(result);
        }
      });
    return () => controller.abort();
  }, [target, computerOwnershipAttempt, routerMigration]);

  useEffect(() => {
    if (target.kind !== "cloud" || computerOwnership.status !== "affects_router") return;
    if (computerMigrationInitForRef.current !== target.computerId) {
      computerMigrationInitForRef.current = target.computerId;
      if (usableMigrationCandidates.length > 0) {
        setComputerMigrationAction("migrate");
        setComputerMigrationKey(routerMigrationCandidateKey(usableMigrationCandidates[0]!));
      } else {
        setComputerMigrationAction("fallback");
        setComputerMigrationKey("");
      }
      return;
    }
    if (usableMigrationCandidates.length === 0) {
      setComputerMigrationKey("");
      return;
    }
    setComputerMigrationKey((current) =>
      usableMigrationCandidates.some((item) => routerMigrationCandidateKey(item) === current)
        ? current
        : routerMigrationCandidateKey(usableMigrationCandidates[0]!),
    );
  }, [target, usableMigrationCandidates, computerOwnership.status]);

  const deletePending =
    target.kind === "cloud"
      ? computerMigrationBusy || !!directoryActivity.deletingId
      : !!directoryActivity.deletingId;
  const deleteError =
    target.kind === "cloud"
      ? computerMigrationError || directoryActivity.deleteError
      : directoryActivity.deleteError;
  return (
    <ConfirmationDialog
      open
      tone="destructive"
      title={
        target.kind === "cloud"
          ? deleting
            ? (
                <TruncatedEntityTitle
                  template={t("workspaces.page.deleteDialog.titleComputerNamed", {
                    name: ENTITY_TITLE_SLOT,
                  })}
                  name={displayNameFor(deleting)}
                />
              )
            : t("workspaces.page.deleteDialog.titleComputerUnnamed")
          : deleting
            ? (
                <TruncatedEntityTitle
                  template={t("workspaces.page.deleteDialog.titleNamed", {
                    name: ENTITY_TITLE_SLOT,
                  })}
                  name={displayNameFor(deleting)}
                />
              )
            : t("workspaces.page.deleteDialog.titleUnnamed")
      }
      description={
        target.kind === "cloud"
          ? deletingInstalledAgents.length > 0
            ? t("workspaces.page.deleteDialog.descriptionComputerWithAgents")
            : t("workspaces.page.deleteDialog.descriptionComputer")
          : t("workspaces.page.deleteDialog.descriptionLocalWorkspace")
      }
      cancelLabel={t("workspaces.deleteDialog.cancel")}
      confirmLabel={
        deletePending
          ? t("workspaces.deleteDialog.deleting")
          : t("workspaces.deleteDialog.delete")
      }
      confirmBusy={deletePending}
      confirmDisabled={
        target.kind === "cloud" &&
        (computerOwnership.status === "loading" ||
          computerOwnership.status === "error" ||
          (computerOwnership.status === "affects_router" &&
            computerMigrationAction === "migrate" &&
            computerMigrationCandidates.length > 0 &&
            !usableMigrationCandidates.some(
              (item) => routerMigrationCandidateKey(item) === computerMigrationKey,
            )))
      }
      onOpenChange={(open) => {
        if (!open && deletePending) return;
        if (!open) onClose();
      }}
      onConfirm={() => {
        if (target.kind === "cloud") {
          if (computerOwnership.status === "loading" || computerOwnership.status === "error") {
            return;
          }
          void (async () => {
            setComputerMigrationError("");
            setComputerMigrationBusy(true);
            try {
              const selectedCandidate =
                computerOwnership.status === "affects_router" &&
                computerMigrationAction === "migrate" &&
                computerMigrationCandidates.length > 0
                  ? usableMigrationCandidates.find(
                      (item) =>
                        routerMigrationCandidateKey(item) === computerMigrationKey,
                    )
                  : undefined;
              const effectiveAction: RouterMigrationAction =
                selectedCandidate ? "migrate" : "fallback";
              const result = await routerMigration.deleteComputerWithDisposition({
                computerId: target.computerId,
                ownership: computerOwnership,
                action: effectiveAction,
                target: selectedCandidate
                  ? {
                      computerId: selectedCandidate.computerId,
                      agentKey: selectedCandidate.agentKey,
                    }
                  : undefined,
              });
              if (!result.ok) {
                setComputerMigrationError(
                  result.error || t("assistant.errors.dokodUnavailable"),
                );
                return;
              }
              onDeleted(target.computerId);
              if (
                computerOwnership.status === "affects_router" &&
                effectiveAction !== "migrate"
              ) {
                toast.message(t("assistant.routerMigration.routerResetToast"), {
                  action: {
                    label: t("assistant.settings.tabsAria"),
                    onClick: () => void navigate(ASSISTANT_SETTINGS_PATH),
                  },
                });
              }
            } finally {
              setComputerMigrationBusy(false);
            }
          })();
          return;
        }
        void computerDirectory.remove(target.computerId).then((removed) => {
          if (!removed) return;
          onDeleted(target.computerId);
        });
      }}
    >
      <div className="flex flex-col gap-3">
        {target.kind === "cloud" ? (
          <RouterMigrationSection
            mode="delete-computer"
            ownership={computerOwnership}
            onRetryOwnership={() => setComputerOwnershipAttempt((n) => n + 1)}
            candidates={computerMigrationCandidates}
            action={computerMigrationAction}
            selectedKey={computerMigrationKey}
            onActionChange={setComputerMigrationAction}
            onSelectTarget={setComputerMigrationKey}
            disabled={computerMigrationBusy || !!directoryActivity.deletingId}
          />
        ) : null}
        {target.kind === "cloud" && deletingInstalledAgents.length > 0 ? (
          <div className="overflow-hidden rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-well)]">
            <div className="border-b border-[var(--border-1)] px-3 py-2">
              <span className="block type-meta font-medium text-[var(--text-secondary)]">
                {t("workspaces.page.deleteDialog.installedAgentsHeading", {
                  count: deletingInstalledAgents.length,
                })}
              </span>
            </div>
            <div className="flex flex-col divide-y divide-[var(--surface-divider)] bg-[var(--background-fronted)] px-3">
              {deletingInstalledAgents.map((agent) =>
                agent.managed ? (
                  <DeletingManagedAgentRow
                    key={agent.agentKey}
                    managed={agent.managed}
                    agentKey={agent.agentKey}
                    label={agent.label}
                  />
                ) : (
                  <div
                    key={agent.agentKey}
                    className="flex min-w-0 items-center gap-2.5 py-2.5 text-[13px] font-medium leading-[18px] text-[var(--text-primary)]"
                  >
                    <AgentTileAvatar
                      agentKey={agent.agentKey}
                      label={agent.label}
                      size={20}
                    />
                    <span className="truncate">{agent.label}</span>
                  </div>
                ),
              )}
            </div>
          </div>
        ) : null}
        {deleteError ? (
          <p
            role="alert"
            className="m-0 rounded-[var(--radius-input)] border border-[color-mix(in_srgb,var(--state-danger)_24%,transparent)] bg-[var(--on-danger)] px-3 py-2 type-meta text-[var(--state-danger)]"
          >
            {deleteError}
          </p>
        ) : null}
      </div>
    </ConfirmationDialog>
  );
}

/** Passive read-only summary of one Agent's signed-in official account and bound API keys. */
function DeletingManagedAgentRow({
  managed,
  agentKey,
  label,
}: {
  managed: ManagedAgent;
  agentKey: string;
  label: string;
}) {
  const { t } = useDokodI18n();
  const managedState = usePaneSnapshot(managed.store);
  const accountState = usePaneSnapshot(managed.account.store);
  const sourcesState = usePaneSnapshot(managed.sources.store);

  useEffect(() => {
    void managed.sources.refresh();
    return managed.observe();
  }, [managed]);

  const officialSignedIn =
    accountState.status === "signed_in" ||
    managedState.management.account === "signed_in" ||
    sourcesState.sources.some(
      (source) => source.kind === "official_subscription",
    );
  const officialEmail = officialSignedIn
    ? accountState.accountLabel.trim()
    : "";
  const apiSources = sourcesState.sources.filter(
    (source) => source.kind === "api",
  );
  const hasDetails = officialSignedIn || apiSources.length > 0;

  return (
    <div className="flex flex-col gap-1.5 py-2.5">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-2.5 text-[13px] font-medium leading-[18px] text-[var(--text-primary)]">
          <AgentTileAvatar agentKey={agentKey} label={label} size={20} />
          <span className="truncate">{label}</span>
        </span>
        {!hasDetails && sourcesState.phase === "loading" ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 type-meta text-[var(--text-tertiary)]">
            <Spinner size={12} />
            <span>{t("workspaces.page.deleteDialog.loadingAgentDetails")}</span>
          </span>
        ) : null}
      </div>
      {hasDetails ? (
        <div className="flex flex-wrap items-center gap-1.5 pl-[30px]">
          {officialSignedIn ? (
            <OverflowTooltip
              label={
                officialEmail
                  ? t("workspaces.page.deleteDialog.officialAccountWithEmailTitle", { email: officialEmail })
                  : undefined
              }
              targetSelector=".truncate"
            >
              <span className="inline-flex max-w-full items-center gap-1.5 rounded border border-[var(--border-1)] bg-[var(--background-fronted)] px-1.5 py-0.5 type-meta text-[var(--text-secondary)]">
                <StatusDot tone="green" size="xs" />
                <span className="truncate">
                  {officialEmail
                    ? t("workspaces.page.deleteDialog.officialAccountWithEmail", { email: officialEmail })
                    : t("workspaces.page.deleteDialog.officialAccount")}
                </span>
              </span>
            </OverflowTooltip>
          ) : null}
          {apiSources.map((source) => (
            <OverflowTooltip
              key={source.modelSourceId}
              label={
                source.baseUrl
                  ? `${source.name} (${source.baseUrl})`
                  : source.name
              }
              targetSelector=".truncate"
              alwaysShow={Boolean(source.baseUrl)}
            >
              <span className="inline-flex max-w-full items-center gap-1 rounded border border-[var(--border-1)] bg-[var(--background-fronted)] px-1.5 py-0.5 type-meta text-[var(--text-secondary)]">
                <ModelSourceKeyGlyph size="sm" />
                <span className="truncate">{source.name}</span>
              </span>
            </OverflowTooltip>
          ))}
        </div>
      ) : null}
    </div>
  );
}
