import { frAgent } from "./fr.agent";
import { frAssistant } from "./fr.assistant";
import { frCommon } from "./fr.common";
import { frSettings } from "./fr.settings";

export const frCore = {
  common: frCommon,
  agent: frAgent,
  assistant: frAssistant,
  settings: frSettings,
} as const;
