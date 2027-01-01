import type { WorkbenchVisibilityPort } from "../../ports/workbenchVisibility";

export function createBrowserWorkbenchVisibility(): WorkbenchVisibilityPort {
  return {
    onForeground(changed) {
      const foreground = () => changed(document.visibilityState === "visible");
      document.addEventListener("visibilitychange", foreground);
      window.addEventListener("focus", foreground);
      foreground();
      return () => {
        document.removeEventListener("visibilitychange", foreground);
        window.removeEventListener("focus", foreground);
      };
    },
    onPageHide(hide) {
      // Capture runs before the bubble-phase `pagehide` handler in `main.tsx` that disposes the application.
      window.addEventListener("pagehide", hide, { capture: true });
      return () => {
        window.removeEventListener("pagehide", hide, { capture: true });
      };
    },
    onOnline(online) {
      window.addEventListener("online", online);
      return () => {
        window.removeEventListener("online", online);
      };
    },
  };
}
