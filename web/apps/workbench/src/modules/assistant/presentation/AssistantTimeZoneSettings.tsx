import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@dokod/ui-system/components/select";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { IAssistantTimeZone } from "../contract";
import { timeZoneLabel } from "../../../shared/timeZoneLabel";
import { InlineLoadingSkeleton } from "../../../shared/LoadingSkeleton";

const followBrowser = "follow-browser";
const SELECT_CLOSE_UNMOUNT_DELAY_MS = 150;

let cachedBaseZones: readonly string[] | null = null;
let cachedBaseZoneSet: ReadonlySet<string> | null = null;

function getBaseTimeZones(): { zones: readonly string[]; zoneSet: ReadonlySet<string> } {
  if (!cachedBaseZones || !cachedBaseZoneSet) {
    const unique = new Set<string>(["UTC", ...Intl.supportedValuesOf("timeZone")]);
    cachedBaseZones = [...unique].sort();
    cachedBaseZoneSet = unique;
  }
  return { zones: cachedBaseZones, zoneSet: cachedBaseZoneSet };
}

function getSortedTimeZones(overrideTimeZone?: string, browserTimeZone?: string): readonly string[] {
  const { zones, zoneSet } = getBaseTimeZones();
  let extras: string[] | null = null;
  if (overrideTimeZone && !zoneSet.has(overrideTimeZone)) {
    extras = [overrideTimeZone];
  }
  if (browserTimeZone && !zoneSet.has(browserTimeZone) && browserTimeZone !== overrideTimeZone) {
    (extras ??= []).push(browserTimeZone);
  }
  if (!extras) return zones;
  return [...zones, ...extras].sort();
}

export function AssistantTimeZoneSettings({ variant = "row" }: { variant?: "row" | "field" } = {}) {
  const { t, locale } = useDokodI18n();
  const service = useService(IAssistantTimeZone);
  const { settings, error } = useSnapshot(service.store);
  const label = useId();
  const [selectOpen, setSelectOpen] = useState(false);
  const [renderAllZones, setRenderAllZones] = useState(false);
  const collapseTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    void service.sync(true);
  }, [service]);

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    setSelectOpen(nextOpen);
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (nextOpen) {
      setRenderAllZones(true);
      return;
    }
    const delayMs = prefersReducedMotion() ? 0 : SELECT_CLOSE_UNMOUNT_DELAY_MS;
    if (delayMs === 0) {
      setRenderAllZones(false);
    } else {
      collapseTimerRef.current = window.setTimeout(() => {
        collapseTimerRef.current = null;
        setRenderAllZones(false);
      }, delayMs);
    }
  }, []);

  const selectedValue = settings ? settings.overrideTimeZone || followBrowser : "";
  const followBrowserLabel = settings?.browserTimeZone
    ? t("assistant.documents.timeZone.followBrowserWithZone", { zone: timeZoneLabel(settings.browserTimeZone, locale) })
    : t("assistant.documents.timeZone.followBrowser");

  const sortedZones = useMemo(
    () => (renderAllZones ? getSortedTimeZones(settings?.overrideTimeZone, settings?.browserTimeZone) : null),
    [renderAllZones, settings?.overrideTimeZone, settings?.browserTimeZone],
  );

  const control = error?.retryable && !settings ? (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => void service.sync(true)}
    >
      {t("assistant.documents.timeZone.retry")}
    </Button>
  ) : !settings && !error ? (
    <div className={variant === "field" ? "grid h-8" : "dokod-settings-field grid h-8"}>
      <InlineLoadingSkeleton
        label={t("assistant.documents.timeZone.loading")}
        className="h-8 w-full rounded-[var(--radius-control)]"
      />
    </div>
  ) : (
    <Select
      open={selectOpen}
      onOpenChange={handleOpenChange}
      value={selectedValue}
      disabled={!settings || error?.retryable === false}
      onValueChange={value => void service.saveOverride(value === followBrowser ? "" : value)}
    >
      <SelectTrigger aria-labelledby={label} size="md" className={variant === "field" ? "w-full" : "dokod-settings-field"}>
        <SelectValue placeholder={t("assistant.documents.timeZone.unavailable")}>
          {selectedValue === followBrowser ? followBrowserLabel : selectedValue ? timeZoneLabel(selectedValue, locale) : undefined}
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="end">
        {sortedZones ? (
          <>
            <SelectItem value={followBrowser}>{followBrowserLabel}</SelectItem>
            {sortedZones.map(zone => <SelectItem key={zone} value={zone}>{zone}</SelectItem>)}
          </>
        ) : selectedValue ? (
          <SelectItem value={selectedValue}>
            {selectedValue === followBrowser ? followBrowserLabel : selectedValue}
          </SelectItem>
        ) : null}
      </SelectContent>
    </Select>
  );

  if (variant === "field") {
    return (
      <div className="grid gap-1.5">
        <p id={label} className="m-0 type-meta font-medium text-[var(--surface-ink-2)]">
          {t("assistant.documents.timeZone.label")}
        </p>
        {control}
        {error ? (
          <WorkbenchError layout="compact" message={error.message} />
        ) : null}
      </div>
    );
  }

  return <div className="dokod-settings-row">
    <div className="min-w-0">
      <p id={label} className="type-small-strong">{t("assistant.documents.timeZone.label")}</p>
      <p className="type-meta text-[var(--text-tertiary)]">{t("assistant.documents.timeZone.description")}</p>
      {error ? <WorkbenchError layout="compact" className="mt-1.5" message={error.message} /> : null}
    </div>
    {control}
  </div>;
}
