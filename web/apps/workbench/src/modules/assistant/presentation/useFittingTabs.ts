import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** What the "more" button takes before it was measured. */
const MORE_BUTTON_WIDTH = 72;
const TAB_GAP = 2;

export interface FittingTab {
  readonly id: string;
  /** Stays in the bar whatever its width: the active tab, and one being renamed. */
  readonly kept: boolean;
  /** Changes with anything that changes the tab's width. */
  readonly face: string;
}

/** The last result of a bar, for the same bar to start from when it is mounted again. */
export interface TabFit {
  readonly key: string;
  readonly barWidth: number;
  readonly widths: Map<string, number>;
  readonly hidden: readonly string[];
}

function tabsKey(tabs: readonly FittingTab[]): string {
  return tabs.map(tab => `${tab.id} ${tab.face}`).join("\n");
}

/** The tabs that do not fit: whole tabs stay from the left, and a kept one always does. */
export function overflowingTabs(
  tabs: readonly { readonly id: string; readonly kept: boolean; readonly width: number }[],
  available: number,
  moreWidth: number,
): readonly string[] {
  const widthOf = (some: typeof tabs) => some.reduce((sum, tab) => sum + tab.width + TAB_GAP, -TAB_GAP);
  if (widthOf(tabs) <= available) return [];
  let room = available - moreWidth - widthOf(tabs.filter(tab => tab.kept));
  let full = false;
  return tabs.flatMap(tab => {
    if (tab.kept) return [];
    room -= tab.width + TAB_GAP;
    full ||= room < 0;
    return full ? [tab.id] : [];
  });
}

/**
 * Which tabs of a bar to leave out because they would be cut off. Every tab is laid out once to learn its width,
 * before the browser paints; one left out, or shortened because only kept tabs are left, keeps the width it had.
 * A bar mounted again with the same tabs starts from `lastFitRef` and is measured only when its width changed.
 */
export function useFittingTabs({ tabs, barRef, tabsRef, moreRef, itemRefs, lastFitRef }: {
  readonly tabs: readonly FittingTab[];
  readonly barRef: RefObject<HTMLElement | null>;
  readonly tabsRef: RefObject<HTMLElement | null>;
  readonly moreRef: RefObject<HTMLElement | null>;
  readonly itemRefs: RefObject<Record<string, HTMLElement | null>>;
  /** Outlives the bar. */
  readonly lastFitRef: RefObject<TabFit | null>;
}): readonly string[] {
  const key = tabsKey(tabs);
  const [reused] = useState(() => lastFitRef.current?.key === key ? lastFitRef.current : null);
  const [hidden, setHidden] = useState<readonly string[]>(reused?.hidden ?? []);
  const widths = useRef(reused?.widths ?? new Map<string, number>());
  const fittedBarWidth = useRef(reused?.barWidth ?? 0);
  const latest = useRef(tabs);
  useLayoutEffect(() => {
    latest.current = tabs;
  });

  const fit = useCallback(() => {
    const bar = barRef.current;
    const list = tabsRef.current;
    if (!bar || !list || bar.clientWidth === 0) return;
    const shortened = list.hasAttribute("data-shortened");
    const known = new Map<string, number>();
    for (const { id, face } of latest.current) {
      const before = widths.current.get(face);
      const width = (shortened && before) || itemRefs.current[id]?.getBoundingClientRect().width || before;
      if (width) known.set(face, width);
    }
    widths.current = known;
    fittedBarWidth.current = bar.clientWidth;
    const measured = latest.current.map(({ id, kept, face }) => ({ id, kept, width: known.get(face) ?? 0 }));
    let next: readonly string[] = [];
    if (measured.every(tab => tab.width > 0)) {
      const gap = Number.parseFloat(getComputedStyle(bar).columnGap) || 0;
      const more = moreRef.current;
      let available = bar.clientWidth;
      for (const child of bar.children) {
        const width = child === list || child === more ? 0 : child.getBoundingClientRect().width;
        if (width > 0) available -= width + gap;
      }
      next = overflowingTabs(measured, available, (more?.getBoundingClientRect().width ?? MORE_BUTTON_WIDTH) + gap);
    }
    // A font still on its way changes the widths.
    lastFitRef.current = document.fonts?.status === "loading"
      ? null
      : { key: tabsKey(latest.current), barWidth: bar.clientWidth, widths: known, hidden: next };
    setHidden(current => current.join("\n") === next.join("\n") ? current : next);
  }, [barRef, tabsRef, moreRef, itemRefs, lastFitRef]);

  useLayoutEffect(() => {
    const stillFits = reused && lastFitRef.current === reused && reused.key === key && reused.hidden === hidden;
    if (!stillFits) fit();
  }, [fit, key, hidden, lastFitRef, reused]);

  const shown = tabs.length > 0;
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    // The first report comes with the mount, for a width that is already fitted.
    const observer = new ResizeObserver(() => {
      if (bar.clientWidth !== fittedBarWidth.current) fit();
    });
    observer.observe(bar);
    const refit = () => {
      widths.current.clear();
      fit();
    };
    document.fonts?.addEventListener("loadingdone", refit);
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener("loadingdone", refit);
    };
  }, [barRef, fit, shown]);

  return hidden;
}
