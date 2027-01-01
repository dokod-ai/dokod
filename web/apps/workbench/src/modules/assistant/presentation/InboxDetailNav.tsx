import { useLayoutEffect, useRef, useState } from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { ChevronDownIcon, ChevronUpIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { useRepeatableActionPreview, type ShowActionPreview } from "../../../shared/actionPreview";
import { shouldSkipBackgroundPreload } from "../../../shared/backgroundPreloadPolicy";
import { QuickTooltip } from "../../../shared/QuickTooltip";

const TOOLS_GAP_PX = 8;

/** Previous and next in the Inbox detail. Pointing at one names the item it opens where the title is. */
export function InboxDetailNav({
  index,
  length,
  identityKey,
  hasPrev,
  hasNext,
  titleOf,
  onPreload,
  onSelect,
}: {
  index: number;
  length: number;
  identityKey: string;
  hasPrev: boolean;
  hasNext: boolean;
  titleOf(delta: -1 | 1): string;
  onPreload(delta: -1 | 1): void;
  onSelect(delta: -1 | 1): void;
}) {
  const { t } = useDokodI18n();
  const [previewed, setPreviewed] = useState<-1 | 1 | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);

  const showPreview = (delta: -1 | 1): ShowActionPreview => () => {
    if (!document.hidden && !shouldSkipBackgroundPreload()) onPreload(delta);
    if (!titleOf(delta)) return undefined;
    setPreviewed(delta);
    return () => setPreviewed(null);
  };
  const prevPreview = useRepeatableActionPreview(hasPrev ? showPreview(-1) : null);
  const nextPreview = useRepeatableActionPreview(hasNext ? showPreview(1) : null);

  // Lies over the title, or under the first row when the item shows none.
  useLayoutEffect(() => {
    const preview = previewRef.current;
    const header = preview?.closest<HTMLElement>(".dokod-inbox-detail-header");
    const row = header?.querySelector<HTMLElement>(".dokod-inbox-detail-header-row");
    if (previewed === null || !preview || !header || !row) return;
    const title = header.querySelector<HTMLElement>(".dokod-inbox-detail-title");
    const area = header.getBoundingClientRect();
    const rowArea = row.getBoundingClientRect();
    const tools = title && row.contains(title) ? row.querySelector(".dokod-inbox-detail-header-tools") : null;
    const right = tools ? tools.getBoundingClientRect().left - TOOLS_GAP_PX : rowArea.right;
    const titleArea = title?.getBoundingClientRect();
    preview.style.left = `${rowArea.left - area.left}px`;
    preview.style.width = `${right - rowArea.left}px`;
    preview.style.top = `${(titleArea?.top ?? rowArea.bottom + TOOLS_GAP_PX) - area.top}px`;
    if (titleArea) preview.style.minHeight = `${titleArea.height}px`;
    header.dataset.navPreview = "true";
    return () => {
      delete header.dataset.navPreview;
    };
  }, [previewed]);

  return (
    <div className="dokod-inbox-detail-nav" role="group" aria-label={t("assistant.inbox.detailNavAria")}>
      <span className="dokod-inbox-detail-nav-count">
        <RollingNumber value={index + 1} identityKey={identityKey} /> / <RollingNumber value={length} identityKey={identityKey} />
      </span>
      <QuickTooltip label={t("assistant.inbox.previousItem")} disabled={hasPrev}>
        <BareIconButton
          aria-label={t("assistant.inbox.previousItem")}
          title=""
          disabled={!hasPrev}
          onClick={(event) => {
            onSelect(-1);
            prevPreview.showAgain(event.currentTarget);
          }}
          {...prevPreview.handlers}
        >
          <ChevronUpIcon aria-hidden size={15} />
        </BareIconButton>
      </QuickTooltip>
      <QuickTooltip label={t("assistant.inbox.nextItem")} disabled={hasNext}>
        <BareIconButton
          aria-label={t("assistant.inbox.nextItem")}
          title=""
          disabled={!hasNext}
          onClick={(event) => {
            onSelect(1);
            nextPreview.showAgain(event.currentTarget);
          }}
          {...nextPreview.handlers}
        >
          <ChevronDownIcon aria-hidden size={15} />
        </BareIconButton>
      </QuickTooltip>
      {previewed !== null ? (
        <div ref={previewRef} className="dokod-inbox-detail-nav-preview" aria-hidden="true">
          <span>{t(previewed < 0 ? "assistant.inbox.previousItemPreview" : "assistant.inbox.nextItemPreview")}</span>
          <span className="dokod-inbox-detail-nav-preview__title">{titleOf(previewed)}</span>
          <span className="tabular-nums">{`${index + 1 + previewed} / ${length}`}</span>
        </div>
      ) : null}
    </div>
  );
}
