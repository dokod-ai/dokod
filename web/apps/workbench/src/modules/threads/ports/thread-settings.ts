import type { MoveExecutionRequest, ThreadSettingsValues, SettingsThread, SettingsModelChoice, SettingsSource } from "../domain/thread-settings";

export class InvalidSettingsResponse extends Error {}

export type ThreadSettingsChange = Partial<ThreadSettingsValues> & { readonly agentKey?: string };

export interface ThreadSettingsPort {
  getThread(threadId: string, signal: AbortSignal): Promise<SettingsThread>;
  peekModelCatalogs?(target: Pick<SettingsThread, "agentComputerId" | "agentKey">): readonly (SettingsSource & {
    readonly models: readonly SettingsModelChoice[];
  })[];
  listSources(target: Pick<SettingsThread, "agentComputerId" | "agentKey">, signal: AbortSignal, forceRefresh?: boolean): Promise<SettingsSource[]>;
  listModels(target: Pick<SettingsThread, "agentComputerId" | "agentKey">, modelSourceId: string, signal: AbortSignal, forceRefresh?: boolean): Promise<SettingsModelChoice[]>;
  save(threadId: string, values: ThreadSettingsChange, signal: AbortSignal): Promise<SettingsThread>;
  moveExecution(threadId: string, target: MoveExecutionRequest & Partial<ThreadSettingsValues>, signal: AbortSignal): Promise<SettingsThread>;
}
