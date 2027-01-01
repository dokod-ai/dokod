import { useLayoutEffect, useState, type RefObject } from "react";
import { useSlidingIndicator } from "./useSlidingIndicator";

export function useSettingsNavigation<Key extends string>(
  activeKey: Key,
  layoutKey: string,
  tabRefs: RefObject<Partial<Record<Key, HTMLButtonElement | null>>>,
) {
  const indicator = useSlidingIndicator(activeKey, layoutKey);
  const [orientation, setOrientation] = useState<"horizontal" | "vertical">("vertical");

  useLayoutEffect(() => {
    const tab = tabRefs.current[activeKey];
    const list = tab?.parentElement;
    if (!tab || !list) return;

    let lastSize = -1;
    let lastDirection: string | undefined;
    const align = () => {
      const style = getComputedStyle(list);
      const horizontal = style.flexDirection === "row";
      const size = horizontal ? list.clientWidth : list.clientHeight;
      if (size === lastSize && style.flexDirection === lastDirection) return;
      lastSize = size;
      lastDirection = style.flexDirection;
      setOrientation(horizontal ? "horizontal" : "vertical");
      if (!size) return;
      // Native focus scrolling can leave a partially visible tab clipped.
      // Layout offsets stay stable while the enclosing dialog scales in.
      const start = horizontal ? tab.offsetLeft : tab.offsetTop;
      const end = start + (horizontal ? tab.offsetWidth : tab.offsetHeight);
      const before = parseFloat(horizontal ? style.scrollPaddingLeft : style.scrollPaddingTop) || 0;
      const after = parseFloat(horizontal ? style.scrollPaddingRight : style.scrollPaddingBottom) || 0;
      const axis = horizontal ? "scrollLeft" : "scrollTop";
      if (start - before < list[axis]) list[axis] = start - before;
      else if (end + after > list[axis] + size) list[axis] = end + after - size;
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(list);
    return () => observer.disconnect();
  }, [activeKey, layoutKey, tabRefs]);

  return { ...indicator, orientation };
}
