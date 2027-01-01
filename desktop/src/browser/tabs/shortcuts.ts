import type { PanelKeyInput } from "../../voice-input/shortcut.ts";

export type BrowserTabShortcut =
  | "reload"
  | "reload-ignore-cache"
  | "back"
  | "forward"
  | "new-tab"
  | "reopen-closed-tab"
  | "close-tab"
  | "focus-address"
  | "next-tab"
  | "prev-tab";

function letterKey(input: Pick<PanelKeyInput, "key" | "code">): string {
  if (/^Key[A-Z]$/.test(input.code)) return input.code.slice(3).toLowerCase();
  return input.key.toLowerCase();
}

/**
 * Matches standard desktop browser shortcuts pressed while focus is inside an
 * embedded browser tab view. Intercepting them in `before-input-event` keeps
 * shortcuts like Cmd+R / Cmd+[ / Cmd+W scoped to the browser tab instead of
 * reloading or navigating the host workbench window.
 */
export function matchBrowserTabShortcut(
  input: PanelKeyInput,
  mac = process.platform === "darwin",
): BrowserTabShortcut | null {
  if (input.type !== "keyDown") return null;

  if (input.control && !input.meta && !input.alt && input.key === "Tab") {
    return input.shift ? "prev-tab" : "next-tab";
  }

  if (mac && input.meta && input.alt && !input.control && !input.shift) {
    if (input.key === "ArrowRight") return "next-tab";
    if (input.key === "ArrowLeft") return "prev-tab";
  }

  if (!mac && input.alt && !input.control && !input.meta && !input.shift) {
    if (input.key === "ArrowLeft") return "back";
    if (input.key === "ArrowRight") return "forward";
  }

  const primary = mac ? input.meta && !input.control : input.control && !input.meta;
  if (!primary || input.alt) return null;

  if (mac && !input.shift) {
    if (input.code === "BracketLeft" || input.key === "[") return "back";
    if (input.code === "BracketRight" || input.key === "]") return "forward";
  }

  const key = letterKey(input);
  if (key === "r") return input.shift ? "reload-ignore-cache" : "reload";
  if (key === "t") return input.shift ? "reopen-closed-tab" : "new-tab";
  if (input.shift) return null;
  if (key === "w") return "close-tab";
  if (key === "l") return "focus-address";
  return null;
}
