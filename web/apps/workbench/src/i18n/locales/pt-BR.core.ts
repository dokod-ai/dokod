import { ptBRAgent } from "./pt-BR.agent";
import { ptBRAssistant } from "./pt-BR.assistant";
import { ptBRCommon } from "./pt-BR.common";
import { ptBRSettings } from "./pt-BR.settings";

export const ptBRCore = {
  common: ptBRCommon,
  agent: ptBRAgent,
  assistant: ptBRAssistant,
  settings: ptBRSettings,
} as const;
