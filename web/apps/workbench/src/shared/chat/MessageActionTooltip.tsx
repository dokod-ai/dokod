import { useRef, useState, type ReactElement } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@dokod/ui-system/components/tooltip";

/** Leave the current and adjacent messages readable. The time slot is reserved
 * even while a label is visible. Measure only when opening, since actions vary. */
export function MessageActionTooltip({ label, hidden = false, children }: {
  label: string;
  /** The button is already explained where its click will land (useActionPreview). */
  hidden?: boolean;
  children: ReactElement;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [placement, setPlacement] = useState<{ side: "left" | "right"; sideOffset: number }>();

  function place(open: boolean) {
    const button = trigger.current;
    if (!open || !button) return;
    const actions = button.closest(".chat-message-actions, .chat-queue-actions");
    if (!actions) return;
    const group = actions.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    const left = actions.closest(".chat-user, .chat-queue-item");
    setPlacement(left
      ? { side: "left", sideOffset: rect.left - group.left + 6 }
      : { side: "right", sideOffset: group.right - rect.right + 6 });
  }

  return (
    <Tooltip onOpenChange={place} disableHoverableContent>
      <TooltipTrigger ref={trigger} asChild>{children}</TooltipTrigger>
      {hidden ? null : <TooltipContent {...placement}>{label}</TooltipContent>}
    </Tooltip>
  );
}

export function messageCopyFeedback(button?: HTMLElement | null) {
  const anchor = button?.closest(".chat-message-actions");
  return { anchor, side: anchor?.closest(".chat-user") ? "left" : "right" } as const;
}
