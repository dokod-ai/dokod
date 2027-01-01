// The icon-only copy state's plain cross-fade: the outgoing glyph fades and
// shrinks a touch, the incoming one fades in with a short ease-out. Nothing
// blurs or bounces.

const OUT_MS = 100;
const IN_MS = 150;
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

export function playIconSwap(
  outgoing: HTMLElement,
  incoming: HTMLElement
): readonly Animation[] {
  const outgoingAnimation = outgoing.animate(
    [
      { opacity: 1, transform: "none" },
      { opacity: 0, transform: "scale(0.86)" }
    ],
    { duration: OUT_MS, easing: EASE_OUT }
  );
  const incomingAnimation = incoming.animate(
    [
      { opacity: 0, transform: "scale(0.86)" },
      { opacity: 1, transform: "none" }
    ],
    { duration: IN_MS, easing: EASE_OUT }
  );
  return [outgoingAnimation, incomingAnimation];
}
