import { memo, type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { usePaneVisibility, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAssistantMatters } from "../contract";
import { computeActiveMattersCount } from "../domain/matterPeek";
import type { NeedsYouFoldResult, NeedsYouItem } from "../domain/needsYouItems";
import { formatTabBadgeCount, useAssistantPanelVisible } from "./AssistantHomeLayout";
import { AssistantTasksCountBadge } from "./AssistantRailHandle";
import { useNeedsYouItems } from "./useNeedsYouItems";

export interface AssistantNeedsYouSectionProps {
  readonly count: number;
  readonly folded: NeedsYouFoldResult;
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
  readonly renderItem: (item: NeedsYouItem) => ReactNode;
}

/**
 * Pending count next to the Matters/Tasks tab label, or the active-Matter / unread-done
 * badge when nothing is pending. Shared by the tab and the narrow-window trigger.
 */
export const AssistantNeedsYouTabBadge = memo(function AssistantNeedsYouTabBadge({
  fallback,
  variant,
  mattersEnabled = false,
  unreadDoneCount = 0,
}: {
  readonly fallback: ReactNode;
  readonly variant: "pill" | "overlay";
  readonly mattersEnabled?: boolean;
  readonly unreadDoneCount?: number;
}) {
  const homeVisible = usePaneVisibility();
  const panelVisible = useAssistantPanelVisible();
  const visible = homeVisible && panelVisible;
  const items = useNeedsYouItems({ visible });
  const matters = useService(IAssistantMatters);
  const mattersState = useVisibleSnapshot(matters.store, visible && mattersEnabled);
  const waiting = items.length > 0;
  if (!waiting && (!mattersEnabled || !mattersState.loaded)) return fallback;
  const count = waiting ? items.length : computeActiveMattersCount(mattersState) || unreadDoneCount;
  if (variant === "overlay") {
    return <AssistantTasksCountBadge count={count} needsYou={waiting} unreadDoneCount={unreadDoneCount} />;
  }
  if (count <= 0) return null;
  return (
    <span className={`dokod-muse-tab-badge ${waiting ? "is-waiting" : "is-unread"}`} aria-hidden="true">
      <RollingNumber value={count} format={formatTabBadgeCount} />
    </span>
  );
});

export function AssistantNeedsYouSection({
  count,
  folded,
  expanded,
  onToggleExpanded,
  renderItem,
}: AssistantNeedsYouSectionProps) {
  const { t } = useDokodI18n();
  if (count === 0) return null;

  return (
    <section
      className="dokod-needs-you dokod-home-tasks__group"
      aria-label={t("assistant.needsYou.title")}
      data-testid="assistant-needs-you"
    >
      <div className="dokod-home-tasks__group-bar">
        <span className="dokod-home-tasks__group-head dokod-home-tasks__group-head--static">
          <span className="dokod-home-tasks__group-label dokod-needs-you__label">
            <span>{t("assistant.needsYou.title")}</span>
            <span className="dokod-home-tasks__group-count dokod-needs-you__count">
              <RollingNumber value={count} />
            </span>
          </span>
        </span>
      </div>
      <div className="dokod-home-tasks__group-cards">{folded.visible.map(renderItem)}</div>
      {folded.canExpand ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="dokod-needs-you__more"
          onClick={() => {
            playUiSound("tick");
            onToggleExpanded();
          }}
        >
          {expanded
            ? t("assistant.needsYou.showLess")
            : t("assistant.needsYou.showMore", { count: folded.hiddenCount })}
        </Button>
      ) : null}
    </section>
  );
}
