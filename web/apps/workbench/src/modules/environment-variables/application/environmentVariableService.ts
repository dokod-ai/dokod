import { proxy } from "valtio/vanilla";
import { DokodRequestError, DokodServerError, type EnvironmentVariableRequest } from "@dokod/sdk";
import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import type { EnvironmentVariableForm, EnvironmentVariableService as Contract } from "../contract";
import type { EnvironmentVariablePort } from "../ports/environmentVariablePort";

/** Account-owned forms loaded strictly by request ID. Plaintext never enters a conversation or persisted store. */
export class EnvironmentVariableService implements Contract {
  readonly _serviceBrand = undefined;
  readonly store = proxy<{
    forms: Record<string, EnvironmentVariableForm>;
    loadingIds: Record<string, boolean>;
    loadErrors: Record<string, string>;
    dismissingIds: Record<string, boolean>;
  }>({ forms: {}, loadingIds: {}, loadErrors: {}, dismissingIds: {} });
  private readonly lifetime = new AbortController();
  private readonly reading = new Map<string, Promise<void>>();
  private readonly reread = new Set<string>();
  private readonly generations = new Map<string, number>();

  constructor(private readonly port: EnvironmentVariablePort) {}

  ensureRequest(id: string): void {
    if (!id || this.lifetime.signal.aborted) return;
    if (this.store.forms[id] || this.reading.has(id)) return;
    void this.refreshRequest(id);
  }

  async refreshRequest(id: string): Promise<void> {
    if (!id || this.lifetime.signal.aborted) return;
    const existing = this.reading.get(id);
    if (existing) {
      this.reread.add(id);
      return existing;
    }
    const read = (async () => {
      do {
        this.reread.delete(id);
        await this.read(id);
      } while (!this.lifetime.signal.aborted && this.reread.has(id));
    })().finally(() => this.reading.delete(id));
    this.reading.set(id, read);
    return read;
  }

  edit(id: string, name: string, value: string): void {
    const form = this.store.forms[id];
    if (
      form &&
      !form.pending &&
      !this.store.dismissingIds[id] &&
      form.request.state === "pending" &&
      form.request.fields.some(field => field.name === name)
    ) {
      form.values = { ...form.values, [name]: value };
    }
  }

  reveal(id: string, name: string): void {
    const form = this.store.forms[id];
    if (form) {
      form.shown = { ...form.shown, [name]: !ownFlag(form.shown, name) };
    }
  }

  emptyFields(id: string): readonly string[] {
    const form = this.store.forms[id];
    if (!form) return [];
    return form.request.fields
      .filter(field => ownValue(form.values, field.name) === "")
      .map(field => field.name);
  }

  async save(
    id: string,
    continueExecution: boolean,
    options?: { readonly allowEmptyValues?: boolean },
  ): Promise<void> {
    const form = this.store.forms[id];
    if (!form || form.pending || form.request.state !== "pending") return;
    if (this.emptyFields(id).length > 0 && !options?.allowEmptyValues) return;
    const values = Object.fromEntries(
      form.request.fields.map(field => [field.name, ownValue(form.values, field.name)]),
    );
    await this.mutate(id, async () => {
      const result = await this.port.saveRequest(id, values, this.lifetime.signal);
      this.accept(result.request);
      form.note = result.save.syncStatus === "applied"
        ? t("common.environment.syncApplied")
        : result.save.syncStatus === "failed"
          ? t("common.environment.syncFailed")
          : t("common.environment.syncPending");
      return continueExecution ? this.port.continueRequest(id, this.lifetime.signal) : result.request;
    }, request => continueExecution ? continued(request) : request.state === "provided");
  }

  async continue(id: string): Promise<void> {
    await this.mutate(id, () => this.port.continueRequest(id, this.lifetime.signal), continued);
  }

