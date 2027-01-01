import { setTaskCompletionSoundEnabled, setUiSoundEnabled } from "@dokod/ui-system/sound";
import {
  GENERAL_PREFERENCES_STORAGE_KEY,
  defaultPreferences,
  parsePreferences,
} from "../../domain/preferences";
import type { PreferencesPort } from "../../ports/preferencesPort";

const storageKey = GENERAL_PREFERENCES_STORAGE_KEY;

const lastPointer = { x: 0, y: 0, at: 0 };
let pointerTrackingInstalled = false;

function ensurePointerTracking() {
  if (pointerTrackingInstalled || typeof window === "undefined") return;
  pointerTrackingInstalled = true;
  window.addEventListener(
    "pointerdown",
    (event) => {
      lastPointer.x = event.clientX;
      lastPointer.y = event.clientY;
      lastPointer.at = Date.now();
    },
    { capture: true, passive: true },
  );
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function createBrowserPreferences(
  storage: Pick<Storage, "getItem" | "setItem"> = {
    getItem: key => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  },
  root: HTMLElement = document.documentElement,
): PreferencesPort {
  ensurePointerTracking();

  return {
    read() {
      const stored = storage.getItem(storageKey);
      return stored === null ? { ...defaultPreferences } : parsePreferences(JSON.parse(stored));
    },
    save(preferences) { storage.setItem(storageKey, JSON.stringify(parsePreferences(preferences))); },
    apply(preferences) {
      const applyAttributes = () => {
        root.setAttribute("data-theme", preferences.theme);
        root.removeAttribute("data-brand-color");
        root.removeAttribute("data-interface-font");
        root.setAttribute("data-transcript-size", preferences.transcriptSize);
        root.setAttribute("data-transcript-width", preferences.transcriptWidth);
        root.setAttribute("data-assistant-message-style", preferences.assistantMessageStyle);
        root.setAttribute("data-hidden-composer-triggers", preferences.hiddenComposerTriggers.join(" "));
        root.setAttribute("data-ui-sound", preferences.uiSoundEnabled ? "on" : "off");
        setUiSoundEnabled(preferences.uiSoundEnabled);
        root.setAttribute(
          "data-task-completion-sound",
          preferences.taskCompletionSoundEnabled ? "on" : "off",
        );
        setTaskCompletionSoundEnabled(preferences.taskCompletionSoundEnabled);
      };

      const prevTheme = root.getAttribute("data-theme");
      const isThemeChange = Boolean(prevTheme && prevTheme !== preferences.theme);
      const doc = root.ownerDocument;

      if (
        !isThemeChange ||
        prefersReducedMotion() ||
        typeof window === "undefined" ||
        typeof doc?.startViewTransition !== "function"
      ) {
        applyAttributes();
        return;
      }

      const freshClick = Date.now() - lastPointer.at <= 650;
      const originX = freshClick ? lastPointer.x : window.innerWidth / 2;
      const originY = freshClick ? lastPointer.y : window.innerHeight / 2;
      const maxRadius = Math.hypot(
        Math.max(originX, window.innerWidth - originX),
        Math.max(originY, window.innerHeight - originY),
      );

      root.style.setProperty("--dokod-theme-ripple-x", `${Math.round(originX)}px`);
      root.style.setProperty("--dokod-theme-ripple-y", `${Math.round(originY)}px`);
      root.style.setProperty("--dokod-theme-ripple-r", `${Math.ceil(maxRadius)}px`);
      root.setAttribute("data-theme-transition", "ripple");

      try {
        const transition = doc.startViewTransition(() => {
          applyAttributes();
        });
        void transition.finished.finally(() => {
          root.removeAttribute("data-theme-transition");
        });
      } catch {
        root.removeAttribute("data-theme-transition");
        applyAttributes();
      }
    },
  };
}
