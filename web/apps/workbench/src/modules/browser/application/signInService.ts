import type { BrowserSignInRequest } from "@dokod/sdk";
import { proxy } from "valtio/vanilla";

import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import type { IBrowserSignIns } from "../contract";

export interface BrowserSignInPort {
  signInRequest(id: string, signal: AbortSignal): Promise<BrowserSignInRequest>;
  answerSignInRequest(id: string, outcome: "imported" | "declined", signal: AbortSignal): Promise<BrowserSignInRequest>;
}

const message = (error: unknown) => errorMessage(error, t("workspaces.preview.cloudBrowser.actionFailed"));

export class BrowserSignInService implements IBrowserSignIns {
  readonly _serviceBrand = undefined;
  readonly store = proxy({
    requests: {} as Record<string, BrowserSignInRequest>,
    loadingIds: {} as Record<string, boolean>,
    loadErrors: {} as Record<string, string>,
    answeringIds: {} as Record<string, boolean>,
    answerErrors: {} as Record<string, string>,
  });
  readonly #port: BrowserSignInPort;
  readonly #lifetime = new AbortController();
  readonly #reads = new Map<string, Promise<void>>();
  readonly #readAgain = new Set<string>();

  constructor(port: BrowserSignInPort) {
    this.#port = port;
  }

  ensureRequest(id: string): void {
    if (!this.store.requests[id]) void this.refreshRequest(id);
  }

  refreshRequest(id: string): Promise<void> {
    if (!id || this.#lifetime.signal.aborted) return Promise.resolve();
    const reading = this.#reads.get(id);
    if (reading) {
      this.#readAgain.add(id);
      return reading;
    }
    const read = this.#read(id).finally(() => this.#reads.delete(id));
    this.#reads.set(id, read);
    return read;
  }

  async answer(id: string, outcome: "imported" | "declined"): Promise<boolean> {
    const { store } = this;
    const { signal } = this.#lifetime;
    if (!id || store.answeringIds[id] || signal.aborted) return false;
    store.answeringIds[id] = true;
    delete store.answerErrors[id];
    try {
      const request = await this.#port.answerSignInRequest(id, outcome, signal);
      if (!signal.aborted) store.requests[id] = request;
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      store.answerErrors[id] = message(error);
      // The answer may have arrived, or the request was settled elsewhere.
      await this.refreshRequest(id);
      const settled = Boolean(store.requests[id] && store.requests[id].state !== "pending");
      if (settled) delete store.answerErrors[id];
      return settled;
    } finally {
      delete store.answeringIds[id];
    }
  }

  dispose(): void {
    this.#lifetime.abort();
  }

  async #read(id: string): Promise<void> {
    const { store } = this;
    const { signal } = this.#lifetime;
    store.loadingIds[id] = true;
    do {
      this.#readAgain.delete(id);
      try {
        const request = await this.#port.signInRequest(id, signal);
        if (signal.aborted) return;
        // An answer that arrived meanwhile is newer.
        if (request.state !== "pending" || (store.requests[id]?.state ?? "pending") === "pending") store.requests[id] = request;
        delete store.loadErrors[id];
      } catch (error) {
        if (signal.aborted) return;
        store.loadErrors[id] = message(error);
      }
    } while (this.#readAgain.has(id));
    delete store.loadingIds[id];
  }
}
