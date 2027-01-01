import { useMemo, useRef, type ReactNode, type Ref } from "react";
import { QuickTooltip } from "./QuickTooltip";
import {
  Sortable,
  SortableContent,
  SortableItem,
  SortableItemHandle,
} from "@dokod/ui-system/components/sortable";
import { useDokodI18n } from "../i18n";

export function preferenceOrder<T>(
  items: readonly T[],
  order: readonly string[],
  getId: (item: T) => string,
): T[] {
  const positions = new Map(order.map((id, index) => [id, index]));
  return [...items].sort((left, right) => {
    const leftPosition = positions.get(getId(left));
    const rightPosition = positions.get(getId(right));
    if (leftPosition === undefined && rightPosition === undefined) return 0;
    if (leftPosition === undefined) return 1;
    if (rightPosition === undefined) return -1;
    return leftPosition - rightPosition;
  });
}

export function SortableGrid<T extends object>({
  items,
  gridRef,
  getId,
  label,
  className,
  itemClassName,
  itemLabel,
  itemAsHandle = false,
  onChange,
  renderItem,
  header,
  footer,
}: {
  items: readonly T[];
  gridRef?: Ref<HTMLDivElement>;
  getId(item: T): string;
  label: string;
  className?: string;
  itemClassName?: string;
  itemLabel(item: T): string;
  /** Makes the whole card surface a drag activator (with sensor distance threshold) so users can freely drag cards anywhere in the grid. */
  itemAsHandle?: boolean;
  onChange(items: T[]): void;
  renderItem(
    item: T,
    wrapHandle: (content: ReactNode) => ReactNode,
  ): ReactNode;
  header?: ReactNode;
  footer?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const ids = useMemo(() => items.map(getId), [items, getId]);
  const lastDragEndAtRef = useRef(0);
  return (
    <Sortable<string>
      orientation="mixed"
      flatCursor={itemAsHandle}
      value={ids}
      onDragEnd={() => {
        lastDragEndAtRef.current = Date.now();
      }}
      onDragCancel={() => {
        lastDragEndAtRef.current = Date.now();
      }}
      onValueChange={(nextIds) => {
        const itemById = new Map(items.map((item) => [getId(item), item]));
        onChange(nextIds.map((id) => itemById.get(id)).filter((item): item is T => item !== undefined));
      }}
      accessibility={{
        announcements: {
          onDragStart: ({ active }) => t("common.sortable.pickedUp", { id: String(active.id) }),
          onDragOver: ({ active, over }) => over ? t("common.sortable.movedOver", { id: String(active.id), over: String(over.id) }) : undefined,
          onDragEnd: ({ active, over }) => over ? t("common.sortable.dropped", { id: String(active.id) }) : t("common.sortable.cancelled", { id: String(active.id) }),
          onDragCancel: ({ active }) => t("common.sortable.reorderCancelled", { id: String(active.id) }),
        },
        screenReaderInstructions: {
          draggable: t("common.sortable.instructions"),
        },
      }}
    >
      <SortableContent asChild>
        <div
          ref={gridRef}
          role={itemAsHandle ? "group" : "list"}
          aria-label={label}
          className={className}
        >
          {header}
          {items.map((item) => {
            const id = getId(item);
            const title = itemLabel(item);
            const wrapHandle = (content: ReactNode) => (
              <QuickTooltip label={t("common.sortable.dragHandleTitle")} side="right">
                <SortableItemHandle
                  asChild
                  aria-label={t("common.sortable.dragHandleAriaLabel", { title })}
                >
                  {content}
                </SortableItemHandle>
              </QuickTooltip>
            );
            return (
              <SortableItem
                key={id}
                value={id}
                asChild
                asHandle={itemAsHandle}
              >
                <div
                  role={itemAsHandle ? undefined : "listitem"}
                  className={itemClassName ? `group min-w-0 ${itemClassName}` : "group min-w-0"}
                  onClickCapture={(event) => {
                    if (Date.now() - lastDragEndAtRef.current < 250) {
                      event.stopPropagation();
                    }
                  }}
                >
                  {renderItem(item, wrapHandle)}
                </div>
              </SortableItem>
            );
          })}
          {footer}
        </div>
      </SortableContent>
    </Sortable>
  );
}
