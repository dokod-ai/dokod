import type { Terminal } from "@xterm/xterm";
import { isSafeAuthHttpUrl } from "./openAuthUrl.ts";

/**
 * Hands http(s) hyperlinks clicked in a terminal to `onOpen`. Selecting the
 * address or right-clicking it to copy also ends with a mouse-up on the link,
 * so only a plain primary click counts.
 */
export function handleTerminalLinks(view: Terminal, onOpen: (url: string) => void): void {
  view.options.linkHandler = {
    activate(event, url) {
      if (event.button !== 0 || view.hasSelection() || !isSafeAuthHttpUrl(url)) return;
      onOpen(url.trim());
    },
  };
}

/**
 * Opens the address in one step. xterm's own handler opens a blank window and
 * fills in the address afterwards, which the desktop shell refuses.
 */
export function openTerminalLink(url: string): void {
  window.open(url, "_blank", "noopener,noreferrer");
}
