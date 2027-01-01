import { DokodServerError } from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import { saveLatestChoice } from "../../../shared/saveLatestChoice";
import type { BillingPreviewService as BillingPreviewServiceContract, BillingPreviewState } from "../contract";
import type { BillingPreviewPort, BillingPreviewSettings } from "../ports/billingPreviewPort";

export class BillingPreviewService implements BillingPreviewServiceContract {
  declare readonly _serviceBrand: undefined;
  private readonly state = proxy<{ -readonly [Key in keyof BillingPreviewState]: BillingPreviewState[Key] }>({
    loaded: false,
    offered: false,
    enabled: false,
    saving: false,
    error: "",
  });
  readonly store: BillingPreviewState = this.state;
  private readonly lifetime = new AbortController();
  private loading: Promise<void> | null = null;
  private version = 0;

  private readonly port: BillingPreviewPort;
  /** Re-reads the account's machine minutes, which the choice shows or hides. */
  private readonly refreshMinutes: () => Promise<void>;

  constructor(port: BillingPreviewPort, refreshMinutes: () => Promise<void>) {
    this.port = port;
    this.refreshMinutes = refreshMinutes;
  }

  load(): Promise<void> {
    if (this.lifetime.signal.aborted || this.state.saving) return Promise.resolve();
    this.loading ??= this.read().finally(() => { this.loading = null; });
    return this.loading;
  }

  async save(enabled: boolean): Promise<void> {
    const signal = this.lifetime.signal;
    if (signal.aborted) return;
    this.version++;
    this.state.pendingEnabled = enabled;
    this.state.error = "";
    // The running save picks up the latest choice when its request returns.
    if (this.state.saving) return;
    this.state.saving = true;
    const { saved, failure } = await saveLatestChoice(
      enabled,
      () => this.state.pendingEnabled,
      (choice) => this.port.save(choice, signal),
      signal,
    );
    this.state.pendingEnabled = undefined;
    this.state.saving = false;
    if (signal.aborted) return;
    if (saved) this.apply(saved);
    if (failure) this.state.error = this.failureText(failure.error);
    if (!saved) return;
    // Saving has ended, so a choice made during this read starts its own save.
    const version = this.version;
    try {
      await this.refreshMinutes();
    } catch (error) {
      if (!signal.aborted && version === this.version) {
        this.state.error = errorMessage(error, t("settings.billingPreview.saveFailed"));
      }
    }
  }

  dispose(): void {
    this.lifetime.abort();
  }

  /** Turning it off is refused only while a free account still has the Cloud Computer it got through it. */
  private failureText(error: unknown): string {
    const inUse = this.state.enabled && error instanceof DokodServerError && error.reason === "FAILED_PRECONDITION";
    return inUse ? t("settings.billingPreview.inUse") : errorMessage(error, t("settings.billingPreview.saveFailed"));
  }

  /** A failed read keeps what is shown: the section stays hidden until a read says it is offered. */
  private async read(): Promise<void> {
    const version = this.version;
    try {
      const settings = await this.port.read(this.lifetime.signal);
      if (!this.lifetime.signal.aborted && version === this.version) this.apply(settings);
    } catch (error) {
      if (!this.lifetime.signal.aborted) console.warn("[dokod] Failed to read the billing preview:", error);
    }
  }

  private apply(settings: BillingPreviewSettings): void {
    this.state.loaded = true;
    this.state.offered = settings.billingPreviewOffered;
    this.state.enabled = settings.billingPreview;
  }
}
