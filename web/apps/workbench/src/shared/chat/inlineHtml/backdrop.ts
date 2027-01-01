import { useEffect, useState, type RefObject } from "react";
import type { InlineHtmlBackdrop } from "@dokod/html-preview";

/**
 * Whether the reply around an inline HTML embed paints a bubble or leaves the
 * chat canvas showing. The stylesheet rule that paints the bubble declares it
 * in `--inline-html-backdrop`; the attributes watched here are the ones that
 * switch those rules while an embed stays mounted.
 */
export function useInlineHtmlBackdrop(
  containerRef: RefObject<HTMLElement | null>,
): Exclude<InlineHtmlBackdrop, "card"> {
  const [backdrop, setBackdrop] = useState<Exclude<InlineHtmlBackdrop, "card">>("canvas");
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const read = () => {
      const value = getComputedStyle(container).getPropertyValue("--inline-html-backdrop").trim();
      setBackdrop(value === "bubble" ? "bubble" : "canvas");
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-assistant-message-style"],
    });
    const row = container.closest(".chat-row");
    if (row) observer.observe(row, { attributes: true, attributeFilter: ["data-narration"] });
    return () => observer.disconnect();
  }, [containerRef]);
  return backdrop;
}
