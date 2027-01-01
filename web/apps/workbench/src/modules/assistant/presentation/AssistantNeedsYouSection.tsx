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
 * badge when nothing is pending. Mounted only while another tab is active.
 */
export const AssistantNeedsYouTabBadge = memo(function AssistantNeedsYouTabBadge({
  fallback,
  mattersEnabled = false,
  unreadDoneCount = 0,
}: {
  readonly fallback: ReactNode;
  readonly mattersEnabled?: boolean;
  readonly unreadDoneCount?: number;
}) {
  const homeVisible = usePaneVisibility();
  const panelVisible = useAssistantPanelVisible();
  const visible = homeVisible && panelVisible;
  const items = useNeedsYouItems({ visible });
  const matters = useService(IAssistantMatters);
  const mattersState = useVisibleSnapshot(matters.store, visible && mattersEnabled);
  if (items.length > 0) {
    return (
      <span className="dokod-muse-tab-badge is-waiting" aria-hidden="true">
        <RollingNumber value={items.length} format={formatTabBadgeCount} />
      </span>
    );
  }
  if (mattersEnabled && mattersState.loaded) {
    const activeMattersCount = computeActiveMattersCount({
      active: mattersState.active,
      activeTotalCount: mattersState.activeTotalCount,
    });
    const badgeCount = activeMattersCount > 0 ? activeMattersCount : unreadDoneCount;
    if (badgeCount <= 0) return null;
    return (
      <span className="dokod-muse-tab-badge is-unread" aria-hidden="true">
        <RollingNumber value={badgeCount} format={formatTabBadgeCount} />
      </span>
    );
  }
  return fallback;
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
