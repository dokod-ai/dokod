import { IntentRead } from "../../../shared/intentRead";
import { proxy } from "valtio/vanilla";
import { DokodServerError, type FeishuClient, type FeishuResourceAuthorization } from "@dokod/sdk";
import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../../../i18n";
import { keyParam } from "../../../i18n/keyParam";
import type { RegistrationBrand } from "../domain/registration";
import {
  FEISHU_MAX_ADDITIONAL_SCOPES,
  FEISHU_MAX_SCOPE_LENGTH,
  validateFeishuAdditionalScopes,
  type FeishuResourcesState,
} from "../domain/feishu-resources";
import { isTransientReadError } from "../../../shared/transientError";
import { MAX_CONSECUTIVE_POLL_FAILURES } from "./pollError";

export type MutableFeishuResourcesState = {
  -readonly [K in keyof FeishuResourcesState]: FeishuResourcesState[K];
};

/** Account authorization is independent of computer installation or activity. */
export class FeishuResourcesService {
  private readonly state: MutableFeishuResourcesState;
  readonly store: FeishuResourcesState;
  private controller: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private pollFailures = 0;
  private disposed = false;

  constructor(
    private readonly api: FeishuClient,
    private readonly refreshBindings?: () => Promise<void>,
    state: MutableFeishuResourcesState = proxy<MutableFeishuResourcesState>({
      open: false, brand: "feishu", connectionId: "", authorization: null, watchingFlow: false, busy: false, error: "", additionalScopesText: "",
    }),
  ) {
    this.state = state;
    this.store = state;
  }

  private readonly intent = new IntentRead<Awaited<ReturnType<FeishuClient["authorization"]>>>();

  preload(id: string): void {
    if (!this.disposed && !this.state.open) this.intent.warm(id, signal => this.api.authorization(id, signal));
  }

  open(id: string, brand: RegistrationBrand = "feishu"): void {
    if (this.disposed) return;
    this.stop();
    Object.assign(this.state, { open: true, brand, connectionId: id, authorization: null, watchingFlow: false, error: "", additionalScopesText: "" });
    void this.load(false, [], true);
  }
  close(): void { this.stop(); this.state.open = false; }
  authorize(): void { if (this.state.open && !this.state.busy) void this.load(true); }
  retry(): void { if (this.state.open && !this.state.busy) void this.load(false); }
  reauthorize(): void { if (this.state.open && !this.state.busy) void this.load(true); }
  changeAdditionalScopes(text: string): void {
    this.state.additionalScopesText = text;
    this.state.error = "";
  }
  extend(): void {
    if (!this.state.open || this.state.busy) return;
    const scopes = [...new Set(this.state.additionalScopesText.split(/[\s,\uFF0C]+/).filter(Boolean))];
    if (scopes.length === 0) {
      this.state.error = t("assistant.channels.feishuResources.errors.emptyScopes", { brand: this.brandName() });
      return;
    }
    const validationError = validateFeishuAdditionalScopes(scopes);
    if (validationError === "too_many") {
      this.state.error = t("assistant.channels.feishuResources.errors.tooManyScopes", {
        max: FEISHU_MAX_ADDITIONAL_SCOPES,
      });
      return;
    }
    if (validationError === "too_long") {
      this.state.error = t("assistant.channels.feishuResources.errors.scopeTooLong", {
        max: FEISHU_MAX_SCOPE_LENGTH,
      });
      return;
    }
    if (validationError === "invalid_format") {
      this.state.error = t("assistant.channels.feishuResources.errors.invalidScopes");
      return;
    }
    void this.load(true, scopes);
  }
  dispose(): void { this.intent.clear(); this.close(); this.disposed = true; }

  private brandName(): string {
    return this.state.brand === "lark"
      ? keyParam("assistant.channels.brands.lark")
      : keyParam("assistant.channels.brands.feishu");
  }

  private stop(): void {
    ++this.generation;
    this.pollFailures = 0;
    this.controller?.abort(); this.controller = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.state.busy = false;
  }

  private async load(startFlow = false, additionalScopes: readonly string[] = [], opening = false): Promise<void> {
    this.stop();
    const generation = this.generation, id = this.state.connectionId;
    const controller = new AbortController(); this.controller = controller;
    this.state.busy = true; this.state.error = "";
    try {
      const read = () => this.api.authorization(id, controller.signal);
      const result = startFlow
        ? this.api.start(id, controller.signal, additionalScopes)
        : opening ? this.intent.read(id, controller.signal, read) : read();
      const authorization = result instanceof Promise ? await result : result;
      if (generation !== this.generation) return;
      if (startFlow || authorization.flowStatus === "pending") this.state.watchingFlow = true;
      this.updateAuthorization(authorization);
      this.state.busy = false;
      this.schedule(controller, generation);
    } catch (error) { this.failed(error, generation); }
  }

  private schedule(controller: AbortController, generation: number): void {
    const authorization = this.state.authorization;
    if (!authorization || authorization.flowStatus !== "pending") return;
    const remaining = Date.parse(authorization.expiresAt) - Date.now();
    if (remaining <= 0) {
      this.state.authorization = { ...authorization, flowStatus: "expired", verificationUri: "", expiresAt: "", intervalSeconds: 0 };
      return;
    }
    this.timer = setTimeout(() => { this.timer = null; void this.poll(controller, generation); }, Math.min(authorization.intervalSeconds * 1000, remaining));
  }

  private async poll(controller: AbortController, generation: number): Promise<void> {
    if (generation !== this.generation || !this.state.open) return;
    try {
      const authorization = await this.api.poll(this.state.connectionId, controller.signal);
      if (generation !== this.generation) return;
      this.pollFailures = 0;
      this.updateAuthorization(authorization);
      this.schedule(controller, generation);
    } catch (error) {
      if (generation !== this.generation || !this.state.open) return;
      if (isTransientReadError(error) && ++this.pollFailures < MAX_CONSECUTIVE_POLL_FAILURES) {
        this.schedule(controller, generation);
        return;
      }
      this.failed(error, generation);
    }
  }

  private updateAuthorization(authorization: FeishuResourceAuthorization): void {
    const previous = this.state.authorization;
    this.state.authorization = authorization;
    if (authorization.status !== previous?.status) void this.refreshBindings?.().catch(() => {});

    if (
      previous &&
      (previous.status !== "connected" || previous.flowStatus === "pending") &&
      authorization.status === "connected" &&
      authorization.flowStatus === ""
    ) {
      toast.success(t("assistant.channels.feishuResources.status.connected"));
    }
  }

  private failed(error: unknown, generation: number): void {
    if (generation !== this.generation) return;
    this.stop();
    if (error instanceof DokodServerError && error.reason === "FEISHU_RESOURCE_AUTHORIZATION_REQUIRED") {
      this.state.error = t("assistant.channels.feishuResources.errors.authorizationRequired", {
        brand: this.brandName(),
      });
      return;
    }
    if (error instanceof DokodServerError && error.reason === "INVALID_ARGUMENT") {
      this.state.error = t("assistant.channels.feishuResources.errors.invalidScopes");
      return;
    }
    this.state.error = t("assistant.channels.feishuResources.errors.pollFailed");
  }
}
