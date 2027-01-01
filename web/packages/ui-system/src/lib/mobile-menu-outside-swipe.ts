/** Only the foremost lightweight menu may consume an outside swipe. Nested
 * floating controls and editors keep their own interaction and draft state.
 */
const menus: HTMLElement[] = [];
export function bindMobileMenuOutsideSwipe(
  element: HTMLElement,
  dismiss: () => void
): () => void {
  menus.push(element);
  const doc = element.ownerDocument;
  let origin: { x: number; y: number } | null = null;
  const start = (event: TouchEvent) => {
    origin = null;
    const target = event.target instanceof Element ? event.target : null;
    if (
      menus.at(-1) !== element ||
      event.touches.length !== 1 ||
      !target ||
      element.contains(target)
    )
      return;
    // A nested portal can sit outside the parent's DOM subtree.
    const outsideLayer = target.closest(
      '[role="dialog"], [role="alertdialog"], [role="menu"], [data-slot="popover-content"]'
    );
    if (outsideLayer && !outsideLayer.contains(element)) return;
    if (element.querySelector('textarea, [contenteditable="true"]')) return;
    const touch = event.touches[0]!;
    origin = { x: touch.clientX, y: touch.clientY };
  };
  const move = (event: TouchEvent) => {
    if (event.touches.length !== 1) {
      origin = null;
      return;
    }
    if (!origin || menus.at(-1) !== element) return;
    const touch = event.touches[0]!;
    if (Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) < 10)
      return;
    origin = null;
    dismiss();
  };
  const end = () => {
    origin = null;
  };
  doc.addEventListener("touchstart", start, { passive: true, capture: true });
  doc.addEventListener("touchmove", move, { passive: true, capture: true });
  doc.addEventListener("touchend", end, true);
  doc.addEventListener("touchcancel", end, true);
  return () => {
    menus.splice(menus.indexOf(element), 1);
    doc.removeEventListener("touchstart", start, true);
    doc.removeEventListener("touchmove", move, true);
    doc.removeEventListener("touchend", end, true);
    doc.removeEventListener("touchcancel", end, true);
  };
}
