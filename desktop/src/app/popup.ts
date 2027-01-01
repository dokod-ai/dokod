import { opensExternally } from "./navigation.ts";

export type WindowOpenDecision =
  | { readonly action: "external"; readonly url: string }
  | { readonly action: "deny" };

/**
 * The shell never creates a window for a page's `window.open`. Web links go to
 * the system browser, and everything else — including `about:blank` handles —
 * is refused.
 */
export function decideWindowOpen(target: string): WindowOpenDecision {
  if (opensExternally(target)) return { action: "external", url: target };
  return { action: "deny" };
}
