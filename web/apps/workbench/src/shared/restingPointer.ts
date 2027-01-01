import { useLayoutEffect, useState } from "react";

/** Less than this is a hand resting on the mouse, not pointing at something. */
const MOVE_PX = 3;

export interface RestingPointer {
  /** On pointer enter: whether the user's own move brought the pointer here. */
  entered(): boolean;
  /** On pointer move: true once, when the move makes an earlier enter count. */
  movedAfterEnter(): boolean;
}

function createRestingPointer() {
  let resting = false;
  let enterHeld = false;
  return {
    entered() {
      enterHeld = resting;
      return !resting;
    },
    movedAfterEnter() {
      if (resting || !enterHeld) return false;
      enterHeld = false;
      return true;
    },
    watch(): () => void {
      let start: { x: number; y: number } | null = null;
      const stop = () => {
        resting = false;
        window.removeEventListener("pointermove", follow, true);
      };
      const follow = ({ pointerType, clientX: x, clientY: y, movementX, movementY }: PointerEvent) => {
        if (pointerType === "touch") return;
        // Where the pointer rested: the first move may already end on what the user points at.
        start ??= { x: x - movementX, y: y - movementY };
        if (Math.hypot(x - start.x, y - start.y) >= MOVE_PX) stop();
      };
      resting = true;
      window.addEventListener("pointermove", follow, true);
      return stop;
    },
  };
}

/**
 * For content that shows something on hover: when a click brings it up under the pointer, the browser reports an
 * enter nobody made. Until the pointer moves after the component mounted, such an enter does not count.
 */
export function useRestingPointer(enabled = true): RestingPointer {
  const [pointer] = useState(createRestingPointer);
  // Before the browser paints, and with that reports the enter.
  useLayoutEffect(() => (enabled ? pointer.watch() : undefined), [enabled, pointer]);
  return pointer;
}
