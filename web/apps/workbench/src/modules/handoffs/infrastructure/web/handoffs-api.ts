import type { DokodClient } from "@dokod/sdk";
import type { HandoffsApiPort } from "../../ports/handoffs";

export function createHandoffsApi(api: DokodClient["assistant"]): HandoffsApiPort & { readonly _serviceBrand: undefined } {
  return {
    _serviceBrand: undefined,
    listSnapshot: api.workSnapshot,
    get: async (id, signal) => (await api.workDetail(id, signal)) ?? null,
    locate: api.locateWorkMessage,
  };
}
