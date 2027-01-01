import { zhCNAgent } from "./zh-CN.agent";
import { zhCNAssistant } from "./zh-CN.assistant";
import { zhCNCommon } from "./zh-CN.common";
import { zhCNSettings } from "./zh-CN.settings";

export const zhCNCore = {
  common: zhCNCommon,
  agent: zhCNAgent,
  assistant: zhCNAssistant,
  settings: zhCNSettings,
} as const;
