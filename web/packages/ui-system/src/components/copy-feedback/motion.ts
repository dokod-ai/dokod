/** Environments without the Web Animations API (tests, old engines) skip motion. */
export function canAnimate(element: Element): boolean {
  return typeof element.animate === "function";
}

export function prefersReducedMotion(): boolean {
  return (
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
  );
}
