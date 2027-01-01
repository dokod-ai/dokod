import type { DokodTransport } from "../transport/client.js";
import type { ModelSource, ModelSourceWrite } from "./management-models.js";

export function modelSourceOperations({ api }: DokodTransport<"agentManage">) {
  return {
    listModelSources: async (signal: AbortSignal) =>
      (await api.listModelSources<{ modelSources?: ModelSource[] }>(signal))
        .modelSources ?? [],
    saveModelSource: (input: ModelSourceWrite, signal: AbortSignal) =>
      api.putModelSource<ModelSource>(signal, { path: { modelSourceId: input.modelSourceId }, body: input }),
    deleteModelSource: async (id: string, signal: AbortSignal) => {
      await api.deleteModelSource(signal, { path: { modelSourceId: id } });
    },
  };
}
