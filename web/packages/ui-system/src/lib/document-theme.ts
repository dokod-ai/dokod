export function isDocumentDarkTheme(): boolean {
  if (typeof document === "undefined") return false;
  const theme = document.documentElement.getAttribute("data-theme");
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

const listeners = new Set<() => void>();
let themeObserver: MutationObserver | null = null;
let themeMediaQuery: MediaQueryList | null = null;

function notifyThemeListeners() {
  for (const listener of listeners) listener();
}

export function subscribeDocumentDarkTheme(listener: () => void): () => void {
  const wasEmpty = listeners.size === 0;
  listeners.add(listener);
  if (wasEmpty && typeof document !== "undefined") {
    if (typeof MutationObserver !== "undefined") {
      themeObserver = new MutationObserver(notifyThemeListeners);
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme"],
      });
    }
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      themeMediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
      themeMediaQuery.addEventListener("change", notifyThemeListeners);
    }
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      themeObserver?.disconnect();
      themeObserver = null;
      themeMediaQuery?.removeEventListener("change", notifyThemeListeners);
      themeMediaQuery = null;
    }
  };
}
