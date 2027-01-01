import { jaAgent } from "./ja.agent";
import { jaAssistant } from "./ja.assistant";
import { jaCommon } from "./ja.common";
import { jaSettings } from "./ja.settings";

export const jaCore = {
  common: jaCommon,
  agent: jaAgent,
  assistant: jaAssistant,
  settings: jaSettings,
} as const;
