import { useCallback, useState } from "react";

/** Let the dialog paint before mounting uncached messages or marking the progress as seen. */
export function useMatterEntrance(open: boolean) {
  const [ready, setReady] = useState(false);
  const ref = useCallback((node: HTMLDivElement | null) => {
    if (!node || !open) return;
    let cancelled = false;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const transitions = node.closest('[data-slot="dialog-content"]')?.getAnimations() ?? [];
        void Promise.allSettled(transitions.map((animation) => animation.finished)).then(() => {
          if (!cancelled) setReady(true);
        });
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      setReady(false);
    };
  }, [open]);
  return { ref, ready };
}