  async dismiss(id: string): Promise<boolean> {
    if (!id || this.store.dismissingIds[id] || this.lifetime.signal.aborted) {
      return false;
    }
    const form = this.store.forms[id];
    if (form && (form.pending || form.request.state !== "pending")) {
      return form.request.state === "dismissed";
    }
    const generation = this.bumpGeneration(id);
    this.store.dismissingIds[id] = true;
    if (form) form.error = "";

    try {
      const result = await this.port.dismissRequest(id, this.lifetime.signal);
      if (this.lifetime.signal.aborted || this.generation(id) !== generation) return false;
      this.bumpGeneration(id);
      this.accept(result);
      return result.state === "dismissed";
    } catch (error) {
      if (this.lifetime.signal.aborted || this.generation(id) !== generation) return false;
      const failure = message(error);
      if (
        !(error instanceof DokodRequestError) ||
        error.uncertain ||
        (error instanceof DokodServerError && ["ABORTED", "FAILED_PRECONDITION"].includes(error.reason))
      ) {
        try {
          const result = await this.port.getRequest(id, this.lifetime.signal);
          if (this.lifetime.signal.aborted || this.generation(id) !== generation) return false;
          if (result.state === "dismissed") {
            this.bumpGeneration(id);
            this.accept(result);
            return true;
          }
          if (result.state !== "pending") {
            this.bumpGeneration(id);
            this.accept(result);
          }
        } catch {
          // Re-check failed; fall through to error display.
        }
      }
      if (form && this.store.forms[id] === form) form.error = failure;
      toast.error(failure);
      return false;
    } finally {
      if (!this.lifetime.signal.aborted) {
        delete this.store.dismissingIds[id];
      }
    }
  }

  dispose(): void {
    this.lifetime.abort();
    this.store.forms = {};
    this.store.loadingIds = {};
    this.store.loadErrors = {};
    this.store.dismissingIds = {};
  }

  private generation(id: string): number {
    return this.generations.get(id) ?? 0;
  }

  private bumpGeneration(id: string): number {
    const next = this.generation(id) + 1;
    this.generations.set(id, next);
    return next;
  }

  private accept(request: EnvironmentVariableRequest): void {
    const form = this.store.forms[request.id];
    if (form) {
      form.request = request;
      if (request.state !== "pending") {
        form.values = {};
        form.shown = {};
        if (request.state === "dismissed") form.error = "";
      }
    } else {
      this.store.forms[request.id] = { request, values: {}, shown: {}, pending: false, error: "", note: "" };
    }
  }

  private async read(id: string): Promise<void> {
    const generation = this.generation(id);
    this.store.loadingIds[id] = true;
    try {
      const request = await this.port.getRequest(id, this.lifetime.signal);
      if (this.lifetime.signal.aborted || generation !== this.generation(id)) return;
      if (!(this.store.dismissingIds[id] && request.state === "pending")) {
        this.accept(request);
      }
      this.store.loadErrors[id] = "";
    } catch (error) {
      if (!this.lifetime.signal.aborted && generation === this.generation(id)) {
        this.store.loadErrors[id] = message(error);
      }
    } finally {
      if (!this.lifetime.signal.aborted) {
        delete this.store.loadingIds[id];
      }
    }
  }

  private async mutate(
    id: string,
    action: () => Promise<EnvironmentVariableRequest>,
    settled: (request: EnvironmentVariableRequest) => boolean,
  ): Promise<void> {
    const form = this.store.forms[id];
    if (!form || form.pending || this.store.dismissingIds[id] || this.lifetime.signal.aborted) return;
    const generation = this.bumpGeneration(id);
    form.pending = true;
    form.error = "";
    try {
      const result = await action();
      if (this.lifetime.signal.aborted || generation !== this.generation(id)) return;
      this.accept(result);
    } catch (error) {
      if (this.lifetime.signal.aborted || generation !== this.generation(id)) return;
      const failure = message(error);
      form.error = failure;
      if (!(error instanceof DokodRequestError) || error.uncertain || (error instanceof DokodServerError && ["ABORTED", "FAILED_PRECONDITION"].includes(error.reason))) {
        try {
          const result = await this.port.getRequest(id, this.lifetime.signal);
          if (this.lifetime.signal.aborted || generation !== this.generation(id)) return;
          this.accept(result);
          if (settled(result)) {
            form.error = "";
          } else if (result.state === "provided") {
            form.error = t("common.environment.savedContinueFailed");
          }
        } catch {
          // Keep the concrete failure message so the user can retry directly.
        }
      }
    } finally {
      if (!this.lifetime.signal.aborted && generation === this.generation(id)) form.pending = false;
    }
  }
}

// continued reports a request that no longer needs continuing: its
// continuation was accepted or refused, or it was never provided.
function continued(request: EnvironmentVariableRequest): boolean {
  if (request.state === "pending") return false;
  return request.state !== "provided" || Boolean(request.acceptedInputId || request.continuationError);
}

function ownValue(values: Record<string, string>, name: string): string {
  return Object.hasOwn(values, name) ? values[name]! : "";
}

function ownFlag(flags: Record<string, boolean>, name: string): boolean {
  return Object.hasOwn(flags, name) && Boolean(flags[name]);
}

function message(error: unknown): string {
  return errorMessage(error, t("common.environment.requestFailed"));
}
