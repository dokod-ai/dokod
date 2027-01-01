import { useRef } from "react";
import { useDokodI18n } from "../i18n";
import { ConfirmPopover } from "./ConfirmPopover";

/** A running task the user asked to stop, and the control they asked from. */
export interface PendingTaskStop {
  readonly targetId: string;
  readonly anchor: {
    readonly contextElement: Element;
    getBoundingClientRect(): DOMRect;
  };
}

/** A menu item goes away with its menu, so the place it was pressed at stands in for it. */
export function togglePendingTaskStop(targetId: string, control: Element) {
  const pressed = control.getBoundingClientRect();
  const next: PendingTaskStop = {
    targetId,
    anchor: {
      contextElement: control,
      getBoundingClientRect: () => {
        const current = control.getBoundingClientRect();
        return current.width > 0 ? current : pressed;
      },
    },
  };
  return (current: PendingTaskStop | null) =>
    current?.targetId === targetId && current.anchor.contextElement === control ? null : next;
}

/** Asks for confirmation beside the control that stops a running task. */
export function StopTaskConfirmPopover({
  pending,
  interactionBoundary,
  zIndex,
  title,
  description,
  onClose,
  onConfirm,
}: {
  readonly pending: PendingTaskStop | null;
  readonly interactionBoundary?: string;
  readonly zIndex?: string;
  /** Names what stops when it is more than one task. */
  readonly title?: string;
  readonly description?: string;
  readonly onClose: () => void;
  readonly onConfirm: (targetId: string) => void;
}) {
  const { t } = useDokodI18n();
  // Outlives `pending`, so that the closing animation stays in place.
  const anchorRef = useRef<PendingTaskStop["anchor"] | null>(null);
  if (pending) anchorRef.current = pending.anchor;
  return (
    <ConfirmPopover
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      anchorVirtualRef={anchorRef}
      interactionBoundary={interactionBoundary}
      toggleElement={pending?.anchor.contextElement}
      zIndex={zIndex}
      tone="destructive"
      title={title ?? t("common.chat.tool.actions.stopTaskConfirmTitle")}
      description={description ?? t("common.chat.tool.actions.stopTaskConfirmDesc")}
      cancelLabel={t("common.actions.cancel")}
      confirmLabel={t("common.chat.tool.actions.stopTask")}
      onConfirm={() => {
        if (pending) onConfirm(pending.targetId);
      }}
    />
  );
}
