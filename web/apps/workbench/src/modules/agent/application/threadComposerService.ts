import { proxy } from "valtio/vanilla";
import { DokodClientError, DokodServerError } from "@dokod/sdk";
import type { AgentComposerRequest } from "@dokod/sdk";
import { t } from "../../../i18n";
import type { DokodPort } from "../ports/dokodPort";
import type { ThreadComposerService as ComposerContract } from "../contract";
import { errorMessage, type ComposerCommandsState, type Thread } from "../domain/models";

function composerCommandsErrorMessage(error: unknown): string {
  if (error instanceof DokodClientError && error.kind === "REQUEST_TIMEOUT")
    return t("agent.composer.commandsError.timeout");
  if (error instanceof DokodServerError) {
    switch (error.reason) {
      case "COMPUTER_UNAVAILABLE":
        return t("agent.composer.commandsError.unavailable");
      case "FAILED_PRECONDITION":
        return t("agent.composer.commandsError.precondition");
      case "AGENT_NOT_INSTALLED":
        return t("agent.composer.commandsError.notInstalled");
      case "MODEL_SOURCE_CREDENTIALS_REJECTED":
        return t("agent.composer.commandsError.credentialsRejected");
      case "AGENT_BUSY":
        return t("agent.composer.commandsError.agentBusy");
      case "ABORTED":
        return t("agent.composer.commandsError.aborted");
      case "UNIMPLEMENTED":
        return t("agent.composer.commandsError.unimplemented");
    }
  }
  return errorMessage(error, t("agent.composer.commandsError.fallback"));
}

/** Reads the command catalog for the current Thread selection. */
export class ThreadComposerService implements ComposerContract {
  readonly store = proxy<ComposerCommandsState>({
    commands: [],
    commandsSelectionKey: "",
    commandsKnown: false,
    commandsLoading: false,
    commandsError: "",
  });

  private request: AbortController | null = null;
  private context = "";
  private loaded = false;
  private disposed = false;
  constructor(
    private readonly thread: () => Thread,
    private readonly query: DokodPort["composerOptions"],
  ) {
    this.store.commandsSelectionKey = JSON.stringify(this.input());
  }

  openCommands(): Promise<void> {
    return this.load(false);
  }

  refreshCommands(): Promise<void> {
    return this.load(true);
  }

  acceptThread(): void {
    const context = JSON.stringify(this.input());
    if (this.store.commandsSelectionKey !== context) {
      this.clear();
      this.store.commandsSelectionKey = context;
    }
  }
  private clear(): void {
    this.request?.abort();
    this.request = null;
    this.context = "";
    this.loaded = false;
    this.store.commands = [];
    this.store.commandsKnown = false;
    this.store.commandsLoading = false;
    this.store.commandsError = "";
  }
  private async load(force: boolean): Promise<void> {
    if (this.disposed) return;
    this.acceptThread();
    const input = this.input();
    const context = JSON.stringify(input);
    if (context !== this.context) this.clear();
    if (!input.modelSourceId || !input.model) {
      this.store.commandsError = t("agent.composer.commandsError.selectModelFirst");
      return;
    }
    if (this.request || (!force && this.loaded)) return;
    const request = new AbortController();
    this.context = context;
    this.request = request;
    this.store.commandsLoading = true;
    this.store.commandsError = "";
    const active = () => !this.disposed && !request.signal.aborted &&
      this.request === request && JSON.stringify(this.input()) === context;
    try {
      const result = await this.query(input, request.signal);
      if (!active()) return;
      this.store.commands = result.commands.map(command => ({ ...command }));
      this.store.commandsKnown = result.commandsKnown;
      this.loaded = true;
    } catch (error) {
      if (active()) this.store.commandsError = composerCommandsErrorMessage(error);
    } finally {
      if (this.request === request) {
        this.store.commandsLoading = false;
        this.request = null;
      }
    }
  }
  private input(): AgentComposerRequest {
    const { agentComputerId, agentKey, workspaceComputerId, modelSourceId, model, cwd } = this.thread();
    return { agentComputerId, agentKey, workspaceComputerId, modelSourceId, model, cwd };
  }
  dispose(): void {
    this.disposed = true;
    this.request?.abort();
  }
}
