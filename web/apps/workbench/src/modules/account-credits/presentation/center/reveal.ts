import { useLayoutEffect, useRef } from "react";
import { usePrefersReducedMotion } from "@dokod/ui-system/motion";

export function useReveal(signature: string) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const viewport = node.parentElement!;
    viewport.scrollLeft = viewport.scrollWidth - viewport.clientWidth;
    if (reduced || !signature) return;
    const targets = node.querySelectorAll<HTMLElement>("[data-reveal]");
    const animations = Array.from(targets, target => {
      const right = Math.max(0, node.clientWidth - viewport.clientWidth - viewport.scrollLeft);
      const clip = (px: number) => `inset(-4px ${px}px -4px -4px)`;
      const animation = target.animate(
        [{ clipPath: clip(right + viewport.clientWidth) }, { clipPath: clip(right) }],
        { duration: 1500, easing: "linear" },
      );
      animation.pause();
      return animation;
    });
    let visible = false;
    const sync = () => {
      for (const animation of animations) {
        if (animation.playState === "finished") continue;
        if (visible && !document.hidden) animation.play();
        else animation.pause();
      }
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= .33;
      sync();
    }, { threshold: .33 });
    observer.observe(viewport);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      animations.forEach(animation => animation.cancel());
    };
  }, [signature, reduced]);
  return ref;
}
