const OVERFLOW_TOLERANCE_PX = 1;
const VIEWPORT_PADDING_PX = 8;
const TOOLTIP_GAP_PX = 6;

export interface RemoteTabTooltipHandle {
  set(text: string): void;
  hide(): void;
  dispose(): void;
}

function isOverflowing(target: HTMLElement): boolean {
  return (
    target.scrollWidth > target.clientWidth + OVERFLOW_TOLERANCE_PX ||
    target.scrollHeight > target.clientHeight + OVERFLOW_TOLERANCE_PX
  );
}

/**
 * Lightweight floating pill tooltip for framework-free DOM controls in `@dokod/remote-tab`.
 * Matches the workbench pill tokens without using native browser `title` boxes.
 */
export function attachTooltip(
  target: HTMLElement,
  options: { readonly overflowOnly?: boolean } = {},
): RemoteTabTooltipHandle {
  let label = "";
  let open = false;
  let tip: HTMLDivElement | undefined;

  if (typeof target.addEventListener !== "function") {
    return { set(text) { label = text; }, hide() {}, dispose() {} };
  }

  const ensureTip = (): HTMLDivElement | undefined => {
    if (tip) return tip;
    if (typeof document === "undefined" || !document.body) return undefined;
    tip = document.createElement("div");
    tip.className = "remote-tab-tooltip";
    tip.setAttribute("role", "tooltip");
    tip.hidden = true;
    document.body.append(tip);
    return tip;
  };

  const position = (el: HTMLDivElement) => {
    const rect = target.getBoundingClientRect();
    const tipRect = el.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    const idealLeft = rect.left + rect.width / 2 - tipRect.width / 2;
    const maxLeft = Math.max(VIEWPORT_PADDING_PX, viewportWidth - tipRect.width - VIEWPORT_PADDING_PX);
    const left = Math.min(maxLeft, Math.max(VIEWPORT_PADDING_PX, idealLeft));
    let top = rect.top - tipRect.height - TOOLTIP_GAP_PX;
    if (top < VIEWPORT_PADDING_PX && rect.bottom + TOOLTIP_GAP_PX + tipRect.height <= viewportHeight - VIEWPORT_PADDING_PX) {
      top = rect.bottom + TOOLTIP_GAP_PX;
    }
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(Math.max(VIEWPORT_PADDING_PX, top))}px`;
  };

  const hide = () => {
    if (!open) return;
    open = false;
    delete target.dataset.tooltipOpen;
    if (tip) tip.hidden = true;
  };

  const show = () => {
    if (!label) return;
    if (options.overflowOnly && !isOverflowing(target)) return;
    const el = ensureTip();
    if (!el) return;
    el.textContent = label;
    el.hidden = false;
    open = true;
    target.dataset.tooltipOpen = "true";
    position(el);
  };

  const onPointerEnter = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    show();
  };
  const onFocus = () => {
    if (typeof target.matches === "function" && target.matches(":focus-visible")) show();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") hide();
  };

  target.addEventListener("pointerenter", onPointerEnter);
  target.addEventListener("pointerleave", hide);
  target.addEventListener("pointerdown", hide);
  target.addEventListener("focus", onFocus);
  target.addEventListener("blur", hide);
  target.addEventListener("keydown", onKeyDown);

  return {
    set(text: string) {
      label = text;
      if (!text) {
        hide();
      } else if (open && tip) {
        if (options.overflowOnly && !isOverflowing(target)) {
          hide();
          return;
        }
        tip.textContent = text;
        position(tip);
      }
    },
    hide,
    dispose() {
      hide();
      target.removeEventListener("pointerenter", onPointerEnter);
      target.removeEventListener("pointerleave", hide);
      target.removeEventListener("pointerdown", hide);
      target.removeEventListener("focus", onFocus);
      target.removeEventListener("blur", hide);
      target.removeEventListener("keydown", onKeyDown);
      tip?.remove();
      tip = undefined;
    },
  };
}
