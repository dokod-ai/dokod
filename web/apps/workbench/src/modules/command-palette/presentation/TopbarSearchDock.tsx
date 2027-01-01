import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSnapshot } from "valtio";
import { useService, type IInstantiationService } from "@dokod/infra/di";
import { playUiSound } from "@dokod/ui-system/sound";
import { ensureI18nNamespaces } from "../../../i18n";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { boostSurfaceStaticAssets } from "../../../shared/surfaceAssetPrefetch";
import { useShortcuts } from "../../../shared/useShortcuts";
import { ICommandPalette } from "../contract";
import { TopbarSearchTrigger } from "./TopbarSearchTrigger";

const commandPaletteModal = preloadableLazy(
  async () => {
    const [{ TopbarSearchDockModal }] = await Promise.all([
      import("./TopbarSearchDockModal"),
      ensureI18nNamespaces(["workspaces"]),
    ]);
    return { default: TopbarSearchDockModal };
  },
  "commandPalette",
);
const LazyTopbarSearchDockModal = commandPaletteModal.Component;

export function preloadCommandPaletteModal(): Promise<void> {
  return commandPaletteModal.preload();
}

const OPEN_MODAL_DIALOG_SELECTOR =
  '[role="dialog"][data-state="open"]:not([data-modal="false"]), [role="alertdialog"][data-state="open"], [role="dialog"][aria-modal="true"]:not([data-modal="false"])';

/**
 * Lightweight trigger icon for the global search action.
 * Can be mounted in the global topbar or inline inside a surface header without
 * duplicating shortcut listeners or unmounting the modal sheet.
 */
export function TopbarSearchDock() {
  const service = useService(ICommandPalette);
  const state = useSnapshot(service.store);

  return (
    <div className="dokod-search-anchor">
      <TopbarSearchTrigger
        open={state.open}
        onPreload={() => {
          void boostSurfaceStaticAssets("commandPalette");
          void preloadCommandPaletteModal().catch(() => undefined);
        }}
        onClick={() => {
          if (state.open) {
            playUiSound("off", { volume: 0.65 });
            service.close({ restoreFocus: true });
          } else {
            void preloadCommandPaletteModal().catch(() => undefined);
            playUiSound("tick", { volume: 0.65 });
            service.open();
          }
        }}
      />
    </div>
  );
}

/**
 * Persistent modal host for the global Command Palette (`⌘K` / `Ctrl+K`).
 * Loaded synchronously as a Level-1 surface so first open never suspends.
 */
export function TopbarSearchModalHost({
  getAssistantScope,
  subscribeAssistantScope,
}: {
  getAssistantScope?: () => IInstantiationService | null;
  subscribeAssistantScope?: (listener: () => void) => () => void;
} = {}) {
  const service = useService(ICommandPalette);
  const shortcuts = useShortcuts();
  const state = useSnapshot(service.store);
  const [everOpened, setEverOpened] = useState(() => service.store.open);
  if (state.open && !everOpened) {
    setEverOpened(true);
  }
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(state.open);

  const capturePreviousFocus = useCallback(() => {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      !active.closest(".dokod-search-frame")
    ) {
      previousFocusRef.current = active;
    }
  }, []);

  const openPalette = useCallback(() => {
    void preloadCommandPaletteModal().catch(() => undefined);
    capturePreviousFocus();
    setEverOpened(true);
    service.open();
  }, [capturePreviousFocus, service]);

  // Capture focus on programmatic opens and restore focus only when requested on close.
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = state.open;
    if (state.open && !wasOpen) {
      if (!previousFocusRef.current) {
        capturePreviousFocus();
      }
      return;
    }
    if (!state.open && wasOpen) {
      const target = previousFocusRef.current;
      previousFocusRef.current = null;
      if (!service.store.restoreFocusOnClose) return;
      const fallback =
        document.querySelector<HTMLElement>(":not([inert]) .dokod-topbar-search-trigger") ??
        document.querySelector<HTMLElement>(".dokod-topbar-search-trigger");
      const focusTarget = target?.isConnected ? target : fallback?.isConnected ? fallback : null;
      if (focusTarget) {
        focusTarget.focus({ preventScroll: true });
      }
    }
  }, [capturePreviousFocus, service, state.open]);

  // Global search shortcut stays active before and after the modal chunk loads.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (shortcuts.action(event) !== "openSearch") return;
      // Also cancel presses that do nothing here, or the browser runs its own Mod+K.
      event.preventDefault();
      if (event.repeat || document.querySelector(OPEN_MODAL_DIALOG_SELECTOR)) return;
      if (service.store.open) {
        playUiSound("off", { volume: 0.65 });
        service.close({ restoreFocus: true });
      } else {
        playUiSound("tick", { volume: 0.65 });
        openPalette();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openPalette, service, shortcuts]);

  const handleDismiss = useCallback(() => {
    service.close({ restoreFocus: true });
  }, [service]);

  if (!everOpened) return null;
  return (
    <OverlayErrorBoundary open={state.open} onDismiss={handleDismiss}>
      <Suspense fallback={null}>
        <LazyTopbarSearchDockModal
          getAssistantScope={getAssistantScope}
          subscribeAssistantScope={subscribeAssistantScope}
        />
      </Suspense>
    </OverlayErrorBoundary>
  );
}
