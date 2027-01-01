/** The conversations on screen, the one used last at the end. */
const panes = new Set<HTMLElement>();

// Terminals, companion panels, and the Home right rail keep the browser's own find.
const OWN_FIND_SELECTOR = '.xterm, [data-companion-panel="true"], .dokod-assistant-rail';
const MODAL_SELECTOR =
  '[role="dialog"]:is([data-state="open"], [aria-modal="true"]):not([data-modal="false"]), [role="alertdialog"][data-state="open"]';

/**
 * Decides which conversation answers the find shortcut when several are on screen: the one holding the keyboard, or
 * else the one the reader used last.
 */
export function registerConversationPane(element: HTMLElement) {
  const use = () => {
    panes.delete(element);
    panes.add(element);
  };
  use();
  element.addEventListener("pointerdown", use, true);
  element.addEventListener("focusin", use);
  return {
    answersFind(target: EventTarget | null): boolean {
      for (const modal of document.querySelectorAll(MODAL_SELECTOR)) {
        if (!modal.contains(element)) return false;
      }
      const from = target instanceof Element ? target : null;
      if (from?.closest(OWN_FIND_SELECTOR)) return false;
      const all = [...panes];
      const holding = all.find((pane) => pane.contains(from));
      if (holding) return holding === element;
      return all.at(-1) === element;
    },
    release() {
      panes.delete(element);
      element.removeEventListener("pointerdown", use, true);
      element.removeEventListener("focusin", use);
    },
  };
}
