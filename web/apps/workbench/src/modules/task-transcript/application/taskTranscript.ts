import { DokodServerError, type ConversationSnapshot, type ThreadClient } from "@dokod/sdk";
import { createDecorator } from "@dokod/infra/di";
import { proxy, ref } from "valtio";
import { conversationMessageText } from "../../../shared/chat/conversation";
import { prependOlder } from "../../../shared/chat/prependOlder";

export const ITaskTranscript = createDecorator<TaskTranscript>("task-transcript");

export class TaskTranscript {
  readonly _serviceBrand = undefined;
  readonly store = proxy({
    snapshot: null as ConversationSnapshot | null,
    loading: false,
    failure: null as "login" | "unavailable" | "retry" | null,
  });
  private readonly lifetime = new AbortController();

  constructor(
    private readonly port: Pick<ThreadClient, "snapshot" | "message">,
    private readonly threadId: string,
  ) {
    void this.load();
  }

  dispose() {
    this.lifetime.abort();
  }

  async load() {
    const { signal } = this.lifetime;
    const { snapshot, loading } = this.store;
    if (signal.aborted || loading) return;
    this.store.loading = true;
    this.store.failure = null;
    try {
      const page = await this.port.snapshot(this.threadId, snapshot?.nextHistoryCursor, signal, {
        viewMode: "dialogue",
      });
      if (signal.aborted) return;
      if (page.thread.id !== this.threadId) {
        this.store.snapshot = null;
        this.store.failure = "unavailable";
        return;
      }
      this.store.snapshot = ref(snapshot ? {
        ...page,
        runs: prependOlder(snapshot.runs, page.runs, item => item.run.id),
        messages: prependOlder(snapshot.messages, page.messages, item => item.id),
      } : page);
    } catch (error) {
      if (!signal.aborted) this.fail(error);
    } finally {
      if (!signal.aborted) this.store.loading = false;
    }
  }

  private fail(error: unknown) {
    const reason = error instanceof DokodServerError ? error.reason : "";
    if (reason === "UNAUTHENTICATED" || reason === "PERMISSION_DENIED" || reason === "NOT_FOUND") {
      this.store.snapshot = null;
      this.store.failure = reason === "UNAUTHENTICATED" ? "login" : "unavailable";
    } else {
      this.store.failure = "retry";
    }
  }

  async loadBody(id: string, version: string) {
    const { signal } = this.lifetime;
    try {
      const message = await this.port.message(this.threadId, id, version, signal);
      if (signal.aborted || message.id !== id || message.threadId !== this.threadId) return null;
      return conversationMessageText(message) ?? null;
    } catch (error) {
      if (!signal.aborted && error instanceof DokodServerError && ["UNAUTHENTICATED", "PERMISSION_DENIED"].includes(error.reason)) this.fail(error);
      throw error;
    }
  }
}
