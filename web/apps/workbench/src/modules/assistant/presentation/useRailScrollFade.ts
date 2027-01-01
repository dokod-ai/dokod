import { useCallback, useLayoutEffect, useRef } from "react";
import {
  isSplitTransitionActive,
  subscribeSplitTransitionEnd,
} from "../../../shared/splitTransition";

interface ScrollFadeCache {
  scrollHeight: number;
  clientHeight: number;
  fadeBottom: boolean;
  bottomSize: string;
  bottomClear: string;
}

const scrollFadeCache = new WeakMap<HTMLElement, ScrollFadeCache>();

export function syncVerticalScrollFade(
  node: HTMLElement | null,
  options?: { readonly measureDimensions?: boolean },
): void {
  if (!node) return;
  const measureDimensions = options?.measureDimensions !== false;
  let cache = scrollFadeCache.get(node);
  if (!cache || measureDimensions) {
    const clientHeight = node.clientHeight;
    const scrollHeight = node.scrollHeight;
    if (!cache) {
      cache = {
        scrollHeight,
        clientHeight,
        fadeBottom: node.dataset.fadeBottom === "true",
        bottomSize: node.style.getPropertyValue("--rail-scroll-fade-bottom"),
        bottomClear: node.style.getPropertyValue("--rail-scroll-fade-bottom-clear"),
      };
      scrollFadeCache.set(node, cache);
    } else {
      cache.scrollHeight = scrollHeight;
      cache.clientHeight = clientHeight;
    }
  }

  const topOffset = Math.max(0, node.scrollTop);
  const clientHeight = cache.clientHeight;
  const bottomRemaining = Math.max(0, cache.scrollHeight - topOffset - clientHeight);
  const hasBottom = bottomRemaining > 1;

  if (hasBottom) {
    const bottomProgress = Math.min(1, bottomRemaining / 64);
    const maxBottomSize = Math.min(84, Math.max(48, Math.floor(clientHeight * 0.35)));
    const bottomSize = `${Math.round(maxBottomSize * bottomProgress)}px`;
    const bottomClear = `${Math.min(Math.round(maxBottomSize * bottomProgress), Math.round(14 * bottomProgress))}px`;
    if (!cache.fadeBottom) {
      cache.fadeBottom = true;
      node.dataset.fadeBottom = "true";
    }
    if (cache.bottomSize !== bottomSize) {
      cache.bottomSize = bottomSize;
      node.style.setProperty("--rail-scroll-fade-bottom", bottomSize);
    }
    if (cache.bottomClear !== bottomClear) {
      cache.bottomClear = bottomClear;
      node.style.setProperty("--rail-scroll-fade-bottom-clear", bottomClear);
    }
  } else {
    if (cache.fadeBottom) {
      cache.fadeBottom = false;
      delete node.dataset.fadeBottom;
    }
    if (cache.bottomSize !== "") {
      cache.bottomSize = "";
      node.style.removeProperty("--rail-scroll-fade-bottom");
    }
    if (cache.bottomClear !== "") {
      cache.bottomClear = "";
      node.style.removeProperty("--rail-scroll-fade-bottom-clear");
    }
  }
}

export function useRailScrollFade<T extends HTMLElement = HTMLDivElement>(
  layoutKey: string,
  externalRef?: { current: T | null },
) {
  const internalRef = useRef<T | null>(null);
  const targetRef = externalRef ?? internalRef;
  const rafRef = useRef<number | null>(null);

  const sync = useCallback(
    (target?: T | null) => {
      const node = target ?? targetRef.current;
      if (!node) return;
      if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
        syncVerticalScrollFade(node, { measureDimensions: true });
        return;
      }
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        syncVerticalScrollFade(target ?? targetRef.current, { measureDimensions: true });
      });
    },
    [targetRef],
  );

  const scrollRafRef = useRef<number | null>(null);
  const scrollTargetRef = useRef<T | null>(null);

  const syncOnScroll = useCallback(
    (target?: T | null) => {
      scrollTargetRef.current = target ?? targetRef.current;
      if (scrollRafRef.current !== null) return;
      scrollRafRef.current = window.requestAnimationFrame(() => {
        scrollRafRef.current = null;
        syncVerticalScrollFade(scrollTargetRef.current ?? targetRef.current, {
          measureDimensions: false,
        });
      });
    },
    [targetRef],
  );

  useLayoutEffect(
    () => () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    },
    [],
  );

  const setRef = useCallback(
    (node: T | null) => {
      targetRef.current = node;
      if (node) sync(node);
    },
    [sync, targetRef],
  );

  useLayoutEffect(() => {
    const node = targetRef.current;
    if (!node) return;
    sync(node);
    let pendingAfterSplit = false;
    // ResizeObserver fires right after layout while geometry is clean, avoiding
    // forced synchronous reflows inside onScroll or CSS transitions.
    const observer = new ResizeObserver(() => {
      if (isSplitTransitionActive()) {
        pendingAfterSplit = true;
        return;
      }
      syncVerticalScrollFade(node, { measureDimensions: true });
    });
    observer.observe(node);
    for (const child of Array.from(node.children)) {
      observer.observe(child);
    }
    const unsubscribeSplit = subscribeSplitTransitionEnd(() => {
      if (!pendingAfterSplit) return;
      pendingAfterSplit = false;
      sync(node);
    });
    return () => {
      unsubscribeSplit();
      observer.disconnect();
      if (rafRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [layoutKey, sync, targetRef]);

  return { ref: setRef, sync, syncOnScroll };
}
