import { proxy } from "valtio/vanilla";
import type {
  MatterConversationReply,
  MatterDetail,
  MatterSummary,
  RealtimeHintSubscription,
  ThreadPublishedFilePreview,
} from "@dokod/sdk";
import type { createAssistantMattersClient } from "@dokod/sdk/assistant-matters";
import type { MatterLocateSource } from "../../../shared/chat/bubbleMatterContext";
import type { AssistantMattersController } from "./matters-controller";

export type AssistantMattersClient = ReturnType<typeof createAssistantMattersClient>;
export type ConnectMattersClient = (create: typeof createAssistantMattersClient) => AssistantMattersClient;
export type ReadTaskPublishedFiles = (
  threadId: string,
  signal: AbortSignal,
) => Promise<readonly ThreadPublishedFilePreview[]>;

export interface MattersStoreSnapshot {
  readonly loaded: boolean;
  readonly loading: boolean;
  readonly error: string;
  readonly active: readonly MatterSummary[];
  readonly activeTotalCount: number;
  readonly recent: readonly MatterSummary[];
  readonly recentTotalCount: number;
  readonly nextRecentCursor: string;
  readonly loadingMoreRecent: boolean;
  readonly archived: readonly MatterSummary[];
  readonly nextArchivedCursor: string;
  readonly archivedLoaded: boolean;
  readonly loadingArchived: boolean;
  readonly selectedMatterId: string;
  readonly detailById: Readonly<Record<string, MatterDetail>>;
  readonly detailLoading: boolean;
  readonly detailError: string;
  readonly sliceById: Readonly<Record<string, MatterConversationReply>>;
  readonly sliceLoading: boolean;
  readonly sliceError: string;
  readonly loadingMoreSlice: boolean;
  /** The message to land on, set as soon as it is asked for; the page that holds it may still be loading. */
  readonly sliceLocateTarget?: {
    readonly matterId: string;
    readonly messageId: string;
    readonly inputId?: string;
    readonly revision: number;
    /** Every page that may hold it was read without finding it. */
    readonly missing?: boolean;
  };
  /** The timeline entry to scroll to and highlight once. */
  readonly milestoneLocateTarget?: {
    readonly matterId: string;
    readonly milestoneId: string;
  };
  readonly busyById: Readonly<Record<string, boolean>>;
}

export type MutableMattersStore = {
  -readonly [K in keyof MattersStoreSnapshot]: MattersStoreSnapshot[K] extends readonly (infer T)[]
    ? T[]
    : MattersStoreSnapshot[K];
};

export interface MattersRealtimeSource {
  onRealtimeHint<
    N extends
      | "dokod.assistant.matter.changed"
      | "dokod.router.state.changed"
      | "dokod.thread.changed"
      | "dokod.task.pull_requests.changed"
      | "dokod.thread.run.outputs.changed",
  >(
    name: N,
    handlers: RealtimeHintSubscription<N>,
  ): () => void;
}

/** The composer drafts kept for each Matter. */
export interface MatterDrafts {
  leave(): void;
  /** `to` is "" for the draft of the whole conversation. */
  move(from: string, to: string): void;
}

export function createMattersState(): MutableMattersStore {
  return proxy<MutableMattersStore>({
  loaded: false,
  loading: false,
  error: "",
  active: [],
  activeTotalCount: 0,
  recent: [],
  recentTotalCount: 0,
  nextRecentCursor: "",
  loadingMoreRecent: false,
  archived: [],
  nextArchivedCursor: "",
  archivedLoaded: false,
  loadingArchived: false,
  selectedMatterId: "",
  detailById: {},
  detailLoading: false,
  detailError: "",
  sliceById: {},
  sliceLoading: false,
  sliceError: "",
  loadingMoreSlice: false,
  busyById: {},
});
}

/**
 * The Matters state every page shares. Matters are behind a developer switch, so
 * what reads and changes them is downloaded with the Matters panel: before the
 * panel opens there is no controller, and no Matter is selected.
 */
export class AssistantMattersService {
  declare readonly _serviceBrand: undefined;
  private readonly state = createMattersState();
  readonly store: MattersStoreSnapshot = this.state;
  controller: AssistantMattersController | null = null;

  private readonly connect: ConnectMattersClient;
  private readonly realtime?: MattersRealtimeSource;
  private readonly drafts?: MatterDrafts;
  private readonly readTaskPublishedFiles?: ReadTaskPublishedFiles;
  private pendingOpen: {
    readonly matterId: string;
    readonly locate?: MatterLocateSource;
  } | null = null;

  constructor(
    connect: ConnectMattersClient,
    realtime?: MattersRealtimeSource,
    drafts?: MatterDrafts,
    readTaskPublishedFiles?: ReadTaskPublishedFiles,
  ) {
    this.connect = connect;
    this.realtime = realtime;
    this.drafts = drafts;
    this.readTaskPublishedFiles = readTaskPublishedFiles;
  }

  /** Opens a Matter immediately when the controller is ready, or queues it until the panel mounts. */
  requestOpenMatter(matterId: string, locate?: MatterLocateSource): void {
    const id = matterId.trim();
    if (!id) return;
    if (this.controller) {
      this.pendingOpen = null;
      this.controller.selectMatter(id, locate);
      return;
    }
    this.pendingOpen = { matterId: id, locate };
  }

  /** Opens the controller once; later calls return the same one. */
  open(
    Controller: typeof AssistantMattersController,
    createClient: typeof createAssistantMattersClient,
  ): AssistantMattersController {
    const ctrl = (this.controller ??= new Controller(
      this.state,
      this.connect(createClient),
      this.realtime,
      this.drafts,
      undefined,
      this.readTaskPublishedFiles,
    ));
    if (this.pendingOpen) {
      const pending = this.pendingOpen;
      this.pendingOpen = null;
      ctrl.selectMatter(pending.matterId, pending.locate);
    }
    return ctrl;
  }

  exitMatter(): void {
    this.controller?.exitMatter();
  }

  deactivate(): void {
    this.controller?.deactivate();
  }

  dispose(): void {
    this.controller?.dispose();
  }
}
