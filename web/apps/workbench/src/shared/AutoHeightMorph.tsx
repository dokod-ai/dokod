import { useEffect, useRef, type ReactNode } from "react";

/**
 * Smoothly interpolates container height via Web Animations API whenever its
 * content resizes (e.g., modal step switches or conditional form fields).
 * Skips initial paint and honors `prefers-reduced-motion: reduce`.
 */
export function AutoHeightMorph({
  children,
  className,
  innerClassName,
  durationMs = 220,
}: {
  children: ReactNode;
  className?: string;
  innerClassName?: string;
  durationMs?: number;
}) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner || typeof ResizeObserver === "undefined") return;

    let lastHeight: number | null = null;
    let activeAnim: Animation | null = null;

    const observer = new ResizeObserver(() => {
      const nextHeight = inner.getBoundingClientRect().height;
      if (nextHeight <= 0) return;

      if (lastHeight === null) {
        lastHeight = nextHeight;
        return;
      }

      if (Math.abs(nextHeight - lastHeight) < 3) {
        lastHeight = nextHeight;
        return;
      }

      const prefersReduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

      if (prefersReduced) {
        lastHeight = nextHeight;
        return;
      }

      // Start from the live interpolated height if an animation is already running.
      const startHeight = activeAnim
        ? outer.getBoundingClientRect().height
        : lastHeight;
      activeAnim?.cancel();
      activeAnim = null;

      lastHeight = nextHeight;
      if (Math.abs(nextHeight - startHeight) < 3) return;

      const anim = outer.animate(
        [
          { height: `${startHeight}px`, overflow: "hidden" },
          { height: `${nextHeight}px`, overflow: "hidden" },
        ],
        {
          duration: durationMs,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        },
      );
      activeAnim = anim;
      anim.onfinish = () => {
        if (activeAnim === anim) activeAnim = null;
      };
      anim.oncancel = () => {
        if (activeAnim === anim) activeAnim = null;
      };
    });

    observer.observe(inner);
    return () => {
      observer.disconnect();
      activeAnim?.cancel();
      activeAnim = null;
    };
  }, [durationMs]);

  return (
    <div ref={outerRef} className={className}>
      <div ref={innerRef} className={innerClassName}>
        {children}
      </div>
    </div>
  );
}
