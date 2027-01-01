import { useRef, type ReactNode, type Ref } from "react";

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
  const lastDetail = useRef<ReactNode>(null);
  if (children) lastDetail.current = children;
  return (
    <div
      ref={ref}
      className="dokod-matter-detail-slot"
      inert={hidden || !children}
    >
      {lastDetail.current}
    </div>
  );
}
