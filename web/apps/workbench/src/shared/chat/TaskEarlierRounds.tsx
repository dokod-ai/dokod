import type { ReactNode } from "react";
import { ChevronDownIcon } from "@dokod/ui-system/icons";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../i18n";
import type { TaskPromptRound } from "./taskPromptHistory";

const earlierRoundTooltipClassName =
  "[--tooltip-inset:var(--space-2)] px-3 text-left text-[length:var(--text-meta)] leading-normal whitespace-pre-wrap";

export function EarlierRoundsToggle({ count, identityKey, expanded, onToggle }: {
  count: number; identityKey?: unknown; expanded: boolean; onToggle(): void;
}) {
  const { t } = useDokodI18n();
  if (!count) return null;
  return (
    <button type="button" className={`dokod-home-task-peek__runs-toggle${expanded ? " is-expanded" : ""}`}
      aria-expanded={expanded} aria-label={expanded ? t("assistant.tasksRail.peek.collapseEarlierRunsAria")
        : t("assistant.tasksRail.peek.expandEarlierRunsAria", { count })}
      onClick={event => { event.stopPropagation(); playUiSound("tick", { event }); onToggle(); }}>
      <span className="dokod-home-task-peek__runs-count">+<RollingNumber value={count} identityKey={identityKey} /></span>
      <ChevronDownIcon aria-hidden size={11} className="dokod-home-task-peek__runs-chevron" />
    </button>
  );
}

export function EarlierTaskRounds({ rounds, userAvatar, assistantAvatar }: {
  rounds: readonly TaskPromptRound[];
  userAvatar?: ReactNode | ((round: TaskPromptRound) => ReactNode);
  assistantAvatar?: ReactNode;
}) {
  return (
    <div className="dokod-home-task-peek__earlier-runs">
      <div className="dokod-home-task-peek__earlier-list">
        {rounds.map(round => (
          <div key={round.inputId} className="dokod-home-task-peek__earlier-item">
            <div className="dokod-home-task-peek__earlier-row is-user">
              {typeof userAvatar === "function" ? userAvatar(round) : userAvatar}
              <OverflowTooltip label={round.text} contentClassName={earlierRoundTooltipClassName}>
                <p className="dokod-home-task-peek__earlier-text dokod-clamp-text is-user"><SoftWrapText text={round.text} /></p>
              </OverflowTooltip>
            </div>
            {round.reply && <div className="dokod-home-task-peek__earlier-row is-assistant">{assistantAvatar}
              <OverflowTooltip label={round.reply} contentClassName={earlierRoundTooltipClassName}>
                <p className="dokod-home-task-peek__earlier-text dokod-clamp-text is-assistant"><SoftWrapText text={round.reply} /></p>
              </OverflowTooltip>
            </div>}
          </div>
        ))}
      </div>
    </div>
  );
}
