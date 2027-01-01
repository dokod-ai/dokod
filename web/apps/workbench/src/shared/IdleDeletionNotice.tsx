import { useState } from "react";
import type { Computer } from "@dokod/sdk";
import { Button } from "@dokod/ui-system/components/button";
import { formatLocaleDateTime, useDokodI18n } from "../i18n";
import { NoticeBanner } from "./NoticeBanner";

function deadline(computer: Computer) {
  return formatLocaleDateTime(computer.scheduledDeletion!.deleteAt, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
}

/** The directory orders idle computers by deadline. Only the computer page can offer a wake. */
export function IdleDeletionNotice({ computers, onOpen, displayName, now }: {
  computers: readonly Computer[];
  onOpen(computer: Computer): void;
  displayName?(computer: Computer): string;
  now: number;
}) {
  const { t } = useDokodI18n();
  const [expanded, setExpanded] = useState(false);
  const first = computers[0]!;
  const urgent = Date.parse(first.scheduledDeletion!.deleteAt) - now < 3_600_000;
  const many = computers.length > 1;
  const title = (computer: Computer) => t("workspaces.retention.idleTitle", {
    name: displayName?.(computer) ?? computer.name, date: deadline(computer),
  });
  const action = (computer: Computer) => (
    <Button type="button" variant="outline" size="xs" onClick={() => onOpen(computer)}>
      {t(displayName ? "workspaces.execution.wake" : "common.chat.recovery.viewComputer")}
    </Button>
  );
  return (
    <NoticeBanner tone="warning" urgent={urgent} data-kind="idle"
      data-testid={displayName ? `computer-idle-notice-${first.computerId}` : "assistant-retention-banner"}>
      <div role="status" className="chat-recovery__text">
        {urgent && <strong>{t("common.chat.recovery.lastHour")} </strong>}
        {many ? t("common.chat.recovery.idleGroup", { count: computers.length, date: deadline(first) })
          : displayName ? title(first) : t("assistant.retention.idle", { names: first.name, date: deadline(first) })}
        {(many || displayName) && <div>{t(displayName ? "workspaces.retention.idleBody" : "workspaces.retention.filesNotKept")}</div>}
        {many && expanded && (
          <ul className="notice-banner__computers">
            {computers.map(computer => (
              <li key={computer.computerId}>
                <span>{title(computer)}</span>
                <div className="chat-recovery__actions">{action(computer)}</div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="chat-recovery__actions dokod-computer-notice__actions">
        {many ? (
          <Button type="button" variant="outline" size="xs" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {t(expanded ? "common.actions.collapse" : "common.chat.recovery.reviewComputers")}
          </Button>
        ) : action(first)}
      </div>
    </NoticeBanner>
  );
}
