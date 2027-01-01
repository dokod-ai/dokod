import { deAgent } from "./de.agent";
import { deAssistant } from "./de.assistant";
import { deCommon } from "./de.common";
import { deSettings } from "./de.settings";

export const deCore = {
  common: deCommon,
  agent: deAgent,
  assistant: deAssistant,
  settings: deSettings,
} as const;
