import type { createHomeOutputs, HomeOutputsHost } from "../homeOutputsComposition";
import type { HomeOutputsController } from "../contract";
import type { HomeOutputsService } from "./home-outputs-service";

type CreateHomeOutputs = typeof createHomeOutputs;

/**
 * What Home holds of the Outputs tab before it is used. The tab is off by
 * default, so what reads, previews and opens outputs is downloaded with the
 * panel, or by `prewarm` once the tab is on.
 */
export class HomeOutputsEntry {
  declare readonly _serviceBrand: undefined;

  private readonly host: HomeOutputsHost;
  private readonly load: () => Promise<CreateHomeOutputs>;
  private opened: HomeOutputsService | null = null;
  private disposed = false;

  constructor(host: HomeOutputsHost, load: () => Promise<CreateHomeOutputs>) {
    this.host = host;
    this.load = load;
  }

  /** Whether the list has been read. */
  get loaded(): boolean {
    return this.opened?.store.loaded ?? false;
  }

  /** Opens the service once; later calls return the same one. */
  open(create: CreateHomeOutputs): HomeOutputsController {
    return (this.opened ??= create(this.host));
  }

  /** Reads the list ahead of the first open. Silent on failure: opening the tab loads as usual. */
  async prewarm(stillWanted: () => boolean): Promise<void> {
    try {
      const create = await this.load();
      if (!this.disposed && stillWanted()) this.open(create).prewarm();
    } catch {
      // The panel brings the same code and reports its own failure.
    }
  }

  dispose(): void {
    this.disposed = true;
    this.opened?.dispose();
  }
}
