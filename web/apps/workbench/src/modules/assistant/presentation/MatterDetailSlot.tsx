import { useRef, type ReactNode, type Ref } from "react";
import { PaneVisibilityProvider, usePaneVisibility } from "../../../shared/useVisibleSnapshot";

/**
 * Keep the last progress view through the dialog's exit. The dialog owns unmounting.
 * While a task covers it, the view stays mounted but pauses like a hidden pane.
 */
export function MatterDetailSlot({
  children,
  hidden,
  ref,
}: {
  readonly hidden: boolean;
  readonly children: ReactNode;
  readonly ref: Ref<HTMLDivElement>;
}) {
  const paneVisible = usePaneVisibility();
  const lastDetail = useRef<ReactNode>(null);
  if (children) lastDetail.current = children;
  return (
    <div
      ref={ref}
      className="dokod-matter-detail-slot"
      inert={hidden || !children}
    >
      <PaneVisibilityProvider visible={paneVisible && !hidden}>{lastDetail.current}</PaneVisibilityProvider>
    </div>
  );
}
