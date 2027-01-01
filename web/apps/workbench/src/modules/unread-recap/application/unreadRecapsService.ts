import { proxy } from "valtio/vanilla";
import type { UnreadRecap } from "@dokod/sdk";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import type { UnreadRecapsService as UnreadRecapsServiceContract, UnreadRecapsState } from "../contract";
import type { UnreadRecapsPort } from "../ports/unreadRecapsPort";

/** One is written after minutes of quiet, so switching tabs back and forth reads it once. */
const REFRESH_INTERVAL_MS = 60_000;

export class UnreadRecapsService implements UnreadRecapsServiceContract {
  declare readonly _serviceBrand: undefined;
  private readonly state = proxy<{
    loaded: boolean;
    enabled: boolean;
    saving: boolean;
    error: string;
    recaps: Record<string, UnreadRecap>;
  }>({ loaded: false, enabled: true, saving: false, error: "", recaps: {} });
  readonly store: UnreadRecapsState = this.state;
  private readonly lifetime = new AbortController();
  private readonly readAt = new Map<string, number>();
  /** What the reader last chose here for one recap, by the last reply it covers; a read does not undo it. */
  private readonly chosen = new Map<string, { readonly throughOrdinal: number; readonly dismissed: boolean }>();
  private version = 0;

  private readonly port: UnreadRecapsPort;

  constructor(port: UnreadRecapsPort) {
    this.port = port;
  }

  async load(): Promise<void> {
    const signal = this.lifetime.signal;
    if (signal.aborted || this.state.saving) return;
    const version = this.version;
    try {
      const settings = await this.port.readSettings(signal);
      if (signal.aborted || version !== this.version) return;
      this.state.loaded = true;
      this.state.enabled = settings.unreadRecapEnabled;
    } catch (error) {
      if (!signal.aborted) console.warn("[dokod] Failed to read the unread recap setting:", error);
    }
  }

  async save(enabled: boolean): Promise<void> {
    const signal = this.lifetime.signal;
    if (signal.aborted || this.state.saving) return;
    this.version++;
    this.state.saving = true;
    this.state.error = "";
    try {
      const saved = await this.port.saveEnabled(enabled, signal);
      if (signal.aborted) return;
      this.state.loaded = true;
      this.state.enabled = saved.unreadRecapEnabled;
    } catch (error) {
      if (!signal.aborted) this.state.error = errorMessage(error, t("settings.unreadRecap.saveFailed"));
    } finally {
      this.state.saving = false;
    }
  }

  async refresh(routerConversationId: string): Promise<void> {
    const last = this.readAt.get(routerConversationId);
    if (last !== undefined && Date.now() - last < REFRESH_INTERVAL_MS) return;
    this.readAt.set(routerConversationId, Date.now());
    try {
      await this.read(routerConversationId);
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      this.readAt.delete(routerConversationId);
      console.warn("[dokod] Failed to read the unread recap:", error);
    }
  }

  async dismiss(routerConversationId: string): Promise<void> {
    const signal = this.lifetime.signal;
    const recap = this.state.recaps[routerConversationId];
    if (signal.aborted || !recap) return;
    this.choose(recap, true);
    try {
      await this.port.dismiss(routerConversationId, recap.throughOrdinal, signal);
    } catch (error) {
      // It stays folded here; another device may still show it open.
      if (!signal.aborted) console.warn("[dokod] Failed to close the unread recap:", error);
    }
  }

  reopen(routerConversationId: string): void {
    const recap = this.state.recaps[routerConversationId];
    if (recap) this.choose(recap, false);
  }

  dispose(): void {
    this.lifetime.abort();
  }

  private choose(recap: UnreadRecap, dismissed: boolean): void {
    this.chosen.set(recap.routerConversationId, { throughOrdinal: recap.throughOrdinal, dismissed });
    this.state.recaps[recap.routerConversationId] = { ...recap, dismissed };
  }

  private async read(routerConversationId: string): Promise<void> {
    const signal = this.lifetime.signal;
    if (signal.aborted) return;
    const recap = await this.port.read(routerConversationId, signal);
    if (signal.aborted) return;
    if (recap) {
      const chosen = this.chosen.get(routerConversationId);
      this.state.recaps[routerConversationId] =
        chosen?.throughOrdinal === recap.throughOrdinal ? { ...recap, dismissed: chosen.dismissed } : recap;
    } else {
      delete this.state.recaps[routerConversationId];
    }
  }
}
