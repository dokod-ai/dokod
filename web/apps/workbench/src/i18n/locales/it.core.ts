import { itAgent } from "./it.agent";
import { itAssistant } from "./it.assistant";
import { itCommon } from "./it.common";
import { itSettings } from "./it.settings";

export const itCore = {
  common: itCommon,
  agent: itAgent,
  assistant: itAssistant,
  settings: itSettings,
} as const;
