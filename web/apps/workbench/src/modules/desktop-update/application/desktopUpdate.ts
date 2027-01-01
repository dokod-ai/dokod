import { proxy } from "valtio/vanilla";
import type { DesktopUpdate, DesktopUpdaterBridge, DesktopUpdateService } from "../contract.ts";

export class DesktopUpdater implements DesktopUpdateService {
  declare readonly _serviceBrand: undefined;
  readonly store = proxy<{ state: DesktopUpdate; pending: boolean; looked: boolean }>({
    state: { status: "idle" },
    pending: false,
    looked: false,
  });

  private readonly bridge: DesktopUpdaterBridge;
  private readonly unsubscribe: () => void;
  private notified = 0;
  private looking: Promise<void> | null = null;
  private disposed = false;

  constructor(bridge: DesktopUpdaterBridge) {
    this.bridge = bridge;
    this.unsubscribe = bridge.onStateChange(state => {
      this.notified++;
      this.store.state = state;
    });
    void this.read();
  }

  /** A notification that arrives while the read is under way is newer than what the read returns. */
  private async read() {
    const notified = this.notified;
    try {
      const state = await this.bridge.getState();
      if (notified === this.notified && !this.disposed) this.store.state = state;
    } catch {
      // A later notification can still supply the state.
    }
  }

  async activate() {
    const { state, pending } = this.store;
    if (this.disposed || pending) return;
    if (state.status !== "available" && state.status !== "error" && state.status !== "ready") return;
    this.store.pending = true;
    try {
      if (state.status === "ready") await this.bridge.restart();
      else await this.bridge.download();
    } catch {
      if (this.store.state === state && state.status !== "ready") {
        this.store.state = { status: "error", version: state.version };
      }
    } finally {
      this.store.pending = false;
    }
  }

  /** Settles once the shell has answered; what it found is in the state. The shell keeps a failure in its own log. */
  check() {
    if (this.disposed) return Promise.resolve();
    if (this.looking) return this.looking;
    this.store.looked = false;
    const looking = this.look().finally(() => {
      this.looking = null;
      if (!this.disposed) this.store.looked = true;
    });
    return this.looking = looking;
  }

  private async look() {
    await this.bridge.check?.().catch(() => {});
    // What the shell found may still be on its way as a notification.
    await this.read();
  }

  dispose() {
    this.disposed = true;
    this.unsubscribe();
  }
}
