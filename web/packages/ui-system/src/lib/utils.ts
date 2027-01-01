import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The .type-* classes set size and line height, so they
// must replace, and be replaced by, raw font-size and leading utilities.
const twMerge = extendTailwindMerge<"type-scale">({
  extend: {
    classGroups: {
      "type-scale": [
        {
          type: [
            "display",
            "subdisplay",
            "title",
            "lead",
            "body",
            "body-strong",
            "body-long",
            "small",
            "small-strong",
            "meta",
            "meta-strong",
            "mono",
            "mono-sm"
          ]
        }
      ]
    },
    conflictingClassGroups: {
      "type-scale": ["font-size", "leading"],
      "font-size": ["type-scale"]
    }
  }
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export {
  isImeKeyboardEvent,
  preventImeSubmit,
  type ImeKeyboardEventLike
} from "./ime";

/** A menu item is gone by the time the surface it opened closes, so its menu's trigger stands in for it. */
export function outliveMenu(control: HTMLElement): HTMLElement {
  const triggerId = control.closest('[role="menu"]')?.getAttribute("aria-labelledby");
  const trigger = triggerId ? document.getElementById(triggerId) : null;
  return trigger ? outliveMenu(trigger) : control;
}
