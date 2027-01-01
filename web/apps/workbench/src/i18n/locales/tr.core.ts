import { trAgent } from "./tr.agent";
import { trAssistant } from "./tr.assistant";
import { trCommon } from "./tr.common";
import { trSettings } from "./tr.settings";

export const trCore = {
  common: trCommon,
  agent: trAgent,
  assistant: trAssistant,
  settings: trSettings,
} as const;
