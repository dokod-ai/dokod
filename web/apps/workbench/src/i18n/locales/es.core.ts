import { esAgent } from "./es.agent";
import { esAssistant } from "./es.assistant";
import { esCommon } from "./es.common";
import { esSettings } from "./es.settings";

export const esCore = {
  common: esCommon,
  agent: esAgent,
  assistant: esAssistant,
  settings: esSettings,
} as const;
