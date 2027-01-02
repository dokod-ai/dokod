import type { DesktopBrowserTabSummary } from "../contract.ts";
import { stripTabKey } from "./stripTabOrder.ts";

export const isMacKeyboard = (): boolean =>
  typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);

export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** The hidden field where the picture of a cloud page takes its keys. */
export const isCloudPageKeyboard = (target: EventTarget | null): boolean =>
  target instanceof Element && target.matches(".remote-tab-keyboard");

/** 1 for the keys of the next tab, -1 for the previous one, else 0. The desktop client knows the same keys inside a page. */
export function tabStepOf(
  { ctrlKey, metaKey, altKey, shiftKey, code }: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "code">,
): 1 | -1 | 0 {
  if (ctrlKey && !metaKey && !altKey && code === "Tab") return shiftKey ? -1 : 1;
  if (isMacKeyboard() && metaKey && altKey && !ctrlKey && !shiftKey) {
    if (code === "ArrowRight") return 1;
    if (code === "ArrowLeft") return -1;
  }
  return 0;
}

/** The tab next to `tabId` in the strip, around its ends. */
export function tabInStep(
  tabs: readonly DesktopBrowserTabSummary[],
  tabId: string | undefined,
  step: 1 | -1,
): DesktopBrowserTabSummary | undefined {
  const index = Math.max(0, tabs.findIndex((tab) => tab.tabId === tabId));
  return tabs[(index + step + tabs.length) % tabs.length];
}

let awaitingFocus = "";

/** Has the panel of a tab take the keyboard once it shows that tab, so that the next press goes on from there. */
export function focusPanelOf(tab: DesktopBrowserTabSummary): void {
  awaitingFocus = stripTabKey(tab);
}

/**
 * Gives the keyboard to the `panel` that now shows `tab`, once, unless the user went elsewhere meanwhile.
 * `leftField` has the cursor for a tab that is no longer on screen.
 */
export function takePanelFocus(
  tab: DesktopBrowserTabSummary,
  panel: HTMLElement | null,
  leftField?: HTMLElement | null,
): void {
  if (awaitingFocus !== stripTabKey(tab)) return;
  awaitingFocus = "";
  const focused = document.activeElement;
  // Such as the address, which an empty tab puts the cursor in by itself.
  if (focused !== leftField && isEditableKeyboardTarget(focused) && !isCloudPageKeyboard(focused)) return;
  if (!focused || focused === document.body || panel?.contains(focused)) panel?.focus({ preventScroll: true });
}
