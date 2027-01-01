import { ruAgent } from "./ru.agent";
import { ruAssistant } from "./ru.assistant";
import { ruCommon } from "./ru.common";
import { ruSettings } from "./ru.settings";

export const ruCore = {
  common: ruCommon,
  agent: ruAgent,
  assistant: ruAssistant,
  settings: ruSettings,
} as const;
