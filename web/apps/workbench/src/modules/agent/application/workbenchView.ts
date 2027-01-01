import { proxy } from "valtio/vanilla";
import type { WorkbenchPreferencesPort } from "../ports/workbenchPreferences";

const PERSIST_DEBOUNCE_MS = 300;

/** Account-scoped navigation preferences; never an execution or Task authority. */
export class WorkbenchView {
  readonly store = proxy({
    workspaceOrder: [] as string[],
    agentOrder: [] as string[],
    showRouterThreads: false,
  });
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly handlePageHide = () => {
    this.flushPersist();
  };
  constructor(private readonly preferences: WorkbenchPreferencesPort) {
    Object.assign(this.store, preferences.read());
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", this.handlePageHide);
    }
  }
  toggleRouterThreads(): void {
    this.store.showRouterThreads = !this.store.showRouterThreads;
    this.persist();
  }
  setWorkspaceOrder(order: readonly string[]): void {
    this.store.workspaceOrder = [...order];
    this.persist();
  }
  setAgentOrder(order: readonly string[]): void {
    this.store.agentOrder = [...order];
    this.persist();
  }
  private persist(): void {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.writeNow();
    }, PERSIST_DEBOUNCE_MS);
  }
  private flushPersist(): void {
    if (this.persistTimer === null) return;
    clearTimeout(this.persistTimer);
    this.persistTimer = null;
    this.writeNow();
  }
  private writeNow(): void {
    this.preferences.write({
      workspaceOrder: [...this.store.workspaceOrder],
      agentOrder: [...this.store.agentOrder],
      showRouterThreads: this.store.showRouterThreads,
    });
  }
  dispose(): void {
    this.flushPersist();
    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", this.handlePageHide);
    }
  }
}
