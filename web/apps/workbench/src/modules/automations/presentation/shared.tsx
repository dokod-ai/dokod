import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import {
  QuickTooltip,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@dokod/ui-system/components/tooltip";
import type { ReactNode } from "react";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { timeZoneLabel } from "../../../shared/timeZoneLabel";
import { IAutomations } from "../contract";

export function useAutomations() {
  const service = useService(IAutomations);
  return { service, state: useSnapshot(service.store) };
}
export function Hint({
  reason,
  children,
}: {
  reason: string;
  children: ReactNode;
}) {
  return reason ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="automation-hint">
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent>{reason}</TooltipContent>
    </Tooltip>
  ) : (
    children
  );
}
export function Problem({
  message,
  retry,
}: {
  message: string;
  retry?: () => void;
}) {
  return message ? <WorkbenchError className="py-2" message={message} onRetry={retry} /> : null;
}
export function Timestamp({
  value,
  timezone,
  full = false,
}: {
  value: string;
  timezone: string;
  full?: boolean;
}) {
  const { locale } = useDokodI18n();
  return value ? (
    <QuickTooltip label={timeZoneLabel(timezone, locale)}>
      <time dateTime={value} className="tabular-nums">
        {new Intl.DateTimeFormat(locale, {
          timeZone: timezone,
          ...(full
            ? { dateStyle: "medium" as const, timeStyle: "short" as const }
            : {
                month: "2-digit" as const,
                day: "2-digit" as const,
                hour: "2-digit" as const,
                minute: "2-digit" as const,
              }),
        }).format(new Date(value))}
      </time>
    </QuickTooltip>
  ) : (
    <span>—</span>
  );
}
