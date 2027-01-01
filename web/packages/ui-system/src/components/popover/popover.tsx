import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { Branch as DismissableLayerBranch } from "@radix-ui/react-dismissable-layer";

import { cn, isImeKeyboardEvent } from "#lib/utils";
import {
  MobileMenuPage,
  MobileSubmenuPage,
  type MobileMenuNavigation,
  useMobileMenuPage
} from "../../lib/mobile-menu-page";
import { useComposedRefs } from "../../lib/compose-refs";
import { useFloatingLayerZIndex } from "../../lib/floating-layer";
import {
  MobileSheetHandle,
  MobileSheetLayer,
  dismissTopmostLayer,
  useMobileSheetDismissGesture,
  useMobileSheetViewport
} from "../../lib/mobile-sheet";

function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

function PopoverTrigger({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function PopoverPortal({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Portal>) {
  return <PopoverPrimitive.Portal data-slot="popover-portal" {...props} />;
}

function PopoverClose({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Close>) {
  return <PopoverPrimitive.Close data-slot="popover-close" {...props} />;
}

function PopoverContent({
  className,
  children,
  onEscapeKeyDown,
  align = "center",
  mobilePresentation = "sheet",
  mobileNavigation,
  mobileNesting = "page",
  portalContainer,
  outsideInteractionBranch = false,
  ref,
  sideOffset = 8,
  style,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & {
  /**
   * Phones show a bottom sheet. `anchored` keeps the surface beside its
   * trigger, for session controls and input suggestions.
   */
  mobilePresentation?: "sheet" | "anchored";
  mobileNesting?: "page" | "floating";
  mobileNavigation?: MobileMenuNavigation & { onBack: () => void };
  portalContainer?: HTMLElement;
  /** Keep interactions in a separately hosted popover inside the invoking layers. */
  outsideInteractionBranch?: boolean;
}) {
  const zIndex = useFloatingLayerZIndex();
  const mobile = useMobileSheetViewport();
  const sheet = mobile && mobilePresentation === "sheet";
  const parentPage = useMobileMenuPage();
  const contained = mobile && parentPage !== null;
  const inline = contained && mobileNesting === "page";
  const sheetGestureRef = useMobileSheetDismissGesture(
    mobile,
    dismissTopmostLayer,
    { draggable: sheet && !inline }
  );
  const contentRef = useComposedRefs(ref, sheetGestureRef);

  const content = (
    <PopoverPrimitive.Content
      ref={contentRef}
      onEscapeKeyDown={(event) => {
        if (isImeKeyboardEvent(event)) {
          event.preventDefault();
          return;
        }
        onEscapeKeyDown?.(event);
      }}
      data-slot="popover-content"
      data-modal="false"
      collisionPadding={mobile ? 12 : undefined}
      data-mobile-sheet={sheet && !inline ? "" : undefined}
      data-mobile-anchored={mobile && !sheet && !inline ? "" : undefined}
      data-mobile-menu-subpage={inline ? "" : undefined}
      align={align}
      collisionBoundary={portalContainer}
      sideOffset={sideOffset}
      className={cn(
        "nodrag [-webkit-app-region:no-drag] t-dropdown type-small z-50 flex max-h-[calc(100vh-var(--space-4)*2)] w-72 origin-(--radix-popover-content-transform-origin) flex-col gap-[var(--space-3)] overflow-x-clip overflow-y-auto rounded-[var(--radius-card)] bg-[var(--popover)] p-[var(--space-4)] text-[var(--text-primary)] shadow-[var(--shadow-panel)] ring-1 ring-[var(--floating-edge)] outline-hidden max-[640px]:max-w-[calc(100vw-24px)] max-[640px]:[&_button:not([role=checkbox]):not([role=radio]):not([role=switch])]:min-h-11",
        className
      )}
      style={{ zIndex, ...style }}
      {...props}
    >
      {sheet && !inline ? <MobileSheetHandle /> : null}
      {inline && mobileNavigation ? (
        <MobileSubmenuPage
          navigation={mobileNavigation}
          setForward={parentPage.setForward}
          onBack={mobileNavigation.onBack}
        >
          {children}
        </MobileSubmenuPage>
      ) : mobile ? (
        <MobileMenuPage>{children}</MobileMenuPage>
      ) : (
        children
      )}
    </PopoverPrimitive.Content>
  );
  const layer = outsideInteractionBranch ? (
    <DismissableLayerBranch asChild>{content}</DismissableLayerBranch>
  ) : (
    content
  );
  if (contained && !parentPage.outlet) return null;
  return (
    <PopoverPortal container={contained ? parentPage.outlet : portalContainer}>
      {sheet && !inline ? (
        <MobileSheetLayer zIndex={zIndex}>{layer}</MobileSheetLayer>
      ) : (
        layer
      )}
    </PopoverPortal>
  );
}

function PopoverAnchor({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />;
}

export {
  Popover,
  PopoverAnchor,
  PopoverClose,
  PopoverContent,
  PopoverTrigger
};
