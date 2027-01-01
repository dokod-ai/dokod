/** Turn one slide per vertical wheel gesture, preserving scrolling of zoomed pages. */
export function installPresentationWheelNavigation(
  viewport: HTMLElement,
  turnPage: (direction: -1 | 1) => void
): () => void {
  let lastTime = -Infinity;
  let total = 0;
  let consumed = false;
  const onWheel = (event: WheelEvent) => {
    if (
      event.ctrlKey ||
      event.metaKey ||
      Math.abs(event.deltaX) >= Math.abs(event.deltaY)
    )
      return;
    if (event.timeStamp - lastTime > 180) {
      total = 0;
      consumed = false;
    }
    lastTime = event.timeStamp;
    const direction = event.deltaY > 0 ? 1 : -1;
    const canScroll =
      direction > 0
        ? viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 2
        : viewport.scrollTop > 2;
    if (canScroll) {
      consumed = true;
      return;
    }
    event.preventDefault();
    if (consumed) return;
    const delta =
      event.deltaY *
      (event.deltaMode === 1
        ? 16
        : event.deltaMode === 2
          ? viewport.clientHeight
          : 1);
    if (Math.sign(total) !== Math.sign(delta)) total = 0;
    total += delta;
    if (Math.abs(total) < 60) return;
    consumed = true;
    turnPage(direction);
  };
  viewport.addEventListener("wheel", onWheel, { passive: false });
  return () => viewport.removeEventListener("wheel", onWheel);
}
