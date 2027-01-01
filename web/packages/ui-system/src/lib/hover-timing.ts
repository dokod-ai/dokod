import type { CSSProperties } from "react";

/** How long a pointer rests on a trigger before the layer it opens appears. */
export const HOVER_OPEN_DELAY_MS = 150;
/** How long that layer takes to come in. */
export const HOVER_OPEN_DURATION_MS = 100;
/** For a popover or menu that opens on hover: its entrance takes `HOVER_OPEN_DURATION_MS`. */
export const HOVER_OPEN_STYLE = {
  "--dropdown-open-dur": `${HOVER_OPEN_DURATION_MS}ms`,
} as CSSProperties;
