import { useEffect, useMemo, useRef, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { RadioIndicator as UiRadioIndicator } from "@dokod/ui-system/components/radio-indicator";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import {
  AddIcon,
  CheckBoldIcon,
  ShieldLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { AutoHeightMorph } from "../../../shared/AutoHeightMorph";
import { useSlidingIndicator } from "../../../shared/useSlidingIndicator";
import {
  markSecondComputerAgentPreselectSeen,
  shouldPreselectAgentsForNewComputer,
} from "../../../shared/uxDiscoveryGuidance";
import { AgentTileAvatar } from "../../../shared/chat/agentArtwork";
import type { AgentManagementService } from "../../agent-management/contract";
import { cloudComputers, IComputerDirectory } from "../../computer-directory/contract";
import { useDokodI18n } from "../../../i18n";
import type { WorkRegion } from "../../work-region/contract";
import { WorkRegionEntry } from "../../work-region/presentation/WorkRegionEntry";
import {
  computerAgentStatus,
  installableAgentKinds,
} from "./agentCatalog";
import "./NewComputerDialog.css";

export type ComputerCreateMode = "cloud" | "local";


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

/**
 * Creates one cloud computer with the chosen Agents. Each kind is either
 * chosen or not, so the new computer holds each kind at most once.
 */
export function NewComputerDialog({
  open,
  onOpenChange,
  management,
  labelOf,
  nextComputerName,
  createDisabled,
  onCreate,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  management: AgentManagementService;
  labelOf(agentKey: string): string;
  nextComputerName: string;
  createDisabled: boolean;
  /** workRegion is omitted unless another region was picked. */
  onCreate(agentKeys: readonly string[], name: string, workRegion?: WorkRegion): void;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(management.store);
  const directory = useService(IComputerDirectory);
  const directoryState = useSnapshot(directory.store);
  const computers = useMemo(() => cloudComputers(directoryState), [directoryState]);

  const kinds = useMemo(
    () =>
      installableAgentKinds(
        state.directory.catalog,
        computers,
        state.agentsByComputer,
        labelOf,
      ).map((kind) => ({
        ...kind,
        installedComputerCount: computers.filter(
          (computer) =>
            computerAgentStatus(
              state.agentsByComputer,
              computer.computerId,
              kind.agentKey,
            ) === "installed",
        ).length,
      })),
    [state.directory.catalog, computers, state.agentsByComputer, labelOf],
  );

  const isFirstComputer = directoryState.directory.computers.length === 0;
  const existingCloudComputerCount = computers.length;

  const allAgentKeys = useMemo(
    () => kinds.map((kind) => kind.agentKey),
    [kinds],
  );
  const [mode, setMode] = useState<ComputerCreateMode>("cloud");
  const isCloud = mode === "cloud";
  const [selected, setSelected] = useState<readonly string[]>(() =>
    open && shouldPreselectAgentsForNewComputer(existingCloudComputerCount)
      ? allAgentKeys
      : [],
  );
  const selectedAlreadyInstalledAgents = useMemo(() => {
    if (selected.length === 0) return [];
    return kinds.filter(
      (kind) =>
        selected.includes(kind.agentKey) &&
        directoryState.directory.computers.some(
          (computer) =>
            computerAgentStatus(
              state.agentsByComputer,
              computer.computerId,
              kind.agentKey,
            ) === "installed",
        ),
    );
  }, [directoryState.directory.computers, kinds, selected, state.agentsByComputer]);
  const [chosenRegion, setChosenRegion] = useState<WorkRegion>();
  const modeIndicator = useSlidingIndicator(mode);
  const preselectDecisionRef = useRef<boolean | null>(null);
  const initializedSelectionRef = useRef(false);
  const userTouchedSelectionRef = useRef(false);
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
      setSelected([]);
      return;
    }
    setMode("cloud");
    setChosenRegion(undefined);
    userTouchedSelectionRef.current = false;
    if (allAgentKeys.length > 0) {
      setSelected(resolvePreselectForCurrentOpen() ? allAgentKeys : []);
      initializedSelectionRef.current = true;
    } else {
      setSelected([]);
      initializedSelectionRef.current = false;
    }
  }, [open]);
  useEffect(() => {
    if (!open || !isCloud || userTouchedSelectionRef.current || initializedSelectionRef.current) return;
    if (allAgentKeys.length === 0) return;
    setSelected(resolvePreselectForCurrentOpen() ? allAgentKeys : []);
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

  const toggle = (agentKey: string) => {
    userTouchedSelectionRef.current = true;
    setSelected((current) =>
      current.includes(agentKey)
        ? current.filter((key) => key !== agentKey)
        : [...current, agentKey],
    );
  };

  const chosen = kinds.filter((kind) => selected.includes(kind.agentKey));

  const title = t("computers.computer.newComputerDialog.title");
  const canSubmit = isCloud && chosen.length > 0 && !createDisabled;
  const credentialSafetyNotice = isFirstComputer ? (
    <div
      data-testid="new-computer-credential-note"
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
  const footer = isCloud
    ? chosen.length
      ? t("computers.computer.newComputerDialog.footer", {
          computer: nextComputerName,
          agents: chosen
            .map((kind) => kind.label)
            .join(t("computers.computer.newComputerDialog.agentSeparator")),
        })
      : t("computers.computer.newComputerDialog.footerEmpty")
    : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        closeLabel={t("common.actions.close")}
        className="dokod-dialog dokod-new-computer-dialog flex max-h-[85vh] flex-col gap-5 sm:max-w-[600px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2 pr-8">
            {title}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {title}
          </DialogDescription>
        </DialogHeader>

        <AutoHeightMorph
          className="min-h-0 flex-1 overflow-y-auto -mx-1 -my-1"
          innerClassName="flex flex-col gap-5 px-1 py-1"
        >
          {/* Section 1: Choose computer type */}
          <section
            aria-labelledby="new-computer-type-heading"
            className="flex min-w-0 flex-col gap-2"
          >
            <h3
              id="new-computer-type-heading"
              className="m-0 type-small-strong text-[var(--text-primary)]"
            >
              {t("computers.computer.newComputerDialog.typeTitle")}
            </h3>
            <div className="relative">
              <div
                ref={modeIndicator.containerRef}
                role="radiogroup"
                aria-label={t("computers.computer.newComputerDialog.typeGroupAria")}
                className="relative grid grid-cols-1 gap-3 sm:grid-cols-2"
                onKeyDown={(event) => {
                  let next: ComputerCreateMode;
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
                      title: t("computers.computer.newComputerDialog.cloudTitle"),
                      description: t("computers.computer.newComputerDialog.cloudDescription"),
                    },
                    {
                      value: "local" as const,
                      title: t("computers.computer.newComputerDialog.localTitle"),
                      description: t("computers.computer.newComputerDialog.localDescription"),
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
                      onClick={() => setMode(option.value)}
                      className={`dokod-selectable-card relative z-10 flex min-w-0 cursor-pointer items-start gap-3 rounded-[var(--radius-row)] border px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-focus)] ${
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
                          <span className={`flex min-w-0 items-center gap-1.5 ${option.value === "cloud" ? "pr-10" : ""}`}>
                            <span
                              className={`min-w-0 [overflow-wrap:anywhere] type-small leading-[18px] transition-colors ${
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
                    disabled={createDisabled}
                    value={chosenRegion}
                    onChange={setChosenRegion}
                    cloudComputers={computers}
                  />
                </div>
              ) : null}
            </div>
          </section>

          {isCloud ? (
            <div key="cloud-computer-fields" className="dokod-step-enter flex min-w-0 flex-col gap-5">
              <section
                aria-labelledby="new-computer-agents-label"
                className="flex flex-col gap-2.5"
              >
                <h3
                  id="new-computer-agents-label"
                  className="m-0 min-w-0 truncate type-small-strong text-[var(--text-primary)]"
                >
                  {t("computers.computer.newComputerDialog.agentsLabel")}
                </h3>

                {credentialSafetyNotice}

                <div
                  role="group"
                  aria-labelledby="new-computer-agents-label"
                  className="grid grid-cols-1 gap-3 sm:grid-cols-2"
                >
                  {kinds.map((kind) => {
                    const checked = selected.includes(kind.agentKey);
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
                        onClick={() => toggle(kind.agentKey)}
                        className={`dokod-selectable-card relative flex min-h-[60px] min-w-0 cursor-pointer items-center gap-3 rounded-[var(--radius-row)] border px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-focus)] ${
                          checked ? SELECTED_CARD_CLASS : UNSELECTED_CARD_CLASS
                        }`}
                      >
                        <span className="dokod-agent-avatar-ring shrink-0">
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
            </div>
          ) : (
            <div key="local-computer-coming-soon" className="dokod-step-enter flex flex-col gap-3">
              {credentialSafetyNotice}
              <section
                aria-labelledby="new-computer-local-heading"
                className="flex min-w-0 flex-col items-center justify-center gap-3 rounded-[var(--radius-row)] border border-[var(--border-1)] bg-[var(--transparency-block)] px-6 py-10 text-center"
              >
                <span
                  aria-hidden="true"
                  className="grid size-10 place-items-center rounded-[var(--radius-control)] bg-[var(--glyph-surface)] text-[var(--text-secondary)]"
                >
                  <LocalRuntimeLinedIcon size={18} className="dokod-workspace-local-icon" />
                </span>
                <div className="flex max-w-[380px] flex-col gap-1">
                  <h3
                    id="new-computer-local-heading"
                    className="m-0 type-small-strong text-[var(--text-primary)]"
                  >
                    {t("computers.computer.newComputerDialog.localComingSoonTitle")}
                  </h3>
                  <p className="m-0 text-pretty type-meta leading-[19px] text-[var(--text-tertiary)]">
                    {t("computers.computer.newComputerDialog.localComingSoonDescription")}
                  </p>
                </div>
              </section>
            </div>
          )}
        </AutoHeightMorph>

        <DialogFooter className="flex shrink-0 flex-col gap-2 border-t border-[var(--border-1)] pt-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          {footer ? (
            <div className="flex min-h-10 min-w-0 flex-1 items-center sm:h-10">
              <OverflowTooltip label={footer}>
                <span
                  key={`${mode}:${nextComputerName}:${selected.join(",")}`}
                  className="dokod-note-fade dokod-clamp-text type-meta leading-5 text-[var(--text-tertiary)]"
                >
                  <SoftWrapText text={footer} />
                </span>
              </OverflowTooltip>
            </div>
          ) : null}
          <div className="flex shrink-0 items-center justify-end gap-2 sm:ml-auto sm:min-h-10">
            <Button
              type="button"
              variant={isCloud ? "ghost" : "outline"}
              className="whitespace-nowrap"
              onClick={() => onOpenChange(false)}
            >
              {isCloud ? t("common.actions.cancel") : t("common.actions.close")}
            </Button>
            {isCloud ? (
              <Button
                type="button"
                variant="default"
                className="whitespace-nowrap"
                disabled={!canSubmit}
                onClick={() => {
                  if (!canSubmit) return;
                  onCreate(
                    chosen.map((kind) => kind.agentKey),
                    nextComputerName,
                    chosenRegion,
                  );
                  onOpenChange(false);
                }}
              >
                <AddIcon aria-hidden size={14} />
                {t("computers.computer.newComputerDialog.submit")}
              </Button>
            ) : null}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
