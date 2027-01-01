import { zhTWAgent } from "./zh-TW.agent";
import { zhTWAssistant } from "./zh-TW.assistant";
import { zhTWCommon } from "./zh-TW.common";
import { zhTWSettings } from "./zh-TW.settings";

export const zhTWCore = {
  common: zhTWCommon,
  agent: zhTWAgent,
  assistant: zhTWAssistant,
  settings: zhTWSettings,
} as const;
