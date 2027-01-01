import { proxy } from "valtio/vanilla";
import { toast } from "@dokod/ui-system/components/sonner";
import type { Account } from "../../agent/contract";
import type { AccountProfileService as ProfileContract, CropArea } from "../contract";
import type { AvatarImages, AccountProfilePort } from "../ports/avatarPorts";
import { resolveAccountDisplayIdentifier } from "../domain/accountIdentifier";
import { preloadChatImageUrl } from "../../../shared/chat/imagePreloadCache";
import { t } from "../../../i18n";

export class AccountProfileService implements ProfileContract {
  declare readonly _serviceBrand: undefined;
  private readonly state = proxy<{
    -readonly [Key in keyof ProfileContract["store"]]: ProfileContract["store"][Key];
  }>({ account: { id: "", displayName: "", avatarUrl: "" }, accountName: "", source: null, reading: false, saving: false, error: "", message: "" });
  readonly store: ProfileContract["store"] = this.state;
  private readonly lifetime = new AbortController();
  private operation: AbortController | null = null;
  private uploading = false;
  private accountNameLoaded = false;
  private accountNameRequest: Promise<void> | null = null;
  private optimisticAvatarUrl = "";
  constructor(
    account: Account,
    private readonly images: AvatarImages,
    private readonly port: AccountProfilePort,
    private readonly onUpdated: (account: Account) => void,
  ) {
    this.state.account = { ...account };
    if (account.avatarUrl) {
      void preloadChatImageUrl(account.avatarUrl, {
        signal: this.lifetime.signal,
        priority: "high",
      });
    }
  }

  loadAccountName(): Promise<void> {
    if (
      this.lifetime.signal.aborted ||
      this.accountNameLoaded ||
      !this.port.readLoginIdentities
    ) {
      return Promise.resolve();
    }
    if (this.accountNameRequest) return this.accountNameRequest;
    const readLoginIdentities = this.port.readLoginIdentities;
    let request!: Promise<void>;
    request = (async () => {
      try {
        const identities = await readLoginIdentities(this.lifetime.signal);
        if (this.lifetime.signal.aborted) return;
        this.accountNameLoaded = true;
        this.state.accountName = resolveAccountDisplayIdentifier(
          identities,
          this.state.account.displayName,
        );
      } catch {
        // Keep the menu header usable without surfacing an error banner when
        // identity lookup is unavailable.
      } finally {
        if (this.accountNameRequest === request) {
          this.accountNameRequest = null;
        }
      }
    })();
    this.accountNameRequest = request;
    return request;
  }

  async select(file: File): Promise<void> {
    if (this.lifetime.signal.aborted || this.state.saving) return;
    this.operation?.abort();
    const operation = new AbortController();
    this.operation = operation;
    this.state.error = "";
    this.state.message = "";
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size === 0 || file.size > 5 * 1024 * 1024) {
      this.state.error = t("common.profile.invalidImage");
      this.state.reading = false;
      this.operation = null;
      return;
    }
    this.state.reading = true;
    try {
      const source = await this.images.read(file, operation.signal);
      if (operation.signal.aborted) { this.images.release(source); return; }
      this.releaseSource();
      this.state.source = source;
    } catch {
      if (!operation.signal.aborted) this.state.error = t("common.profile.readFailed");
    } finally {
      if (this.operation === operation) { this.operation = null; this.state.reading = false; }
    }
  }

  cancel(): void {
    if (this.uploading) return;
    this.operation?.abort();
    this.operation = null;
    this.state.reading = false;
    this.state.saving = false;
    this.state.error = "";
    this.releaseSource();
  }

  async save(area: CropArea): Promise<void> {
    const source = this.state.source;
    if (!source || this.state.saving || this.state.reading || this.lifetime.signal.aborted) return;
    const operation = new AbortController();
    this.operation = operation;
    this.state.saving = true;
    this.state.error = "";
    this.state.message = "";
    const previousAccount: Account = { ...this.state.account };
    let previewUrl = "";
    let appliedOptimistic = false;
    try {
      const image = await this.images.crop(source, area, operation.signal);
      operation.signal.throwIfAborted();
      if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        previewUrl = URL.createObjectURL(image);
      }
      this.releaseSource();
      if (previewUrl) {
        this.revokeOptimisticAvatarUrl();
        this.optimisticAvatarUrl = previewUrl;
        const optimisticAccount: Account = { ...previousAccount, avatarUrl: previewUrl };
        this.state.account = optimisticAccount;
        this.onUpdated(optimisticAccount);
        appliedOptimistic = true;
      }
      this.lifetime.signal.throwIfAborted();
      operation.signal.throwIfAborted();
      this.uploading = true;
      const account = await this.port.save(image, this.lifetime.signal);
      if (this.lifetime.signal.aborted || operation.signal.aborted) return;
      if (account.id !== previousAccount.id) throw new Error("Account changed");
      this.onUpdated(account);
      this.state.account = { ...account };
      if (previewUrl) this.revokeOptimisticAvatarUrl(previewUrl);
      if (account.avatarUrl) {
        void preloadChatImageUrl(account.avatarUrl, {
          signal: this.lifetime.signal,
          priority: "high",
        });
      }
      this.state.message = t("common.profile.updated");
    } catch {
      if (previewUrl) this.revokeOptimisticAvatarUrl(previewUrl);
      if (!this.lifetime.signal.aborted && !operation.signal.aborted) {
        if (appliedOptimistic) {
          this.state.account = previousAccount;
          this.onUpdated(previousAccount);
        }
        const message = t("common.profile.saveFailed");
        this.state.error = message;
        if (appliedOptimistic) {
          toast.error(message);
        }
      }
    } finally {
      if (this.operation === operation) {
        this.uploading = false;
        this.operation = null;
        this.state.saving = false;
      }
    }
  }

  private revokeOptimisticAvatarUrl(target?: string): void {
    const url = target ?? this.optimisticAvatarUrl;
    if (!url) return;
    if (this.optimisticAvatarUrl === url) {
      this.optimisticAvatarUrl = "";
    }
    if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(url);
    }
  }

  private releaseSource(): void {
    if (this.state.source) this.images.release(this.state.source);
    this.state.source = null;
  }
  dispose(): void {
    this.lifetime.abort();
    this.uploading = false;
    this.operation?.abort();
    this.operation = null;
    this.accountNameRequest = null;
    this.revokeOptimisticAvatarUrl();
    this.releaseSource();
    this.state.reading = false;
    this.state.saving = false;
  }
}
