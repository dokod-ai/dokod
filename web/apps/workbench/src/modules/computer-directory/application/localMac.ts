import { proxy } from "valtio/vanilla";
import type { IComputerDirectory, LocalConnectionPath, LocalMacController, LocalMacState } from "../contract";

interface Reply<T> { code: string; data?: T }
interface DiskAccess { fullDiskAccess: "granted" | "denied" }
interface Initialization {
  name: string;
  phase: "initializing" | "standby" | "started" | "failed";
  computerId?: string;
  progress: number | null;
}

export interface LocalMacBridge {
  initialization?(accountId: string): Promise<Reply<Initialization>>;
  status(): Promise<Reply<{
    desired: string;
    registration?: { computerId?: string };
    connectionPath?: LocalConnectionPath;
  } | null>>;
  start(accountId: string): Promise<Reply<unknown>>;
  diskAccess(): Promise<Reply<DiskAccess>>;
  openDiskSettings(accountId: string): Promise<Reply<DiskAccess>>;
}

interface MacDirectory extends Pick<IComputerDirectory, "find" | "refreshComputer"> {
  isLocalMacOnline(id: string): boolean;
}

/** Desktop owns enrollment. Only the directory can make this Mac a task target. */
export class LocalMac implements LocalMacController {
  readonly store = proxy<LocalMacState>({
    phase: "checking", name: "", progress: null, computerId: "", disk: "unknown",
  });
  private viewers = 0;
  private generation = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private starting = false;
  private disposed = false;

  private readonly accountId: string;
  private readonly bridge: LocalMacBridge;
  private readonly directory: MacDirectory;

  constructor(accountId: string, bridge: LocalMacBridge, directory: MacDirectory) {
    this.accountId = accountId;
    this.bridge = bridge;
    this.directory = directory;
  }

  watch() {
    if (++this.viewers === 1) {
      window.addEventListener("focus", this.refresh);
    }
    this.refresh();
    return () => {
      if (--this.viewers === 0) this.detach();
    };
  }

  private detach() {
    ++this.generation;
    clearTimeout(this.timer);
    window.removeEventListener("focus", this.refresh);
  }

  dispose() {
    this.disposed = true;
    if (this.viewers) this.detach();
  }

  // Installed clients predating automatic enrollment still support explicit start.
  private async read(): Promise<Initialization | undefined> {
    if (this.bridge.initialization) {
      const result = await this.bridge.initialization(this.accountId);
      if (result.code === "OK") return result.data;
      if (result.code === "UNAUTHENTICATED" || result.code === "FAILED_PRECONDITION") {
        return { name: "", phase: "standby", progress: null };
      }
      return;
    }
    const result = await this.bridge.status();
    if (result.code !== "OK" || result.data === undefined) return;
    return {
      phase: result.data?.desired === "online" ? "started" : "standby",
      computerId: result.data?.registration?.computerId, name: "", progress: null,
    };
  }

  // A server list can arrive between two Desktop progress samples. Match only the
  // registration ID, before publishing that list to the card grid.
  async reconcileRegistration() {
    if (this.disposed || !this.viewers || this.store.phase !== "initializing" || this.store.computerId) return;
    const generation = this.generation;
    const state = await this.read().catch(() => undefined);
    if (generation === this.generation && !this.disposed && state?.computerId) {
      this.store.computerId = state.computerId;
    }
  }

  // Desktop can retain a start timeout after the daemon has restored the connection.
  reconcileOnline() {
    if (this.disposed || !this.viewers || this.store.phase !== "failed") return;
    if (!this.directory.isLocalMacOnline(this.store.computerId)) return;
    this.store.phase = "started";
    return this.readDisk(this.generation);
  }

  forget(id: string) {
    if (id !== this.store.computerId) return;
    ++this.generation;
    clearTimeout(this.timer);
    this.store.phase = "standby";
    this.store.computerId = "";
    this.store.disk = "unknown";
    this.store.connectionPath = undefined;
  }

  private refresh = () => {
    if (!this.starting || this.bridge.initialization) void this.sync();
  };

  private async sync(startFailed = false) {
    clearTimeout(this.timer);
    const generation = ++this.generation;
    const state = await this.read().catch(() => undefined);
    if (generation !== this.generation || this.disposed) return;
    if (!state) {
      this.store.phase = "readFailed";
      return;
    }
    const id = state.computerId ?? "";
    const newBinding = id !== this.store.computerId;
    if (newBinding) {
      this.store.disk = "unknown";
      this.store.connectionPath = undefined;
    }
    this.store.name = state.name;
    this.store.progress = state.progress;
    this.store.computerId = id;
    this.store.phase = startFailed && state.phase === "standby" ? "failed" : state.phase;
    if (state.phase === "initializing" || this.starting) {
      this.store.phase = "initializing";
      // Registration precedes channel readiness. Fetch the real card once per ID.
      if (id && newBinding && !this.directory.find(id)) void this.directory.refreshComputer(id);
      if (this.viewers) this.timer = setTimeout(this.refresh, 1000);
      return;
    }
    if (!id || state.phase === "standby") return;
    if (state.phase === "failed") return this.reconcileOnline();
    if (!this.directory.find(id)) {
      this.store.phase = "initializing";
      await this.directory.refreshComputer(id);
      if (generation !== this.generation || this.disposed) return;
      if (!this.directory.find(id)) {
        this.store.phase = "readFailed";
        return;
      }
    }
    this.store.phase = state.phase;
    return this.readDisk(generation);
  }

  private async readDisk(generation: number) {
    if (this.store.disk === "opening") return;
    const result = await this.bridge.diskAccess().catch(() => undefined);
    if (generation !== this.generation || this.disposed) return;
    if (result?.code === "OK" && result.data) this.store.disk = result.data.fullDiskAccess;
  }

  async retry() {
    if (this.disposed || this.starting) return;
    if (this.store.phase === "readFailed") return this.sync();
    if (this.store.phase !== "failed" && this.store.phase !== "standby") return;
    this.starting = true;
    this.store.phase = "initializing";
    ++this.generation;
    if (this.viewers && this.bridge.initialization) this.timer = setTimeout(this.refresh, 1000);
    const reply = await this.bridge.start(this.accountId).catch(() => undefined);
    this.starting = false;
    if (!this.disposed) await this.sync(reply?.code !== "OK");
  }

  async openDiskSettings() {
    if (this.disposed || this.store.phase !== "started" || this.store.disk !== "denied") return;
    const id = this.store.computerId;
    this.store.disk = "opening";
    const result = await this.bridge.openDiskSettings(this.accountId).catch(() => undefined);
    if (this.disposed || this.store.computerId !== id) return;
    this.store.disk = result?.code === "OK" && result.data?.fullDiskAccess === "granted" ? "granted" : "denied";
  }

  async refreshConnectionPath() {
    if (this.disposed || this.store.phase !== "started" || !this.store.computerId) return;
    const id = this.store.computerId;
    const result = await this.bridge.status().catch(() => undefined);
    if (this.disposed || this.store.computerId !== id || this.store.phase !== "started") return;
    this.store.connectionPath =
      result?.code === "OK" && result.data?.registration?.computerId === id
        ? result.data.connectionPath
        : undefined;
  }
}
