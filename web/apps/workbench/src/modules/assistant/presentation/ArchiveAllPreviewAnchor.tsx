import { useLayoutEffect, useState, type ComponentProps, type ReactElement, type RefObject } from "react";

import { QuickTooltip } from "../../../shared/QuickTooltip";

/**
 * Wraps an "archive all" button: while it is pointed at, focused, or asking to confirm,
 * the rows of `listRef` marked `data-archive-target` fade, as they are about to leave.
 * The mark is an attribute on the list, so hovering renders none of its rows.
 */
export function ArchiveAllPreviewAnchor({
  listRef,
  open,
  label,
  children,
  ...props
}: Omit<ComponentProps<"span">, "children"> & {
  listRef: RefObject<HTMLElement | null>;
  /** Whether the confirmation is open. */
  open: boolean;
  label: string;
  children: ReactElement;
}) {
  const [pointed, setPointed] = useState(false);
  const [focused, setFocused] = useState(false);
  const active = pointed || focused || open;
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!active || !list) return;
    list.dataset.archivePreview = "true";
    return () => {
      delete list.dataset.archivePreview;
    };
  }, [active, listRef]);
  return (
    <span
      {...props}
      className="inline-flex"
      onPointerEnter={(event) => setPointed(event.pointerType === "mouse")}
      onPointerLeave={() => setPointed(false)}
      onFocus={(event) => setFocused(event.target.matches(":focus-visible"))}
      onBlur={() => setFocused(false)}
    >
      {/* React counts the tooltip as inside this span; the pointer must not stay "in" through it. */}
      <QuickTooltip label={label} disableHoverableContent contentClassName="pointer-events-none">
        {children}
      </QuickTooltip>
    </span>
  );
}
