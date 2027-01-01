import { useRef } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { OverflowTooltip, QuickTooltip } from "@dokod/ui-system/components/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { AskLinedIcon, ChevronDownIcon, ChevronRightIcon, ShieldLinedIcon } from "@dokod/ui-system/icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { formatNeedsYouItemTitle, type NeedsYouItem } from "../domain/needsYouItems";

/** Says that something else waits for the owner while an open Matter covers the list, and leads there. */
export function MatterOthersWaiting({
  items,
  onOpen,
}: {
  readonly items: readonly NeedsYouItem[];
  readonly onOpen: (item: NeedsYouItem) => void;
}) {
  const { t } = useDokodI18n();
  const openedRef = useRef(false);
  const only = items.length === 1 ? items[0] : undefined;
  if (items.length === 0) return null;
  const label = <span>{t("assistant.matters.othersWaiting", { count: items.length })}</span>;

  if (only) {
    return (
      <QuickTooltip label={formatNeedsYouItemTitle(only, t)}>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="dokod-matter-detail__others"
          onClick={() => {
            playUiSound("tick");
            onOpen(only);
          }}
        >
          {label}
          <ChevronRightIcon aria-hidden />
        </Button>
      </QuickTooltip>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="xs" className="dokod-matter-detail__others">
          {label}
          <ChevronDownIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        style={{ zIndex: "var(--z-dialog-popover)" }}
        align="start"
        className="w-max min-w-[164px] max-w-[min(300px,calc(100vw-24px))]"
        onCloseAutoFocus={(event) => {
          // The question that opens takes the focus.
          if (openedRef.current) event.preventDefault();
          openedRef.current = false;
        }}
      >
        {items.map((item) => {
          const title = formatNeedsYouItemTitle(item, t);
          return (
            <OverflowTooltip key={item.attachmentId} label={title} targetSelector=".truncate">
              <DropdownMenuItem
                onSelect={() => {
                  openedRef.current = true;
                  onOpen(item);
                }}
              >
                {item.kind === "question" ? (
                  <AskLinedIcon aria-hidden size={14} />
                ) : (
                  <ShieldLinedIcon aria-hidden size={14} />
                )}
                <span className="min-w-0 truncate">{title}</span>
              </DropdownMenuItem>
            </OverflowTooltip>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
