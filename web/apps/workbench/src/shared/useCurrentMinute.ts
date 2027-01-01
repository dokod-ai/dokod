import { useState } from "react";
import { useVisibleInterval } from "./useVisibleInterval";
import { usePaneVisibility } from "./useVisibleSnapshot";

const MINUTE = 60_000;

/** The start of the current minute; while `enabled` and on show, its reader redraws as minutes pass. */
export function useCurrentMinute(enabled: boolean): number {
  const [, redraw] = useState(0);
  const minute = Math.floor(Date.now() / MINUTE) * MINUTE;
  useVisibleInterval(() => redraw(Math.floor(Date.now() / MINUTE)), MINUTE, { enabled: usePaneVisibility() && enabled });
  return minute;
}
