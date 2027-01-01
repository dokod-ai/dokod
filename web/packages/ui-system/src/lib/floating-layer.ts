import * as React from "react";

const defaultFloatingLayerZIndex = "var(--z-popover)";

export const OPEN_FLOATING_POPUP_SELECTOR =
  '[role="menu"][data-state="open"], [role="listbox"][data-state="open"], [data-slot="popover-content"][data-state="open"], [data-slot="combobox-content"][data-state="open"]';

export const OPEN_DIALOG_SELECTOR =
  '[data-slot="dialog-content"][data-state="open"], [data-slot="alert-dialog-content"][data-state="open"]';

const deferredDialogEscapeEvents = new WeakSet<KeyboardEvent>();

function markEscapeDeferredToDialog(event: KeyboardEvent): void {
  deferredDialogEscapeEvents.add(event);
}

function isEscapeDeferredToDialog(event: KeyboardEvent): boolean {
  return deferredDialogEscapeEvents.has(event);
}

function resolveRootStackingZIndex(element: HTMLElement | null): number {
  if (!element || typeof window === "undefined") return 0;
  const ownerDoc = element.ownerDocument ?? document;
  const view = ownerDoc.defaultView ?? window;
  let current: HTMLElement | null = element;
  let outermostZ: number | null = null;
  while (
    current &&
    current !== ownerDoc.body &&
    current !== ownerDoc.documentElement
  ) {
    const z = view.getComputedStyle(current).zIndex;
    const parsed = z !== "auto" ? Number.parseInt(z, 10) : Number.NaN;
    if (Number.isFinite(parsed)) {
      outermostZ = parsed;
    }
    current = current.parentElement;
  }
  return outermostZ ?? 0;
}

/**
 * Returns true only when an open menu/listbox/popover is owned by `dialogElement`
 * or stacked above it — never when a background popover/menu sits beneath the dialog.
 */
function hasOpenFloatingPopupAbove(dialogElement: HTMLElement | null): boolean {
  if (typeof document === "undefined") return false;
  const ownerDoc = dialogElement?.ownerDocument ?? document;
  const popups = ownerDoc.querySelectorAll<HTMLElement>(
    OPEN_FLOATING_POPUP_SELECTOR
  );
  if (popups.length === 0) return false;
  if (!dialogElement) return true;
  const dialogZ = resolveRootStackingZIndex(dialogElement);
  for (const popup of popups) {
    if (dialogElement.contains(popup)) return true;
    if (resolveRootStackingZIndex(popup) > dialogZ) return true;
  }
  return false;
}

/**
 * Returns true when an open dialog sits strictly above `popupElement`, so the
 * lower-layer popup yields Escape dismissal to the top-most dialog.
 */
function hasOpenDialogAbove(popupElement: HTMLElement | null): boolean {
  if (typeof document === "undefined") return false;
  const ownerDoc = popupElement?.ownerDocument ?? document;
  const dialogs = ownerDoc.querySelectorAll<HTMLElement>(OPEN_DIALOG_SELECTOR);
  if (dialogs.length === 0) return false;
  if (!popupElement) return true;
  const popupZ = resolveRootStackingZIndex(popupElement);
  for (const dialog of dialogs) {
    if (dialog.contains(popupElement)) continue;
    if (resolveRootStackingZIndex(dialog) > popupZ) return true;
  }
  return false;
}

const FloatingLayerContext = React.createContext<string>(
  defaultFloatingLayerZIndex
);

function FloatingLayerProvider({
  children,
  zIndex
}: {
  readonly children: React.ReactNode;
  readonly zIndex: string;
}) {
  return React.createElement(
    FloatingLayerContext.Provider,
    { value: zIndex },
    children
  );
}

function useFloatingLayerZIndex(): string {
  return React.useContext(FloatingLayerContext);
}

export {
  FloatingLayerProvider,
  hasOpenDialogAbove,
  hasOpenFloatingPopupAbove,
  isEscapeDeferredToDialog,
  markEscapeDeferredToDialog,
  resolveRootStackingZIndex,
  useFloatingLayerZIndex
};
