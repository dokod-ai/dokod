/*
 * Responsive 3D spherical pointer gaze targeting.
 * Combines bloub's spherical projection with grok-bot-characters' immediate
 * pointer tracking sensitivity. Both are MIT, see NOTICE.
 */

import { clamp } from "./math";

/** Full spherical gaze range when tracking the user's cursor (degrees). */
export const YAW_MAX = 48;
export const PITCH_MAX = 36;
export const REST_PITCH = 4;

/**
 * Convert pointer delta relative to the avatar center into normalized `[-1, 1]`
 * with hyperbolic falloff so even nearby cursor motion triggers unmistakable eye tracking.
 */
export function normalizePointerDelta(
  dx: number,
  dy: number,
  avatarWidth: number,
): { readonly nx: number; readonly ny: number } {
  const dist = Math.hypot(dx, dy);
  if (dist < 0.5) return { nx: 0, ny: 0 };
  const reach = Math.max(avatarWidth * 2.2, 140);
  const mag = dist / (dist + reach * 0.42);
  return {
    nx: clamp((dx / dist) * mag, -1, 1),
    ny: clamp((dy / dist) * mag, -1, 1),
  };
}
