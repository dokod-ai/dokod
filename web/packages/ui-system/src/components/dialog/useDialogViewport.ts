import { useCallback } from "react";

/** Portaled phone dialogs sit outside the host's keyboard-aware layout. */
export function useDialogViewport(enabled: boolean) {
  return useCallback(
    (element: HTMLDivElement | null) => {
      const viewport = window.visualViewport;
      if (!enabled || !element || !viewport) return;
      const update = () => {
        if (viewport.scale !== 1) return;
        element.style.setProperty(
          "--dialog-viewport-height",
          `${viewport.height}px`
        );
        element.style.setProperty(
          "--dialog-viewport-bottom",
          `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`
        );
      };
      update();
      viewport.addEventListener("resize", update);
      viewport.addEventListener("scroll", update);
      return () => {
        viewport.removeEventListener("resize", update);
        viewport.removeEventListener("scroll", update);
        element.style.removeProperty("--dialog-viewport-height");
        element.style.removeProperty("--dialog-viewport-bottom");
      };
    },
    [enabled]
  );
}
