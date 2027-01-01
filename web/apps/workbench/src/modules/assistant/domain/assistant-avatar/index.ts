/*
 * Animated Assistant cat character domain module.
 * Public barrel kept lightweight and side-effect-free so Workbench shell navigation icons
 * only bundle the compact British Shorthair static SVG path and skin definitions.
 */

export {
  AVATAR_VIEWBOX_FULL,
  AVATAR_VIEWBOX_TIGHT,
  renderStaticAssistantSvgDataUrl,
  sampleStaticAssistantFrame,
} from "./staticCatSvg";
export {
  AVATAR_COLORS,
  AVATAR_COLOR_BY_ID,
  DEFAULT_AVATAR_COLOR,
  type AssistantAvatarColorId,
  type AssistantAvatarColorDef,
  type AssistantAvatarGradientStop,
} from "./skins";
export { hashCycleSeed } from "./math";
export { normalizePointerDelta } from "./gaze";
export type {
  AssistantAvatarAmbientCycleMode,
  AssistantAvatarStateId,
  AssistantWorkActivity,
} from "./states";
