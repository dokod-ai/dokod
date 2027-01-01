import { useEffect, useRef, useState, type RefObject } from "react";
import { findInlineHtmlScrollParent } from "./inlineHtml/inlineHtmlScroll";

export interface ViewportRangeOptions {
  readonly rootMargin: string;
  readonly enabled?: boolean;
  readonly defaultInView?: boolean;
  readonly resetKey?: string | null;
}

/**
 * Bidirectionally tracks whether `ref` is within `rootMargin` of its scroll
 * container's viewport (`false -> true` when entering range and `true -> false`
 * when leaving). Disconnects its observer while `enabled` is false so inactive
 * tabs and Keep-Alive background sessions hold no active observers, and ignores
 * stale callbacks from previously disconnected observers.
 */
export function useViewportRange(
  ref: RefObject<HTMLElement | null>,
  options: ViewportRangeOptions,
): boolean {
  const { rootMargin, enabled = true, defaultInView = false, resetKey } = options;
  const [inRange, setInRange] = useState(defaultInView);
  const prevResetKeyRef = useRef(resetKey);

  useEffect(() => {
    const resetChanged = prevResetKeyRef.current !== resetKey;
    prevResetKeyRef.current = resetKey;
    if (resetChanged) {
      setInRange(defaultInView);
    }
    if (!enabled) {
      if (!defaultInView) setInRange(false);
      return undefined;
    }
    const element = ref.current;
    if (!element) return undefined;
    if (typeof IntersectionObserver !== "function") {
      setInRange(true);
      return undefined;
    }
    let active = true;
    const root =
      element.closest(".chat-viewport") ?? findInlineHtmlScrollParent(element);
    const observer = new IntersectionObserver(
      (entries) => {
        if (!active) return;
        const latest = entries[entries.length - 1];
        if (latest) {
          setInRange(latest.isIntersecting);
        }
      },
      { root, rootMargin },
    );
    observer.observe(element);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [defaultInView, enabled, ref, resetKey, rootMargin]);

  return enabled ? inRange : false;
}
