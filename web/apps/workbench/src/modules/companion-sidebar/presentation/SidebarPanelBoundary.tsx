import { Suspense, type ReactNode } from "react";
import { SurfaceErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { PanelWindowControls, type PanelWindowControlsProps } from "./PanelWindowControls";

/**
 * Holds a lazily loaded panel that draws its own header. While its code loads, and when that fails,
 * a row in the header's place keeps the controls of the sidebar.
 */
export function SidebarPanelBoundary({
  headerClassName,
  messageKey,
  resetKey,
  onRetry,
  fallback,
  children,
  ...controls
}: PanelWindowControlsProps & {
  /** Height and padding of the panel's own first row, so the controls do not move once it is there. */
  readonly headerClassName: string;
  readonly messageKey?: string;
  readonly resetKey?: string;
  readonly onRetry?: () => void;
  readonly fallback: ReactNode;
  readonly children: ReactNode;
}) {
  const framed = (body: ReactNode) => (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--background)]">
      <div className={`flex shrink-0 items-center justify-end ${headerClassName}`}>
        <PanelWindowControls {...controls} />
      </div>
      {body}
    </div>
  );
  return (
    <SurfaceErrorBoundary messageKey={messageKey} resetKey={resetKey} onRetry={onRetry} frameError={framed}>
      <Suspense fallback={framed(fallback)}>{children}</Suspense>
    </SurfaceErrorBoundary>
  );
}
