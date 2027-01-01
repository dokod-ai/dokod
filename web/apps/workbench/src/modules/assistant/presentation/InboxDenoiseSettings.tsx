import "./assistantSettingsSurface.css";
import { useEffect, useId, useMemo, useRef, useState, type Ref } from "react";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { Switch } from "@dokod/ui-system/components/switch";
import { ArrowUpRightIcon, ChevronDownIcon, ConnectorLinedIcon, FiltersLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import {
  MEMORY_USER_DENOISE_PATH,
  type InboxDenoiseStrength,
} from "@dokod/sdk";
import { useSnapshot } from "valtio";
import { useDokodI18n } from "../../../i18n";
import { IAssistantDocuments, IAssistantInboxSettings } from "../contract";
import { memoryEditScopeKey, splitOwnerAndDreamSections } from "../domain/memoryTree";
import type { InboxSettingsSection } from "./InboxSettingsDialog";
import { MemoryEditComposer, type MemoryEditPreset } from "./MemoryEditComposer";
import { MemoryReadOnlyView } from "./MemoryReadOnlyView";
import { connectorIcon, connectorLabel } from "./inboxOrigin";
import { useMemoryEditRealtimeSync } from "./useMemoryEditRealtimeSync";

const strengths: readonly InboxDenoiseStrength[] = ["loose", "standard", "strict"];

const priorityLevels = [
  { key: "urgent", minExpandedCount: 1 },
  { key: "workImpact", minExpandedCount: 2 },
  { key: "actionable", minExpandedCount: 3 },
  { key: "later", minExpandedCount: 4 },
] as const;

const expandedLevelCount: Record<InboxDenoiseStrength, number> = {
  loose: 4,
  standard: 3,
  strict: 2,
};

const ruleTemplateKeys = ["directAsk", "routineDigest", "criticalAlerts"] as const;

type TranslateFn = ReturnType<typeof useDokodI18n>["t"];

function SettingsErrorBanner({
  error,
  showRetry,
  onRetry,
  t,
}: {
  error: string | null;
  showRetry: boolean;
  onRetry: () => void;
  t: TranslateFn;
}) {
  if (!error) return null;
  return (
    <div
      className="flex items-center justify-between gap-2 type-meta text-[var(--state-danger)]"
      role="alert"
    >
      <span>{error}</span>
      {showRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t("common.actions.retry")}
        </Button>
      ) : null}
    </div>
  );
}

