import { enAgent } from "./en.agent";
import { enAssistant } from "./en.assistant";
import { enCommon } from "./en.common";
import { enSettings } from "./en.settings";

export const enCore = {
  common: enCommon,
  agent: enAgent,
  assistant: enAssistant,
  settings: enSettings,
} as const;
