import { useEffect, useMemo, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import type {
  ProactiveDeliveryChannel,
  ProactiveFrequencyPreset,
  SaveProactiveSuggestionsInput,
} from "@dokod/sdk";
import { Button } from "@dokod/ui-system/components/button";
import { Checkbox } from "@dokod/ui-system/components/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@dokod/ui-system/components/select";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { toast } from "@dokod/ui-system/components/sonner";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { Switch } from "@dokod/ui-system/components/switch";
import { OverflowTooltip, QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { SparklesLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import { PlayIcon, WebIcon } from "@dokod/ui-system/icons/system-icons";
import {
  IAssistantProactiveSuggestions,
  IAssistantTimeZone,
  type AssistantProactiveSuggestionsController,
} from "../contract";
import {
  PROACTIVE_FREQUENCY_PRESETS,
  PROACTIVE_MINUTES,
  PROACTIVE_WEEKDAYS,
  formatHourMinute,
  formatProactiveTimestamp,
  hasSelectedProactiveChannel,
  isProactiveSettingsDirty,
  proactiveErrorMessageKey,
  toProactiveSaveInput,
} from "../domain/proactiveSuggestions";
import { useDokodI18n } from "../../../i18n";
import { channelPresentation } from "../../../shared/channelPresentation";
import { timeZoneLabel } from "../../../shared/timeZoneLabel";

const HOURS = Array.from({ length: 24 }, (_, idx) => idx);

function resolveImChannelDisplay(ch: ProactiveDeliveryChannel) {
  const platformKey = ch.brand.trim() || ch.channel.trim();
  const presentation = channelPresentation(platformKey);
  const platformLabel = presentation?.label ?? platformKey;
  const rawDisplayName = ch.displayName.trim();
  const botName =
    rawDisplayName && rawDisplayName.toLowerCase() !== platformLabel.toLowerCase()
      ? rawDisplayName
      : "";
  const rawTeamName = (ch.teamName ?? "").trim();
  const teamName =
    rawTeamName &&
    rawTeamName.toLowerCase() !== botName.toLowerCase() &&
    (botName !== "" || rawTeamName.toLowerCase() !== platformLabel.toLowerCase())
      ? rawTeamName
      : "";
  return {
    icon: presentation?.icon,
    platformLabel,
    botName,
    teamName,
  };
}

const titleClass = "type-body-strong m-0 text-[var(--text-primary)]";
const channelClass = "flex min-h-[var(--control-lg)] min-w-0 items-center gap-2 rounded-[var(--radius-row)] px-2 type-small text-[var(--text-primary)] transition-colors";

export type ProactiveActionOutcome = boolean | { readonly ok: boolean; readonly errorCode?: string };

function unpackActionOutcome(outcome: ProactiveActionOutcome): { readonly ok: boolean; readonly errorCode?: string } {
  return typeof outcome === "boolean" ? { ok: outcome } : outcome;
}

export interface ProactiveSuggestionsSettingsViewProps {
  readonly loaded: boolean;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly runningNow: boolean;
  readonly error: string;
  readonly settings: import("@dokod/sdk").ProactiveSuggestionsSettings;
  onRefresh(): void;
  readonly onToggle: AssistantProactiveSuggestionsController["setEnabled"];
  onSave(input: SaveProactiveSuggestionsInput): Promise<ProactiveActionOutcome>;
  onRunNow(): Promise<ProactiveActionOutcome>;
}

export function ProactiveSuggestionsSettingsView({
  loaded,
  loading,
  saving,
  runningNow,
  error,
  settings,
  onRefresh,
  onToggle,
  onSave,
  onRunNow,
}: ProactiveSuggestionsSettingsViewProps) {
  const { locale, t } = useDokodI18n();
  const [edits, setEdits] = useState<SaveProactiveSuggestionsInput | null>(null);
  const draft = edits ?? toProactiveSaveInput(settings);
  const dirty = edits !== null && isProactiveSettingsDirty(edits, settings);
  const { scheduleStalled } = settings;
  const channelValid = hasSelectedProactiveChannel(draft);
  const canSave = loaded && (dirty || scheduleStalled) && !saving && channelValid;

  const nextRunLabel = useMemo(
    () => scheduleStalled ? "" : formatProactiveTimestamp(settings.nextRunAt, locale, settings.timezone),
    [scheduleStalled, settings.nextRunAt, locale, settings.timezone],
  );
  const lastSuggestionLabel = useMemo(
    () => formatProactiveTimestamp(settings.lastSuggestionAt, locale, settings.timezone),
    [settings.lastSuggestionAt, locale, settings.timezone],
  );

  const toggleImChannel = (connectionId: string, checked: boolean) => {
    const imConnectionIds = checked
      ? Array.from(new Set([...draft.imConnectionIds, connectionId]))
      : draft.imConnectionIds.filter((id) => id !== connectionId);
    setEdits({ ...draft, imConnectionIds });
  };

  const handleToggle = async (enabled: boolean) => {
    const result = await onToggle(enabled);
    if (!result) return;
    if (!result.enabled) setEdits(null);
    if (!result.ok) {
      toast.error(t(proactiveErrorMessageKey(result.errorCode, "assistant.proactive.saveFailed")));
    }
  };

  const handleSave = async () => {
    if (!canSave) return;
    const outcome = unpackActionOutcome(await onSave(draft));
    if (outcome.ok) {
      setEdits(null);
      toast.success(t("assistant.proactive.savedToast"));
    } else {
      toast.error(t(proactiveErrorMessageKey(outcome.errorCode, "assistant.proactive.saveFailed")));
    }
  };

  const handleRunNow = async () => {
    if (runningNow) return;
    const outcome = unpackActionOutcome(await onRunNow());
    if (outcome.ok) {
      toast.success(t("assistant.proactive.runNowQueued"));
    } else {
      toast.error(t(proactiveErrorMessageKey(outcome.errorCode, "assistant.proactive.runNowFailed")));
    }
  };

  if (loading && !loaded) {
    return (
      <div data-testid="proactive-settings-loading">
        <div className="dokod-settings-row pt-0">
          <div className="flex min-h-[var(--control-md)] items-center">
            <Skeleton className="h-4 w-24" />
          </div>
          <Skeleton className="h-5 w-9 rounded-full" />
        </div>
      </div>
    );
  }

  if (!loaded && error) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="m-0 type-small text-[var(--state-danger)]">
          {t("assistant.proactive.loadFailed")}
        </p>
        <Button variant="outline" size="sm" onClick={onRefresh}>
          {t("assistant.proactive.retry")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col" data-testid="proactive-settings-section">
      <section className="dokod-settings-row pt-0">
        <h3 className={titleClass}>{t("assistant.proactive.masterTitle")}</h3>
        <div className="flex min-h-[var(--control-md)] items-center gap-3">
          {settings.enabled && settings.lastFailure ? (
            <StatusBadge tone="warn" size="sm" label={t("assistant.proactive.lastRunFailed")} data-testid="proactive-last-run-failed" />
          ) : null}
          <Switch
            aria-label={t("assistant.proactive.masterTitle")}
            checked={settings.enabled}
            disabled={!loaded || saving}
            onCheckedChange={(checked) => void handleToggle(checked)}
            data-testid="proactive-enabled-switch"
          />
        </div>
      </section>

      {settings.enabled ? (
        <>
          <section className="dokod-settings-row">
            <div>
              <h3 className={titleClass}>{t("assistant.proactive.scheduleTitle")}</h3>
              {nextRunLabel || lastSuggestionLabel ? (
                <div className="type-meta mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[var(--text-tertiary)] tabular-nums">
                  {nextRunLabel ? (
                    <span>{t("assistant.proactive.nextRunLabel")} {nextRunLabel}</span>
                  ) : null}
                  {lastSuggestionLabel ? (
                    <span>{t("assistant.proactive.lastSuggestionLabel")} {lastSuggestionLabel}</span>
                  ) : null}
                </div>
              ) : null}
              {scheduleStalled ? (
                <div
                  role="alert"
                  data-testid="proactive-schedule-stalled"
                  className="type-meta mt-1.5 flex flex-wrap items-center gap-2 text-[var(--state-danger)]"
                >
                  <span>{t("assistant.proactive.scheduleStalled")}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving || !channelValid}
                    onClick={() => void handleSave()}
                    data-testid="proactive-save-again-btn"
                  >
                    {t("assistant.proactive.retry")}
                  </Button>
                </div>
              ) : null}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Select
                value={draft.frequencyPreset}
                disabled={saving}
                onValueChange={(value) =>
                  setEdits({ ...draft, frequencyPreset: value as ProactiveFrequencyPreset })
                }
              >
                <SelectTrigger
                  className="w-auto min-w-36 max-w-full"
                  aria-label={t("assistant.proactive.frequencyLabel")}
                  data-testid="proactive-frequency-select"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PROACTIVE_FREQUENCY_PRESETS.map((preset) => (
                    <SelectItem key={preset} value={preset}>
                      {t(`assistant.proactive.frequencies.${preset}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {draft.frequencyPreset === "weekly" ? (
                <Select
                  value={String(draft.weekday)}
                  disabled={saving}
                  onValueChange={(value) => {
                    const weekday = Number(value);
                    if (weekday >= 1 && weekday <= 7) {
                      setEdits({ ...draft, weekday });
                    }
                  }}
                >
                  <SelectTrigger
                    className="w-auto min-w-24"
                    aria-label={t("assistant.proactive.weekdayLabel")}
                    data-testid="proactive-weekday-select"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PROACTIVE_WEEKDAYS.map((day) => (
                      <SelectItem key={day} value={String(day)}>
                        {t(`assistant.proactive.weekdays.${day}` as const)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
              <Select
                value={formatHourMinute(draft.hour, draft.minute)}
                disabled={saving}
                onValueChange={(value) => {
                  const [hStr, mStr] = value.split(":");
                  const hour = Number(hStr);
                  const minute = Number(mStr);
                  if (!Number.isNaN(hour) && !Number.isNaN(minute)) {
                    setEdits({ ...draft, hour, minute });
                  }
                }}
              >
                <SelectTrigger
                  className="w-auto min-w-24 tabular-nums"
                  aria-label={t("assistant.proactive.timeLabel")}
                  data-testid="proactive-time-select"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {HOURS.flatMap((h) =>
                    PROACTIVE_MINUTES.map((m) => {
                      const label = formatHourMinute(h, m);
                      return (
                        <SelectItem key={label} value={label} className="tabular-nums">
                          {label}
                        </SelectItem>
                      );
                    }),
                  )}
                </SelectContent>
              </Select>
              <QuickTooltip label={`${t("assistant.proactive.timezoneLabel")}: ${settings.timezone}`}>
                <span className="type-meta inline-flex min-w-0 items-center gap-1.5 text-[var(--text-secondary)]">
                  <WebIcon aria-hidden size={14} className="shrink-0" />
                  <span className="truncate">{timeZoneLabel(settings.timezone, locale)}</span>
                </span>
              </QuickTooltip>
            </div>
          </section>

          <section className="flex min-w-0 flex-col gap-2 py-4">
            <h3 className={titleClass}>{t("assistant.proactive.channelsTitle")}</h3>
            <div className="flex min-w-0 flex-col gap-2">
              <div className="-mx-2 flex flex-col">
                <label className={`${channelClass} cursor-pointer hover:bg-[var(--background-hover)]`}>
                  <Checkbox
                    checked={draft.deliverWeb}
                    disabled={saving}
                    onCheckedChange={(checked) =>
                      setEdits({ ...draft, deliverWeb: checked === true })
                    }
                    data-testid="proactive-channel-web"
                  />
                  <SparklesLinedIcon
                    aria-hidden
                    size={16}
                    className="shrink-0 text-[var(--text-secondary)]"
                  />
                  <span className="min-w-0 truncate">
                    {t("assistant.proactive.channelWebLabel")}
                  </span>
                </label>

                {settings.availableImChannels.map((ch) => {
                  const disabled = saving || !ch.available;
                  const {
                    icon: BrandIcon,
                    platformLabel,
                    botName,
                    teamName,
                  } = resolveImChannelDisplay(ch);
                  return (
                    <label
                      key={ch.connectionId}
                      className={`${channelClass} ${
                        disabled
                          ? "cursor-not-allowed opacity-65"
                          : "cursor-pointer hover:bg-[var(--background-hover)]"
                      }`}
                    >
                      <Checkbox
                        checked={draft.imConnectionIds.includes(ch.connectionId)}
                        disabled={disabled}
                        onCheckedChange={(next) =>
                          toggleImChannel(ch.connectionId, next === true)
                        }
                        data-testid={`proactive-channel-im-${ch.connectionId}`}
                      />
                      {BrandIcon ? (
                        <BrandIcon aria-hidden size={16} className="shrink-0" />
                      ) : (
                        <SparklesLinedIcon
                          aria-hidden
                          size={16}
                          className="shrink-0 text-[var(--text-secondary)]"
                        />
                      )}
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="shrink-0 font-medium text-[var(--text-primary)]">
                          {platformLabel}
                        </span>
                        {botName ? (
                          <OverflowTooltip label={botName}>
                            <span className="min-w-0 truncate text-[var(--text-secondary)]">
                              {botName}
                            </span>
                          </OverflowTooltip>
                        ) : null}
                        {teamName ? (
                          <>
                            {botName ? (
                              <span
                                aria-hidden="true"
                                data-slot="channel-meta-divider"
                                className="h-3 w-px shrink-0 bg-[var(--border-2)]"
                              />
                            ) : null}
                            <OverflowTooltip label={teamName}>
                              <span className="min-w-0 truncate text-[var(--text-secondary)]">
                                {teamName}
                              </span>
                            </OverflowTooltip>
                          </>
                        ) : null}
                      </span>
                      <span className="type-meta shrink-0 text-[var(--text-tertiary)]">
                        {ch.available
                          ? t("assistant.proactive.channelDmBadge")
                          : t("assistant.proactive.channelUnavailableBadge")}
                      </span>
                    </label>
                  );
                })}
              </div>
              {settings.availableImChannels.length === 0 ? (
                <p className="m-0 type-meta text-[var(--text-tertiary)]">
                  {t("assistant.proactive.noImChannels")}
                </p>
              ) : null}
              {!channelValid ? (
                <p role="alert" className="m-0 type-meta text-[var(--state-danger)]">
                  {t("assistant.proactive.channelRequiredError")}
                </p>
              ) : null}
            </div>
          </section>

          <div className="flex min-w-0 flex-wrap items-center gap-2 pt-2">
            <Button
              type="button"
              variant="brand-soft"
              disabled={runningNow || saving || dirty}
              onClick={() => void handleRunNow()}
              data-testid="proactive-run-now-btn"
            >
              <PlayIcon aria-hidden />
              {runningNow
                ? t("assistant.proactive.runningNow")
                : t("assistant.proactive.runNow")}
            </Button>
            {dirty ? (
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setEdits(null)}
              >
                {t("assistant.proactive.reset")}
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={!canSave}
              onClick={() => void handleSave()}
              data-testid="proactive-save-btn"
            >
              {saving
                ? t("assistant.proactive.saving")
                : t("assistant.proactive.save")}
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

export function ProactiveSuggestionsSettingsSection() {
  const service = useService(IAssistantProactiveSuggestions);
  const timeZone = useService(IAssistantTimeZone);
  const state = useSnapshot(service.store, { sync: true });
  const { settings: timeZoneSettings } = useSnapshot(timeZone.store);
  const effectiveTimeZone = timeZoneSettings?.effectiveTimeZone ?? "";

  useEffect(() => {
    let cancelled = false;
    void timeZone.ready().catch(() => undefined).then(() => {
      if (cancelled || service.store.saving) return;
      void service.refresh();
    });
    return () => {
      cancelled = true;
    };
  }, [service, timeZone, effectiveTimeZone]);

  return (
    <ProactiveSuggestionsSettingsView
      loaded={state.loaded}
      loading={state.loading}
      saving={state.saving}
      runningNow={state.runningNow}
      error={state.error}
      settings={state.pendingToggle ?? state.settings}
      onToggle={(enabled) => service.setEnabled(enabled)}
      onRefresh={() => void service.refresh()}
      onSave={async (input) => {
        const ok = await service.save(input);
        return { ok, errorCode: ok ? "" : service.store.errorCode };
      }}
      onRunNow={async () => {
        const ok = await service.runNow();
        return { ok, errorCode: ok ? "" : service.store.errorCode };
      }}
    />
  );
}
