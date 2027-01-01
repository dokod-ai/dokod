import { proxy } from "valtio/vanilla";
import type { AuthorizationReturnTarget, GitHubConnectionClient } from "@dokod/sdk";
import { t } from "../../../i18n";
import type { GitHubCallbackStatus, SettingsGitHubCallback } from "../contract";
import { githubConnectionError, type gitHubCallbackInput } from "../../../shared/githubConnection";

export class GitHubCallbackService implements SettingsGitHubCallback {
  readonly _serviceBrand = undefined;
  readonly store = proxy({
    status: "running" as GitHubCallbackStatus,
    message: t("settings.github.callback.runningMessage"),
    returnTarget: "" as AuthorizationReturnTarget,
  });
  private readonly lifetime = new AbortController();
  private started = false;

  constructor(
    private readonly input: ReturnType<typeof gitHubCallbackInput>,
    private readonly api: GitHubConnectionClient,
    private readonly notify: (result: { status: "connected" | "failed"; message?: string }) => void,
  ) {}

  start(): void {
    if (this.started || this.lifetime.signal.aborted) return;
    this.started = true;
    const timer = setTimeout(() => void this.complete(), 0);
    this.lifetime.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  }

  private async complete(): Promise<void> {
    const { state, code, denied } = this.input;
    if (!state) {
      this.store.status = "info";
      this.store.message = t("settings.github.callback.missingStateMessage");
      return;
    }
    const signal = this.lifetime.signal;
    try {
      if (denied || !code) throw new Error(t("settings.github.callback.deniedError"));
      const completed = await this.api.completeAuthorization(state, code, new AbortController().signal);
      if (signal.aborted) return;
      this.store.returnTarget = completed.returnTarget;
      this.store.status = "ok";
      this.store.message = t("settings.github.callback.successMessage");
      this.notify({ status: "connected" });
    } catch (cause) {
      if (signal.aborted) return;
      this.store.status = "error";
      this.store.message = githubConnectionError(cause);
      this.notify({ status: "failed", message: this.store.message });
    }
  }

  dispose(): void { this.lifetime.abort(); }
}
