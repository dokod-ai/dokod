import { koAgent } from "./ko.agent";
import { koAssistant } from "./ko.assistant";
import { koCommon } from "./ko.common";
import { koSettings } from "./ko.settings";

export const koCore = {
  common: koCommon,
  agent: koAgent,
  assistant: koAssistant,
  settings: koSettings,
} as const;
