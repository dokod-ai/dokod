import {
  DokodRequestError,
  type AssistantComputerPreference,
  type DokodClient,
} from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import { errorMessage } from "../../../shared/errors";

export class ComputerPreferenceService {
  declare readonly _serviceBrand: undefined;
  private readonly lifetime = new AbortController();
  private readonly state = proxy({
    saved: null as AssistantComputerPreference | null,
    busy: false,
    refreshing: false,
    error: "",
  });
  readonly store = this.state;
  private refreshPending: Promise<void> | null = null;
  private refreshSilent = false;
  private saveGeneration = 0;

  constructor(
    private readonly api: Pick<DokodClient["assistant"], "computerPreference" | "saveComputerPreference">,
  ) {}

  refresh(options?: { readonly silent?: boolean; readonly load?: Promise<AssistantComputerPreference> }): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    const silent = options?.silent === true;
    if (this.refreshPending) {
      if (!silent) {
        this.refreshSilent = false;
        this.state.error = "";
      }
      return this.refreshPending;
    }
    if (this.state.busy) return Promise.resolve();
    const generation = this.saveGeneration;
    const markBusy = !silent || !this.state.saved;
    this.refreshSilent = silent;
    this.state.refreshing = true;
    if (markBusy) this.state.busy = true;
    if (!silent) this.state.error = "";
    const run = (options?.load ?? this.api.computerPreference(this.lifetime.signal))
      .then((saved) => {
        if (!this.lifetime.signal.aborted && this.saveGeneration === generation) {
          this.state.saved = saved;
          this.state.error = "";
        }
      })
      .catch((error) => {
        if (!this.lifetime.signal.aborted && !this.refreshSilent && this.saveGeneration === generation) {
          this.state.error = errorMessage(error);
        }
      })
      .finally(() => {
        if (this.refreshPending === run) {
          this.refreshPending = null;
          this.refreshSilent = false;
          this.state.refreshing = false;
        }
        if (markBusy && !this.lifetime.signal.aborted && this.saveGeneration === generation) {
          this.state.busy = false;
        }
      });
    this.refreshPending = run;
    return run;
  }

  async save(note: string): Promise<boolean> {
    const signal = this.lifetime.signal;
    if (this.state.busy || signal.aborted) return false;
    this.saveGeneration += 1;
    this.state.busy = true;
    this.state.error = "";
    try {
      this.state.saved = await this.api.saveComputerPreference({ note }, signal);
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      if (error instanceof DokodRequestError && error.uncertain) {
        try {
          const saved = await this.api.computerPreference(signal);
          this.state.saved = saved;
          if (saved.note === note) return true;
        } catch {
          /* Keep the failed write visible and the draft available to retry. */
        }
      }
      if (!signal.aborted) this.state.error = errorMessage(error);
      return false;
    } finally {
      this.state.busy = false;
    }
  }

  dispose() {
    this.lifetime.abort();
  }
}
