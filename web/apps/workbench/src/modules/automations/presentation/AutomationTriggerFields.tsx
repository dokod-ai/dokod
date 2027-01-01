import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import {
  AddIcon,
  CloseIcon,
  GitHubBrandIcon,
  RecentLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { deriveGitHubConnectionsSummary } from "../domain/github";
import { cloneScheduleFields, validateSchedule } from "../domain/schedule";
import {
  GitHubRepositoryConnectionsDialog,
  GitHubRepositoryInlineBanner,
  GitHubRepositoryStatusPill,
} from "./GitHubRepositoryConnections";
import { GitHubTriggerFields } from "./GitHubTriggerFields";
import { ScheduleFrequencyField } from "./ScheduleFrequencyField";
import { useAutomations } from "./shared";

const week = [1, 2, 3, 4, 5, 6, 0];

function ExecutionDays({
  excluded,
  onChange,
}: {
  excluded: readonly number[];
  onChange: (days: number[]) => void;
}) {
  const { t, locale } = useDokodI18n();
  const weekdays =
    excluded.length === 2 && excluded.includes(6) && excluded.includes(0);
  const [custom, setCustom] = useState(false);
  const mode =
    custom || (excluded.length && !weekdays)
      ? "custom"
      : weekdays
        ? "weekdays"
        : "daily";
  const format = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: "UTC",
  });
  return (
    <div className="grid min-w-0 gap-2">
      <div
        className="automation-day-options"
        role="group"
        aria-label={t("automations.schedule.weekdayMenuLabel")}
      >
        {(["daily", "weekdays", "custom"] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => {
              setCustom(value === "custom");
              if (value !== "custom") onChange(value === "daily" ? [] : [0, 6]);
            }}
          >
            {value === "daily"
              ? t("automations.schedule.frequencies.daily")
              : value === "weekdays"
                ? t("automations.trigger.weekdays")
                : t("automations.trigger.custom")}
          </button>
        ))}
      </div>
      {mode === "custom" && (
        <div className="automation-day-options automation-week">
          {week.map((day) => {
            const selected = !excluded.includes(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={selected}
                disabled={selected && excluded.length === 6}
                onClick={() =>
                  onChange(
                    selected
                      ? [...excluded, day]
                      : excluded.filter((d) => d !== day),
                  )
                }
              >
                {format.format(Date.UTC(2026, 8, 20 + day))}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AutomationTriggerFields() {
  const { t } = useDokodI18n();
  const { state, service } = useAutomations();
  const id = useId();
  const [now, setNow] = useState(() => Date.now());
  const [repoManagerOpen, setRepoManagerOpen] = useState(false);
  const githubUserCheckedRef = useRef(false);
  const draft = state.draft;
  const draftKey = draft?.key;
  const hasOnce = draft?.triggers.some(
    (entry) => entry.type === "schedule" && entry.schedule.spec.kind === "once",
  );
  const hasGitHub = Boolean(
    draft?.triggers.some((entry) => entry.type === "github"),
  );

  useEffect(() => {
    setRepoManagerOpen(false);
  }, [draftKey]);

  useEffect(() => {
    if (!hasOnce) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [hasOnce]);

  useEffect(() => {
    if (!hasGitHub || !state.github.available) return;
    if (
      githubUserCheckedRef.current ||
      state.github.userAccess.connection ||
      state.github.userAccess.checking ||
      state.github.userAccess.error
    ) {
      return;
    }
    githubUserCheckedRef.current = true;
    void service.refreshGitHubUser();
  }, [
    hasGitHub,
    service,
    state.github.available,
    state.github.userAccess.checking,
    state.github.userAccess.connection,
    state.github.userAccess.error,
  ]);

  if (!draft) return null;

  const disabled = state.saving;
  const canRemove = !disabled && draft.triggers.length > 1;
  const single = draft.triggers.length === 1 ? draft.triggers[0] : undefined;
  const githubTriggers = draft.triggers
    .filter((entry) => entry.type === "github")
    .map((entry) => entry.trigger);
  const githubSummary = deriveGitHubConnectionsSummary(
    state.github,
    githubTriggers,
  );

  const triggerValidationError = (() => {
    const github = state.github;
    for (const entry of draft.triggers) {
      if (entry.type === "schedule") {
        const isSavedPastOnce =
          Boolean(draft.id && entry.id && entry.schedule.spec.kind === "once") &&
          Number.isFinite(Date.parse(entry.schedule.spec.at ?? "")) &&
          Date.parse(entry.schedule.spec.at ?? "") <= now &&
          draft.triggers.some(
            (other) =>
              other.key !== entry.key &&
              (other.type === "github" ||
                other.schedule.spec.kind !== "once" ||
                Date.parse(other.schedule.spec.at ?? "") > now),
          );
        if (isSavedPastOnce) continue;
        const scheduleError = validateSchedule(
          {
            spec: cloneScheduleFields(entry.schedule.spec),
            timezone: entry.schedule.timezone,
          },
          now,
        );
        if (scheduleError) return scheduleError;
        continue;
      }
      if (!github.available) {
        return t("automations.service.validation.githubUnavailable");
      }
      if (
        !github.repositories.some(
          (repo) =>
            repo.id === entry.trigger.repositoryConnectionId &&
            repo.status === "active",
        )
      ) {
        return t("automations.service.validation.githubInvalidRepo");
      }
      if (!github.catalog.some((kind) => kind.event === entry.trigger.event)) {
        return t("automations.service.validation.githubInvalidEvent");
      }
    }
    return "";
  })();

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="automation-editor-step"
      style={
        { "--automation-step-accent": "var(--dokod-brand)" } as CSSProperties
      }
    >
      <div className="automation-editor-step-head">
        <div className="automation-editor-step-title">
          <span className="automation-editor-step-badge" aria-hidden>
            1
          </span>
          <h3 id={`${id}-heading`} className="type-small-strong">
            {t("automations.trigger.stepTitle")}
          </h3>
        </div>
        <div className="automation-editor-step-actions">
          {hasGitHub ? (
            <GitHubRepositoryStatusPill
              summary={githubSummary}
              disabled={disabled}
              onOpenManager={() => setRepoManagerOpen(true)}
            />
          ) : null}
          {single ? (
            <SegmentBar<"schedule" | "github">
              role="radiogroup"
              width="auto"
              size="compact"
              ariaLabel={t("automations.trigger.stepTitle")}
              value={single.type}
              segments={[
                {
                  value: "schedule",
                  label: t("automations.page.triggerSchedule"),
                },
                {
                  value: "github",
                  label: t("automations.page.triggerGitHub"),
                },
              ]}
              onValueChange={(type) => service.switchTrigger(single.key, type)}
            />
          ) : (
            <span className="type-meta text-[var(--text-secondary)]">
              {t("automations.trigger.multiHint")}
            </span>
          )}
        </div>
      </div>
      <div className="grid min-w-0 gap-3">
        {hasGitHub ? (
          <GitHubRepositoryInlineBanner
            summary={githubSummary}
            managerOpen={repoManagerOpen}
            disabled={disabled}
            onOpenManager={() => setRepoManagerOpen(true)}
          />
        ) : null}
        {draft.triggers.map((entry) => {
          const remove = canRemove ? (
            <QuickTooltip label={t("automations.trigger.removeTrigger")}>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t("automations.trigger.removeTrigger")}
                onClick={() => service.removeTrigger(entry.key)}
              >
                <CloseIcon aria-hidden />
              </Button>
            </QuickTooltip>
          ) : null;
          if (entry.type === "github") {
            return (
              <GitHubTriggerFields
                key={entry.key}
                triggerKey={entry.key}
                trigger={entry.trigger}
                remove={remove}
                onOpenRepositoryManager={() => setRepoManagerOpen(true)}
              />
            );
          }
          const { spec, timezone } = entry.schedule;
          const excluded = spec.excludedWeekdays ?? [];
          return (
            <div
              key={entry.key}
              className="automation-trigger"
              data-grouped={!single || undefined}
            >
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <ScheduleFrequencyField
                    spec={spec}
                    timezone={timezone}
                    now={now}
                    disabled={disabled}
                    onTimezoneChange={(nextTimezone) =>
                      service.changeSchedule(entry.key, {
                        spec: cloneScheduleFields(spec),
                        timezone: nextTimezone,
                      })
                    }
                    onChange={(nextSpec) =>
                      service.changeSchedule(entry.key, {
                        spec: nextSpec,
                        timezone,
                      })
                    }
                  />
                </div>
                {remove}
              </div>
              {spec.kind === "daily" ? (
                <ExecutionDays
                  excluded={excluded}
                  onChange={(excludedWeekdays) =>
                    service.changeSchedule(entry.key, {
                      timezone,
                      spec: { ...cloneScheduleFields(spec), excludedWeekdays },
                    })
                  }
                />
              ) : null}
            </div>
          );
        })}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled || draft.triggers.length >= 32}
              className="-ml-2 w-fit gap-1.5 text-[var(--text-secondary)]"
            >
              <AddIcon aria-hidden />
              {t("automations.trigger.addTrigger")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" mobilePresentation="anchored">
            <DropdownMenuItem onSelect={() => service.addTrigger("schedule")}>
              <RecentLinedIcon aria-hidden />
              {t("automations.page.triggerSchedule")}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!state.github.available}
              onSelect={() => service.addTrigger("github")}
            >
              <GitHubBrandIcon aria-hidden />
              {t("automations.page.triggerGitHub")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {triggerValidationError ? (
          <p role="alert" className="automation-field-error">
            {triggerValidationError}
          </p>
        ) : null}
      </div>
      {hasGitHub ? (
        <GitHubRepositoryConnectionsDialog
          key={draft.key}
          open={repoManagerOpen}
          onOpenChange={setRepoManagerOpen}
        />
      ) : null}
    </section>
  );
}
