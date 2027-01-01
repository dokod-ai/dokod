import { useLayoutEffect, useRef, type ReactNode, type Ref } from "react";

/** Keep the last progress view through the dialog's exit. The dialog owns unmounting. */
export function MatterDetailSlot({
  children,
  hidden,
  ref,
}: {
  readonly hidden: boolean;
  readonly children: ReactNode;
  readonly ref: Ref<HTMLDivElement>;
}) {
  const trigger = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (hidden) return;
    trigger.current?.focus({ preventScroll: true });
    trigger.current = null;
  }, [hidden]);
  const lastDetail = useRef<ReactNode>(null);
  if (children) lastDetail.current = children;
  return (
    <div
      ref={ref}
      className="dokod-matter-detail-slot"
      inert={hidden || !children}
      onFocusCapture={(event) => {
        if (event.currentTarget.contains(event.target)) trigger.current = event.target;
      }}
    >
      {lastDetail.current}
    </div>
  );
}
