import type { WorkRegion } from "@dokod/sdk";
import { proxy, subscribe } from "valtio/vanilla";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import { cloudComputers, type ComputerRecord, type IComputerDirectory } from "../../computer-directory/contract";
import type { WorkRegionService as WorkRegionServiceContract, WorkRegionState } from "../contract";
import type { WorkRegionPort } from "../ports/workRegionPort";

type MutableState = { -readonly [Key in keyof WorkRegionState]: WorkRegionState[Key] };

export class WorkRegionService implements WorkRegionServiceContract {
  declare readonly _serviceBrand: undefined;
  private readonly state = proxy<MutableState>({ status: "idle", workRegion: "", workRegions: [], error: "" });
  readonly store: WorkRegionState = this.state;
  private readonly port: WorkRegionPort;
  private readonly computers: Pick<IComputerDirectory, "store">;
  private readonly lifetime = new AbortController();
  private readonly unsubscribe: () => void;
  private reading: Promise<void> | null = null;

  constructor(port: WorkRegionPort, computers: Pick<IComputerDirectory, "store">) {
    this.port = port;
    this.computers = computers;
    this.unsubscribe = subscribe(computers.store.directory, () => this.resolve());
  }

  load(): Promise<void> {
    return this.read().catch(() => {});
  }

  /** The region to create a Cloud Computer in; fails when the regions cannot be read. */
  async forNewComputer(): Promise<WorkRegion | ""> {
    await this.read();
    return this.state.workRegion;
  }

  dispose(): void {
    this.unsubscribe();
    this.lifetime.abort();
  }

  private read(): Promise<void> {
    if (this.state.status === "ready") return Promise.resolve();
    this.reading ??= (async () => {
      this.state.status = "loading";
      this.state.error = "";
      try {
        this.state.workRegions = await this.port.read(this.lifetime.signal);
        this.resolve();
        this.state.status = "ready";
      } catch (error) {
        this.state.status = "error";
        this.state.error = errorMessage(error, t("common.workRegion.loadFailed"));
        throw error;
      } finally {
        this.reading = null;
      }
    })();
    return this.reading;
  }

  private resolve(): void {
    const { workRegions } = this.state;
    // A Cloud Computer sleeps when idle and reports each time it wakes, so the last report tells when it was used.
    const usedAt = (computer: ComputerRecord) => Date.parse(computer.lastSeen || computer.createdAt);
    const recent = [...cloudComputers(this.computers.store)]
      .sort((left, right) => usedAt(right) - usedAt(left))
      .find((computer) => computer.workRegion && workRegions.includes(computer.workRegion));
    this.state.workRegion = recent?.workRegion || workRegions[0] || "";
  }
}