function DenoisePriorityMeter({
  strength,
  t,
}: {
  strength: InboxDenoiseStrength;
  t: TranslateFn;
}) {
  const visibleCount = expandedLevelCount[strength];
  return (
    <div
      className="grid grid-cols-4 gap-1.5 pt-1"
      aria-label={t("assistant.inboxDenoise.meterAria")}
    >
      {priorityLevels.map(level => {
        const expanded = level.minExpandedCount <= visibleCount;
        return (
          <div
            key={level.key}
            data-expanded={expanded ? "true" : "false"}
            className="flex min-w-0 flex-col gap-1.5 text-center"
          >
            <span
              aria-hidden="true"
              className={
                expanded
                  ? "block h-[3px] w-full rounded-full bg-[var(--dokod-brand)]"
                  : "block h-[3px] w-full rounded-full bg-[var(--border-2)] opacity-70"
              }
            />
            <span
              className={
                expanded
                  ? "truncate text-[11.5px] font-medium leading-tight text-[var(--text-primary)]"
                  : "truncate text-[11.5px] leading-tight text-[var(--text-tertiary)]"
              }
            >
              {t(`assistant.inboxDenoise.levels.${level.key}`)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function DenoiseRulesSection({
  savedContent,
  rulesLoading,
  rulesError,
  onReloadRules,
  onConfigureAssistant,
  t,
}: {
  savedContent: string | undefined;
  rulesLoading: boolean;
  rulesError: string | null;
  onReloadRules: () => void;
  onConfigureAssistant?: () => void;
  t: TranslateFn;
}) {
  const [expanded, setExpanded] = useState(false);
  const documents = useService(IAssistantDocuments);
  const docState = useSnapshot(documents.store);
  const scopeKey = memoryEditScopeKey("denoise");

  useMemoryEditRealtimeSync(documents);

  const latestContent =
    docState.fileDrafts[MEMORY_USER_DENOISE_PATH]?.base?.content ?? savedContent ?? "";
  const split = splitOwnerAndDreamSections(latestContent);
  const summaryText = [split.ownerContent, split.dreamContent]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const hasSavedRules = summaryText.length > 0;
  const activeEdit = docState.activeEdits[scopeKey];
  const showPanel =
    expanded ||
    activeEdit?.status === "running" ||
    Boolean(docState.editErrors[scopeKey]) ||
    Boolean(rulesError);

  const presets = useMemo<readonly MemoryEditPreset[]>(
    () =>
      ruleTemplateKeys.map((tplKey) => ({
        id: tplKey,
        label: t(`assistant.inboxDenoise.ruleTemplates.${tplKey}.label`),
        prompt: t(`assistant.inboxDenoise.ruleTemplates.${tplKey}.text`),
      })),
    [t],
  );

  return (
    <div className="flex flex-col gap-2 border-t border-[var(--surface-divider)] pt-2" data-testid="inbox-denoise-rules-section">
      <button
        type="button"
        aria-expanded={showPanel}
        onClick={() => {
          playUiSound("tick");
          setExpanded((open) => !open);
        }}
        className="-mx-2 flex items-center justify-between gap-2.5 rounded-[var(--radius-control)] border-0 bg-transparent px-2 py-1.5 text-left transition-colors hover:bg-[var(--background-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[12.5px] font-medium leading-tight text-[var(--text-primary)]">
              {t("assistant.inboxDenoise.rules")}
            </span>
            <span
              className={
                hasSavedRules
                  ? "inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--dokod-brand)_14%,transparent)] px-2 py-0.5 text-[10.5px] font-medium leading-none text-[var(--dokod-brand)]"
                  : "inline-flex items-center rounded-full bg-[var(--surface-well)] px-2 py-0.5 text-[10.5px] font-medium leading-none text-[var(--text-tertiary)]"
              }
            >
              {t(
                hasSavedRules
                  ? "assistant.inboxDenoise.rulesSetBadge"
                  : "assistant.inboxDenoise.rulesOptionalBadge",
              )}
            </span>
          </div>
          {hasSavedRules && !showPanel ? (
            <p className="m-0 mt-0.5 truncate text-[11px] leading-snug text-[var(--text-tertiary)]">
              {summaryText}
            </p>
          ) : null}
        </div>
        <ChevronDownIcon
          aria-hidden
          size={13}
          className={`shrink-0 text-[var(--text-tertiary)] transition-transform duration-150 ${showPanel ? "rotate-180" : ""}`}
        />
      </button>

      {showPanel ? (
        <div className="flex flex-col gap-3">
          {rulesError ? (
            <div className="flex items-center justify-between gap-2">
              <p className="m-0 type-meta text-[var(--state-danger)]" role="alert">
                {rulesError}
              </p>
              <Button type="button" size="sm" variant="outline" onClick={onReloadRules}>
                {t("common.actions.retry")}
              </Button>
            </div>
          ) : (
            <MemoryReadOnlyView
              sections={[
                {
                  id: MEMORY_USER_DENOISE_PATH,
                  content: latestContent,
                  splitDreamMarker: true,
                },
              ]}
              loading={rulesLoading && !hasSavedRules}
              emptyTitle={t("assistant.inboxDenoise.rules")}
              emptyDescription={t("assistant.inboxDenoise.rulesPlaceholder")}
              ownerSectionLabel={t("assistant.inboxDenoise.ownerRulesHeading")}
              dreamSectionLabel={t("assistant.inboxDenoise.dreamObservedHeading")}
              testId="inbox-denoise-readonly"
            />
          )}

          <MemoryEditComposer
            scopeKey={scopeKey}
            placeholder={t("assistant.documents.edit.placeholders.denoise")}
            activeEdit={activeEdit}
            error={docState.editErrors[scopeKey]}
            errorCode={docState.editErrorCodes[scopeKey]}
            notice={docState.editNotices[scopeKey]}
            canUndo={Boolean(docState.lastUndoableRevision[scopeKey])}
            undoing={docState.undoingScope === scopeKey}
            lastSubmitted={docState.lastSubmittedInstruction[scopeKey]}
            presets={presets}
            onSubmit={async (instruction) => {
              const job = await documents.submitMemoryEdit("denoise", instruction);
              return job !== null;
            }}
            onUndo={async () => {
              await documents.undoScopeEdit("denoise");
            }}
            onConfigureAssistant={onConfigureAssistant}
            testId="inbox-denoise-composer"
          />
        </div>
      ) : null}
    </div>
  );
}

function InboxDenoiseSettings({
  sectionRef,
  onConfigureAssistant,
}: {
  sectionRef?: Ref<HTMLElement>;
  onConfigureAssistant?: () => void;
}) {
  const { t } = useDokodI18n();
  const service = useService(IAssistantInboxSettings);
  const state = useSnapshot(service.store, { sync: true });
  const rulesId = useId();

  const saved = state.saved;
  // Keep controls interactive during background refreshes and optimistic saves; only block initial load.
  const disabled = !saved || state.loading;
  const strengthSegments = useMemo(
    () =>
      strengths.map(value => ({
        value,
        label: t(`assistant.inboxDenoise.${value}`),
        disabled,
      })),
    [disabled, t],
  );

  return (
    <section ref={sectionRef} tabIndex={-1} className="flex flex-col gap-2.5" aria-label={t("assistant.inbox.manageDenoise")}>
      {saved ? (
        <section className="dokod-settings-card">
          <div className="flex items-start justify-between gap-3 px-4 py-3.5">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <span
                aria-hidden="true"
                className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-fronted)] text-[var(--dokod-brand)]"
              >
                <FiltersLinedIcon size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <label
                  htmlFor={`${rulesId}-enable`}
                  className="inline-flex cursor-pointer items-center gap-1.5 type-small-strong text-[var(--text-primary)]"
                >
                  <span>{t("assistant.inbox.denoise")}</span>
                </label>
                <p className="m-0 mt-0.5 text-[12px] leading-snug text-[var(--text-tertiary)]">
                  {t(
                    saved.denoiseEnabled
                      ? "assistant.inboxDenoise.enabledDesc"
                      : "assistant.inboxDenoise.disabledDesc",
                  )}
                </p>
              </div>
            </div>
            <Switch
              id={`${rulesId}-enable`}
              checked={saved.denoiseEnabled}
              disabled={disabled}
              onCheckedChange={value => service.setEnabled(value)}
            />
          </div>

          {saved.denoiseEnabled ? (
            <div className="flex flex-col gap-3 border-t border-[var(--surface-divider)] px-4 py-3.5">
              <div className="flex flex-col gap-1.5">
                <h3 className="m-0 text-[12px] font-medium leading-tight text-[var(--text-secondary)]">
                  {t("assistant.inboxDenoise.strength")}
                </h3>
                <SegmentBar
                  ariaLabel={t("assistant.inboxDenoise.strength")}
                  className="w-full"
                  size="compact"
                  value={saved.denoiseStrength}
                  segments={strengthSegments}
                  onValueChange={value => service.setStrength(value)}
                />
                <DenoisePriorityMeter strength={saved.denoiseStrength} t={t} />
              </div>

              <DenoiseRulesSection
                savedContent={state.rules?.content}
                rulesLoading={state.rulesLoading}
                rulesError={state.rulesError}
                onReloadRules={() => void service.loadRules()}
                onConfigureAssistant={onConfigureAssistant}
                t={t}
              />
            </div>
          ) : null}
        </section>
      ) : state.loading ? (
        <p role="status" className="m-0 type-small text-[var(--text-secondary)]">
          {t("common.loading.default")}
        </p>
      ) : null}

      <SettingsErrorBanner
        error={state.error}
        showRetry={!saved}
        onRetry={() => void service.load()}
        t={t}
      />
    </section>
  );
}

function InboxSourcesSettings({
  sectionRef,
  onManageConnectors,
}: {
  sectionRef?: Ref<HTMLElement>;
  onManageConnectors(): void;
}) {
  const { t } = useDokodI18n();
  const service = useService(IAssistantInboxSettings);
  const state = useSnapshot(service.store);

  const saved = state.saved;
  const disabled = !saved || state.loading;
  const activeConnectors = saved
    ? saved.connectedConnectors.filter(kind => !saved.excludedConnectors.includes(kind)).length
    : 0;
  const totalConnectors = saved?.connectedConnectors.length ?? 0;

  return (
    <section ref={sectionRef} tabIndex={-1} className="flex flex-col gap-2" aria-label={t("assistant.inbox.manageSources")}>
      {saved ? (
        <section className="dokod-settings-card">
          <div className="flex items-start justify-between gap-3 px-4 py-3.5">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <span
                aria-hidden="true"
                className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-fronted)] text-[var(--text-secondary)]"
              >
                <ConnectorLinedIcon size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="m-0 type-small-strong text-[var(--text-primary)]">
                  {t("assistant.inboxDenoise.includeConnector")}
                </h3>
                <p className="m-0 mt-0.5 text-[12px] leading-snug text-[var(--text-tertiary)]">
                  {t("assistant.inboxDenoise.sourcesDesc")}
                </p>
              </div>
            </div>
            {totalConnectors > 0 ? (
              <span
                className={
                  activeConnectors > 0
                    ? "inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full bg-[color-mix(in_srgb,var(--status-success-strong)_12%,var(--background-fronted))] px-2 text-[11px] font-medium tabular-nums text-[var(--status-success-strong)] whitespace-nowrap"
                    : "inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-1)] bg-[var(--background-fronted)] px-2 text-[11px] font-medium tabular-nums text-[var(--text-secondary)] whitespace-nowrap"
                }
              >
                {activeConnectors > 0 ? (
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full bg-[var(--status-success-strong)]"
                  />
                ) : null}
                <span>
                  <RollingText
                    text={t("assistant.inboxDenoise.sourcesCount", {
                      active: activeConnectors,
                      total: totalConnectors,
                    })}
                  />
                </span>
              </span>
            ) : null}
          </div>

          <div className="border-t border-[var(--surface-divider)]">
            {totalConnectors > 0 ? (
              <div className="divide-y divide-[var(--surface-divider)]">
                {saved.connectedConnectors.map(kind => {
                  const label = connectorLabel(kind, t);
                  return (
                    <label
                      key={kind}
                      className="flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-[13px] text-[var(--text-primary)] transition-colors hover:bg-[var(--transparency-hover)]"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className="inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-[var(--surface-well)] text-[var(--text-secondary)]"
                        >
                          {connectorIcon(kind, 13)}
                        </span>
                        <span className="truncate font-normal">{label}</span>
                      </span>
                      <Switch
                        aria-label={`${t("assistant.inboxDenoise.includeConnector")} ${label}`}
                        checked={!saved.excludedConnectors.includes(kind)}
                        disabled={disabled}
                        onCheckedChange={value => service.setConnectorIncluded(kind, value)}
                      />
                    </label>
                  );
                })}
              </div>
            ) : (
              <div className="px-4 py-3">
                <p className="m-0 text-[12px] text-[var(--text-tertiary)]">
                  {t("assistant.inboxDenoise.noConnectors")}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--surface-divider)] px-4 py-2.5">
              <p className="m-0 min-w-0 flex-1 text-[11.5px] leading-snug text-[var(--text-tertiary)]">
                {t("assistant.inboxDenoise.connectHint")}
              </p>
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto shrink-0 gap-1 px-0"
                onClick={onManageConnectors}
              >
                {t(
                  totalConnectors > 0
                    ? "assistant.inboxDenoise.connectMore"
                    : "assistant.inboxDenoise.connectFirst",
                )}
                <ArrowUpRightIcon aria-hidden size={12} />
              </Button>
            </div>
          </div>
        </section>
      ) : state.loading ? (
        <p role="status" className="m-0 type-small text-[var(--text-secondary)]">
          {t("common.loading.default")}
        </p>
      ) : null}
      <SettingsErrorBanner
        error={state.error}
        showRetry={!saved}
        onRetry={() => void service.load()}
        t={t}
      />
    </section>
  );
}

export default function InboxSettingsContent({
  section,
  onManageConnectors,
  onConfigureAssistant,
}: {
  section: InboxSettingsSection | null;
  onManageConnectors(): void;
  onConfigureAssistant?: () => void;
}) {
  const inboxSettings = useService(IAssistantInboxSettings);
  const { saved } = useSnapshot(inboxSettings.store);
  const loaded = saved !== null;
  const open = section !== null;
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    void inboxSettings.load();
    void inboxSettings.loadRules();
  }, [open, inboxSettings]);

  useEffect(() => {
    const target = sectionRef.current;
    if (!target) return;
    const frame = window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active !== target && active !== target.closest('[role="dialog"]')) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start", inline: "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [section, loaded]);

  return (
    <div className="flex flex-col gap-4">
      <InboxDenoiseSettings
        sectionRef={section === "denoise" ? sectionRef : undefined}
        onConfigureAssistant={onConfigureAssistant}
      />
      <InboxSourcesSettings
        sectionRef={section === "sources" ? sectionRef : undefined}
        onManageConnectors={onManageConnectors}
      />
    </div>
  );
}
