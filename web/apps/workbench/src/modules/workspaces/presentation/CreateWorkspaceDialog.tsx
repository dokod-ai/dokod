import { useEffect, useMemo, useRef, useState } from "react";
import { useSnapshot } from "valtio";
import { proxy } from "valtio/vanilla";
import { Button } from "@dokod/ui-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { toast } from "@dokod/ui-system/components/sonner";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import {
  AddIcon,
  CheckBoldIcon,
  ShieldLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { RadioIndicator as UiRadioIndicator } from "@dokod/ui-system/components/radio-indicator";
import { WorkspaceNavigationIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { useSlidingIndicator } from "../../../shared/useSlidingIndicator";
import {
  markSecondComputerAgentPreselectSeen,
  shouldPreselectAgentsForNewComputer,
} from "../../../shared/uxDiscoveryGuidance";
import { AgentTileAvatar } from "../../../shared/chat/agentArtwork";
import { useDokodI18n } from "../../../i18n";
import { planLimitMessage } from "../../../shared/errors";
import { preloadPlanUpgrade, type PlanRefusal } from "../../../shared/planUpgrade";
import {
  agentDisplayName,
  type AgentManagementService,
  type AgentManagementState,
} from "../../agent-management/contract";
import {
  computerAgentStatus,
  installableAgentKinds,
} from "../../computers/presentation/agentCatalog";
import type { WorkRegion } from "../../work-region/contract";
import { WorkRegionEntry } from "../../work-region/presentation/WorkRegionEntry";
import type { PlanLimit } from "@dokod/sdk";
import type { Computer } from "../contract";
import { LocalWorkspacePanel } from "./LocalWorkspaceDialog";
import type { CloudComputerCreateOutcome } from "./useCloudComputerCreate";
import { CloudComputerSizePicker } from "./CloudComputerSizePicker";
import { initialComputerSize, type ComputerSizeOption } from "../domain/computerSize";
import type { CloudComputerSize } from "../../computer-directory/contract";
import { acceptedComputerName, nextComputerName } from "../../computer-directory/contract";


export type WorkspaceCreateMode = "cloud" | "local";

const EMPTY_MANAGEMENT_STORE = proxy<
  Pick<AgentManagementState, "directory" | "agentsByComputer">
>({
  directory: {
    phase: "ready",
    refreshing: false,
    error: "",
    catalog: [],
    defaultAgentKey: "",
  },
  agentsByComputer: {},
});

const SELECTED_CARD_CLASS =
  "border-transparent bg-[var(--nav-active-bg)]";
const UNSELECTED_CARD_CLASS =
  "border-[var(--border-1)] bg-transparent hover:bg-[var(--background-hover)]";

function RadioIndicator({ checked }: { checked: boolean }) {
  return <UiRadioIndicator checked={checked} />;
}

function SelectionCheckIndicator({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex size-4 shrink-0 items-center justify-center rounded-[var(--radius-badge)] border transition-colors ${
        checked
          ? "border-[var(--dokod-brand)] bg-[var(--dokod-brand)] text-[var(--dokod-brand-foreground)]"
          : "border-[var(--control-border)] bg-transparent text-transparent"
      }`}
    >
      {checked ? <CheckBoldIcon size={10} className="dokod-pop-check" /> : null}
    </span>
  );
}

export function CreateWorkspaceDialog({
  open,
  initialMode = "cloud",
  onOpenChange,
  createDisabled,
  cloudAllowed = true,
  existingCloudNames = [],
  cloudComputers = [],
  management,
  localWorkspaces,
  onPrepareCreate,
  onCreateCloud,
  sizeOptions = [],
  plan,
  countLimit = null,
  onUpgradePlan,
}: {
  open: boolean;
  initialMode?: WorkspaceCreateMode;
  onOpenChange(open: boolean): void;
  /** Another Cloud Computer is being created or deleted. */
  createDisabled: boolean;
  /** The account may create Cloud Computers; otherwise the dialog only connects a local computer. */
  cloudAllowed?: boolean;
  existingCloudNames?: readonly string[];
  cloudComputers?: readonly Computer[];
  management?: AgentManagementService;
  localWorkspaces: readonly Computer[];
  onPrepareCreate(): void;
  /** Creates a Cloud Computer with optional preinstalled Agent keys, size and region; null when it did not start. */
  onCreateCloud(name: string, agentKeys?: readonly string[], size?: CloudComputerSize, workRegion?: WorkRegion): Promise<CloudComputerCreateOutcome | null>;
  /** The published Cloud Computer sizes for the account's plan; none before the plans are read. */
  sizeOptions?: readonly ComputerSizeOption[];
  /** The account's plan; undefined while it is not held to one. */
  plan?: string;
  /** The plan's Cloud Computer count is used up, so another cannot be created. */
  countLimit?: PlanLimit | null;
  /** Opens what lifts the refusal over this dialog: the plan view, or top-up. */
  onUpgradePlan?(refusal?: PlanRefusal): void;
}) {
  const { t } = useDokodI18n();
  const managementState = useSnapshot(management?.store ?? EMPTY_MANAGEMENT_STORE);
  const [chosenMode, setMode] = useState<WorkspaceCreateMode>(initialMode);
  const mode = cloudAllowed ? chosenMode : "local";
  const entryMode = open ? initialMode : null;
  const [previousEntryMode, setPreviousEntryMode] = useState(entryMode);
  if (entryMode !== previousEntryMode) {
    setPreviousEntryMode(entryMode);
    if (entryMode) setMode(entryMode);
  }
  const openRef = useRef(open);
  openRef.current = open;
  const modeIndicator = useSlidingIndicator(mode);
  const [chosenSize, setChosenSize] = useState<number>();
  const [chosenRegion, setChosenRegion] = useState<WorkRegion>();
  const sizeOption =
    sizeOptions.find((option) => !option.locked && option.memoryMib === chosenSize) ??
    initialComputerSize(sizeOptions);

  const agentKinds = useMemo(() => {
    if (!management) return [];
    const catalog = managementState.directory.catalog;
    return installableAgentKinds(
      catalog,
      cloudComputers,
      managementState.agentsByComputer,
      (agentKey) => agentDisplayName(agentKey, undefined, catalog),
    ).map((kind) => ({
      ...kind,
      installedComputerCount: cloudComputers.filter(
        (computer) =>
          computerAgentStatus(
            managementState.agentsByComputer,
            computer.computerId,
            kind.agentKey,
          ) === "installed",
      ).length,
    }));
  }, [
    cloudComputers,
    management,
    managementState.agentsByComputer,
    managementState.directory.catalog,
  ]);

  const isFirstComputer = cloudComputers.length === 0 && localWorkspaces.length === 0;
  const existingCloudComputerCount = cloudComputers.length;
  const allAgentKeys = useMemo(
    () => agentKinds.map((kind) => kind.agentKey),
    [agentKinds],
  );
  const [selectedAgents, setSelectedAgents] = useState<readonly string[]>(() =>
    open &&
    initialMode === "cloud" &&
    shouldPreselectAgentsForNewComputer(existingCloudComputerCount)
      ? allAgentKeys
      : [],
  );
  const preselectDecisionRef = useRef<boolean | null>(null);
  const initializedSelectionRef = useRef(
    open && initialMode === "cloud" && allAgentKeys.length > 0,
  );
  const userTouchedSelectionRef = useRef(false);
  const isCloud = mode === "cloud";

  const chosenAgents = agentKinds.filter((kind) =>
    selectedAgents.includes(kind.agentKey),
  );

  const selectedAlreadyInstalledAgents = useMemo(() => {
    if (!management || selectedAgents.length === 0 || agentKinds.length === 0) return [];
    const allComputers = [...cloudComputers, ...localWorkspaces];
    return agentKinds.filter(
      (kind) =>
        selectedAgents.includes(kind.agentKey) &&
        allComputers.some(
          (computer) =>
            computerAgentStatus(
              managementState.agentsByComputer,
              computer.computerId,
              kind.agentKey,
            ) === "installed",
        ),
    );
  }, [
    agentKinds,
    cloudComputers,
    localWorkspaces,
    management,
    managementState.agentsByComputer,
    selectedAgents,
  ]);

  const resolvePreselectForCurrentOpen = () => {
    if (preselectDecisionRef.current === null) {
      preselectDecisionRef.current = shouldPreselectAgentsForNewComputer(
        existingCloudComputerCount,
      );
    }
    return preselectDecisionRef.current;
  };

  useEffect(() => {
    if (!open) {
      preselectDecisionRef.current = null;
      initializedSelectionRef.current = false;
      userTouchedSelectionRef.current = false;
      setSelectedAgents([]);
      return;
    }
    setChosenSize(undefined);
    setChosenRegion(undefined);
    userTouchedSelectionRef.current = false;
    if (initialMode === "cloud" && allAgentKeys.length > 0) {
      setSelectedAgents(resolvePreselectForCurrentOpen() ? allAgentKeys : []);
      initializedSelectionRef.current = true;
    } else {
      setSelectedAgents([]);
      initializedSelectionRef.current = false;
    }
    onPrepareCreate();
  }, [open, initialMode]);

  useEffect(() => {
    if (!open || !isCloud || userTouchedSelectionRef.current || initializedSelectionRef.current) return;
    if (allAgentKeys.length === 0) return;
    setSelectedAgents(resolvePreselectForCurrentOpen() ? allAgentKeys : []);
    initializedSelectionRef.current = true;
  }, [open, isCloud, allAgentKeys, existingCloudComputerCount]);

  useEffect(() => {
    if (
      open &&
      isCloud &&
      initializedSelectionRef.current &&
      existingCloudComputerCount === 1 &&
      selectedAlreadyInstalledAgents.length > 0
    ) {
      markSecondComputerAgentPreselectSeen();
    }
  }, [open, isCloud, existingCloudComputerCount, selectedAlreadyInstalledAgents.length]);

  const toggleAgent = (agentKey: string) => {
    userTouchedSelectionRef.current = true;
    setSelectedAgents((current) =>
      current.includes(agentKey)
        ? current.filter((key) => key !== agentKey)
        : [...current, agentKey],
    );
  };

  const credentialSafetyNotice = isFirstComputer ? (
    <div
      data-testid="create-workspace-credential-note"
      className="flex items-start gap-2 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--surface-inset)] px-3 py-2 type-meta leading-[18px] text-[var(--text-secondary)]"
    >
      <ShieldLinedIcon
        aria-hidden
        size={14}
        className="mt-0.5 shrink-0 text-[var(--text-tertiary)]"
      />
      <p className="m-0 min-w-0">
        {t("computers.management.officialAccount.credentialSafetyNote")}
      </p>
    </div>
  ) : null;
  const defaultCloudName = useMemo(() => {
    const used = new Set(
      existingCloudNames
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
    );
    return nextComputerName(used, (number) =>
      t("common.computer.name", { number }),
    );
  }, [existingCloudNames, t]);

  const acceptedCloudName = acceptedComputerName(defaultCloudName);
  const [submitting, setSubmitting] = useState(false);
  const [refused, setRefused] = useState("");
  // A new plan answers the refusal; so does opening the dialog again.
  useEffect(() => setRefused(""), [open, plan]);
  const countUpgrade = Boolean(countLimit?.requiredPlan);
  const cloudSubmitDisabled = createDisabled || submitting || !acceptedCloudName.ok || Boolean(countLimit);
  const cloudNotice = countLimit ? planLimitMessage(countLimit) : t(refused);

  const handleCloudSubmit = async () => {
    if (cloudSubmitDisabled || !acceptedCloudName.ok) return;
    const chosenKeys = chosenAgents.map((kind) => kind.agentKey);
    const size = sizeOption ? { cpuCount: sizeOption.cpuCount, memoryMib: sizeOption.memoryMib } : undefined;
    setRefused("");
    setSubmitting(true);
    const outcome = await onCreateCloud(acceptedCloudName.name, chosenKeys.length > 0 ? chosenKeys : undefined, size, chosenRegion).finally(() => setSubmitting(false));
    if (!outcome || !openRef.current) return;
    if (outcome.created) return onOpenChange(false);
    // The form stays as it was filled in, under what lifts the refusal.
    setRefused(outcome.message);
    if (!outcome.refusal) return;
    onUpgradePlan?.(outcome.refusal);
    // What opens covers this dialog and its notice, so the reason is said over it too.
    toast.error(outcome.message);
  };

  // What creating would do is not said while the notice says it cannot be done.
  const cloudFooterNote =
    cloudNotice ? "" :
    chosenAgents.length > 0 && acceptedCloudName.ok
      ? t("computers.computer.newComputerDialog.footer", {
          computer: acceptedCloudName.name,
          agents: chosenAgents
            .map((kind) => kind.label)
            .join(t("computers.computer.newComputerDialog.agentSeparator")),
        })
      : t("workspaces.create.footerCloudNote");

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
    >
      <DialogContent
        closeLabel={t("common.actions.close")}
        className="dokod-dialog flex max-h-[85vh] flex-col gap-5 sm:max-w-[600px]"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <WorkspaceNavigationIcon aria-hidden size={18} filled className="shrink-0 text-[var(--text-secondary)]" />
            {t("workspaces.create.title")}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t("workspaces.create.title")}
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-1 -my-1 min-h-0 overflow-y-auto overscroll-contain px-1 py-1">
          {/* Section 1: Choose workspace type */}
          <section
            aria-labelledby="create-workspace-type-heading"
            className="mb-5 flex min-w-0 flex-col gap-2"
          >
            <h3
              id="create-workspace-type-heading"
              className="m-0 type-small-strong text-[var(--text-primary)]"
            >
              {t("workspaces.create.step1Title")}
            </h3>
            <div className="relative">
              <div
                ref={modeIndicator.containerRef}
                role="radiogroup"
                aria-label={t("workspaces.create.typeGroupAria")}
                className="relative grid grid-cols-1 gap-3 sm:grid-cols-2"
                onKeyDown={(event) => {
                  let next: WorkspaceCreateMode;
                  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
                    next = mode === "cloud" ? "local" : "cloud";
                  } else if (event.key === "Home") {
                    next = "cloud";
                  } else if (event.key === "End") {
                    next = "local";
                  } else {
                    return;
                  }
                  event.preventDefault();
                  setMode(next);
                  event.currentTarget
                    .querySelector<HTMLButtonElement>(`[data-indicator-key="${next}"]`)
                    ?.focus();
                }}
              >
                {modeIndicator.style ? (
                  <span
                    aria-hidden
                    data-animated={modeIndicator.animated ? "true" : undefined}
                    style={modeIndicator.style}
                    className="dokod-sliding-indicator z-0 rounded-[var(--radius-row)] bg-[var(--nav-active-bg)]"
                  />
                ) : null}
                {(
                  [
                    {
                      value: "cloud" as const,
                      title: t("workspaces.create.cloudTitle"),
                      description: t("workspaces.create.cloudDescription"),
                    },
                    {
                      value: "local" as const,
                      title: t("workspaces.create.localTitle"),
                      description: t("workspaces.create.localDescription"),
                    },
                  ] as const
                ).map((option) => {
                  const checked = mode === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      tabIndex={checked ? 0 : -1}
                      data-indicator-key={option.value}
                      disabled={option.value === "cloud" && !cloudAllowed}
                      onClick={() => setMode(option.value)}
                      className={`dokod-selectable-card relative z-10 flex min-w-0 cursor-pointer items-start gap-3 rounded-[var(--radius-row)] border px-3.5 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-focus)] ${
                        checked
                          ? modeIndicator.style
                            ? "border-transparent bg-transparent"
                            : SELECTED_CARD_CLASS
                          : UNSELECTED_CARD_CLASS
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-[var(--radius-control)] transition-colors ${
                          checked
                            ? "bg-[var(--surface-segment-active)] text-[var(--text-primary-strong)] shadow-[var(--surface-segment-active-shadow)]"
                            : "bg-[var(--glyph-surface)] text-[var(--text-primary)]"
                        }`}
                      >
                        {option.value === "local" ? (
                          <LocalRuntimeLinedIcon
                            size={16}
                            className="dokod-workspace-local-icon"
                          />
                        ) : (
                          <CloudRuntimeLinedIcon size={16} />
                        )}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex items-start justify-between gap-2">
                          <span className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 ${option.value === "cloud" ? "pr-10" : ""}`}>
                            <span
                              className={`min-w-0 type-small leading-[18px] transition-colors [overflow-wrap:anywhere] ${
                                checked
                                  ? "font-semibold text-[var(--text-primary-strong)]"
                                  : "font-medium text-[var(--text-primary)]"
                              }`}
                            >
                              {option.title}
                            </span>
                          </span>
                          <RadioIndicator checked={checked} />
                        </span>
                        <span
                          className={`type-meta leading-[16px] transition-colors ${
                            checked
                              ? "text-[var(--text-secondary)]"
                              : "text-[var(--text-tertiary)]"
                          }`}
                        >
                          {option.description}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {isCloud ? (
                // Over the Cloud Computer card, left of its radio: a button cannot hold another control.
                <div className="absolute top-2 right-[38px] z-20 flex sm:right-[calc(50%+44px)]">
                  <WorkRegionEntry
                    disabled={submitting}
                    value={chosenRegion}
                    onChange={setChosenRegion}
                    cloudComputers={cloudComputers}
                  />
                </div>
              ) : null}
            </div>
          </section>

          {isCloud && sizeOptions.length > 0 ? (
            <CloudComputerSizePicker
              options={sizeOptions}
              selected={sizeOption?.memoryMib}
              onSelect={setChosenSize}
              onUpgrade={() => onUpgradePlan?.()}
            />
          ) : null}

          <div>
            {agentKinds.length > 0 ? (
              <section
                inert={!isCloud}
                aria-labelledby="create-workspace-agents-label"
                className={isCloud ? "flex min-w-0 flex-col gap-2.5" : "hidden"}
              >
                <h3
                  id="create-workspace-agents-label"
                  className="m-0 min-w-0 truncate type-small-strong text-[var(--text-primary)]"
                >
                  {t("computers.computer.newComputerDialog.agentsLabel")}
                </h3>

                {credentialSafetyNotice}

                <div
                  role="group"
                  aria-labelledby="create-workspace-agents-label"
                  className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2"
                >
                  {agentKinds.map((kind) => {
                    const checked = selectedAgents.includes(kind.agentKey);
                    const installStatusText =
                      kind.installedComputerCount > 0
                        ? t(
                            "computers.computer.newComputerDialog.installedOnComputers",
                            { count: kind.installedComputerCount },
                          )
                        : "";
                    return (
                      <button
                        key={kind.agentKey}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        onClick={() => toggleAgent(kind.agentKey)}
                        className={`dokod-selectable-card relative flex min-h-[60px] min-w-0 cursor-pointer items-center gap-3 rounded-[var(--radius-row)] border px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-focus)] ${
                          checked ? SELECTED_CARD_CLASS : UNSELECTED_CARD_CLASS
                        }`}
                      >
                        <span className="dokod-agent-avatar-ring inline-flex size-8 shrink-0 items-center justify-center rounded-full">
                          <AgentTileAvatar
                            agentKey={kind.agentKey}
                            label={kind.label}
                            size={32}
                          />
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="flex items-center justify-between gap-2">
                            <span
                              className={`truncate type-small leading-[18px] transition-colors ${
                                checked
                                  ? "font-semibold text-[var(--text-primary-strong)]"
                                  : "font-medium text-[var(--text-primary)]"
                              }`}
                            >
                              {kind.label}
                            </span>
                            <SelectionCheckIndicator checked={checked} />
                          </span>
                          {installStatusText ? (
                            <OverflowTooltip label={installStatusText}>
                              <span
                                className={`truncate type-meta leading-[16px] transition-colors ${
                                  checked
                                    ? "text-[var(--text-secondary)]"
                                    : "text-[var(--text-tertiary)]"
                                }`}
                              >
                                {installStatusText}
                              </span>
                            </OverflowTooltip>
                          ) : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : (
              <p
                inert={!isCloud}
                className={isCloud && cloudFooterNote ? "m-0 text-center type-small text-[var(--text-secondary)]" : "hidden"}
              >
                {cloudFooterNote}
              </p>
            )}
            {!isCloud && <LocalWorkspacePanel />}
          </div>
        </div>

        <DialogFooter className="grid shrink-0 grid-cols-1 items-end gap-3 border-t border-[var(--border-1)] pt-4">
          {isCloud && cloudNotice ? (
            <p
              role={refused ? "alert" : "status"}
              data-testid="create-cloud-notice"
              className="m-0 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--surface-inset)] px-3 py-2 type-small text-[var(--text-primary)]"
            >
              {cloudNotice}
            </p>
          ) : null}
          <div
            inert={!isCloud}
            className={isCloud ? "flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between" : "hidden"}
          >
            {agentKinds.length > 0 && cloudFooterNote ? (
              <OverflowTooltip label={cloudFooterNote}>
                <span className="dokod-clamp-text type-meta leading-[16px] text-[var(--text-tertiary)]">
                  <SoftWrapText text={cloudFooterNote} />
                </span>
              </OverflowTooltip>
            ) : (
              <span />
            )}
            <div className="flex shrink-0 items-center justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                {t("workspaces.create.cancel")}
              </Button>
              {countUpgrade ? (
                <Button
                  type="button"
                  className="h-auto min-h-8 whitespace-normal"
                  data-testid="create-cloud-count-upgrade"
                  onPointerEnter={() => preloadPlanUpgrade("limit")}
                  onFocus={() => preloadPlanUpgrade("limit")}
                  onClick={() => onUpgradePlan?.("limit")}
                >
                  {t("common.requestErrors.upgradePlan")}
                </Button>
              ) : (
                <Button
                  type="button"
                  className="h-auto min-h-8 whitespace-normal"
                  data-testid="create-cloud-workspace-submit"
                  disabled={cloudSubmitDisabled}
                  aria-busy={submitting || undefined}
                  onClick={() => void handleCloudSubmit()}
                >
                  {submitting ? <Spinner size={14} /> : <AddIcon aria-hidden size={14} />}
                  {t("workspaces.create.createComputer")}
                </Button>
              )}
            </div>
          </div>
          {!isCloud && (
            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t("workspaces.create.close")}
              </Button>
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
