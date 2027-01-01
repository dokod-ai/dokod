import type { CreditsVisibilityPort } from "../../ports/accountCreditsPort";

export function createBrowserCreditsVisibility(): CreditsVisibilityPort {
  return {
    observe(element, changed) {
      const observer = new IntersectionObserver((entries) => {
        const latest = entries.at(-1);
        if (latest) changed(latest.isIntersecting);
      });
      observer.observe(element);
      return () => observer.disconnect();
    },
    onForeground(changed) {
      // A visible page counts without focus: the user may work in another window and still read it.
      const foreground = () => changed(document.visibilityState === "visible");
      document.addEventListener("visibilitychange", foreground);
      window.addEventListener("focus", foreground);
      foreground();
      return () => {
        document.removeEventListener("visibilitychange", foreground);
        window.removeEventListener("focus", foreground);
      };
    },
  };
}
