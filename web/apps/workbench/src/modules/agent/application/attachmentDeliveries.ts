import type { Thread } from "@dokod/sdk";
import { deliveringReplies, deliveryIn, type AttachmentDelivery, type DeliveringReply } from "../domain/attachmentDelivery";
import type { ConversationMessage } from "../domain/models";
import type { DokodPort } from "../ports/dokodPort";
import { withinWait } from "./localRunFilesService";

const MAX_QUERIES = 3;
const MAX_THREADS = 50;
/** What a Task shows when it opens: the newest messages, without tool calls. */
const QUERY = { viewMode: "dialogue", pageSize: 96, maxBodyBytes: 2048 } as const;

export interface DeliveredAttachment {
  readonly id: string;
  readonly threadId?: string;
  readonly name: string;
  readonly sizeBytes?: string;
  readonly sha256?: string;
  readonly createdAt?: string;
}

/** What dokod names the picture it takes of a delivered page. */
const PAGE_SCREENSHOT = "screenshot.webp";

type TaskThread = Pick<Thread, "origin" | "workspaceComputerId">;

interface Conversation {
  readonly thread?: TaskThread;
  readonly messages: readonly ConversationMessage[];
  readonly runs: Parameters<typeof deliveringReplies>[1];
  /** When it was read, Unix ms; 0 when it may have missed messages since. */
  readonly readAt: number;
}

interface Page {
  readonly thread?: TaskThread;
  readonly replies: readonly DeliveringReply[];
  readonly readAt: number;
}

interface Query {
  readonly waiters: Set<{ until: number }>;
  /** Used once nobody waits any more, for the next Task to have its turn. */
  readonly stopped: AbortController;
  readonly page: Promise<Page | null>;
}

/** What this page already knows. */
interface Known {
  thisComputerId(): string | null;
  thread(id: string): TaskThread | undefined;
  conversations(threadId: string): Iterable<Conversation>;
  output(attachmentId: string): { readonly runId: string; readonly path: string } | undefined;
  /** Whether it is the picture dokod took of a delivered page, which no reply delivers. */
  screenshot(attachmentId: string): boolean;
}

/**
 * Finds the Task reply that delivered an attachment the main conversation shows: in what this page
 * has already loaded, or else in the newest messages of that Task, read once for all its files.
 */
export class AttachmentDeliveries {
  private readonly pages = new Map<string, Page>();
  private readonly queries = new Map<string, Query>();
  private readonly waiting: Array<() => void> = [];
  private running = 0;

  constructor(
    private readonly port: Pick<DokodPort, "snapshot">,
    private readonly known: Known,
    private readonly signal: AbortSignal,
  ) {}

  /** Whether a Task on this Mac may have delivered it. Reads nothing, so a card can ask while it renders. */
  possible({ id, threadId, name, sizeBytes, sha256 }: DeliveredAttachment): boolean {
    if (this.signal.aborted || !threadId || !sha256 || !Number(sizeBytes) || this.known.screenshot(id)) return false;
    // A link can show the picture before anything about its page is known.
    if (name === PAGE_SCREENSHOT && !this.known.output(id)) return false;
    return this.worksHere(this.known.thread(threadId));
  }

  private worksHere(thread: TaskThread | undefined): boolean {
    const here = this.known.thisComputerId();
    if (here === "") return false;
    if (!thread) return true;
    if (thread.origin === "router" || thread.origin === "guest") return false;
    return here === null || !thread.workspaceComputerId || thread.workspaceComputerId === here;
  }

  /** The caller stops waiting at `until`, or before when `signal` says so. */
  async find({ id, threadId, name, createdAt }: DeliveredAttachment, until: number, signal: AbortSignal): Promise<AttachmentDelivery | null> {
    if (!threadId) return null;
    const file = { threadId, name, output: this.known.output(id) };
    const search = (replies: readonly DeliveringReply[]) => deliveryIn(replies, file, this.known.thisComputerId());
    // A reply is done before its files are attached. In what was read earlier, a file of that name is an older one.
    const created = Date.parse(createdAt ?? "");
    const covers = (through: number) => created <= through;
    // A Task may have moved here since an older snapshot. Only current metadata can rule that out.
    const current = this.known.thread(threadId);
    const staleLocation = (thread: TaskThread | undefined, through: number) =>
      !current && thread?.origin === "task" && created > through && !this.worksHere(thread);
    for (const { thread, messages, runs, readAt } of this.known.conversations(threadId)) {
      const through = Math.max(readAt, Number(messages.at(-1)?.updatedAtUnixMs ?? 0));
      if (staleLocation(thread, through)) continue;
      if (!this.worksHere(current ?? thread)) return null;
      const found = search(deliveringReplies(messages, runs));
      if (found !== undefined && (file.output || covers(through))) return found;
    }
    const read = this.pages.get(threadId);
    if (read && !staleLocation(read.thread, read.readAt)) {
      if (!this.worksHere(current ?? read.thread)) return null;
      const found = search(read.replies);
      if (covers(read.readAt) || (file.output && found !== undefined)) return found ?? null;
    }
    const page = await this.read(threadId, until, signal);
    return page && this.worksHere(page.thread) ? search(page.replies) ?? null : null;
  }

  private async read(threadId: string, until: number, signal: AbortSignal): Promise<Page | null> {
    const remaining = until - Date.now();
    if (signal.aborted || remaining <= 0) return null;
    const query = this.queries.get(threadId) ?? this.start(threadId);
    const waiter = { until };
    query.waiters.add(waiter);
    const leave = () => {
      if (query.waiters.delete(waiter) && !query.waiters.size) this.stop(threadId, query);
    };
    signal.addEventListener("abort", leave, { once: true });
    try {
      return await withinWait(query.page, remaining);
    } finally {
      signal.removeEventListener("abort", leave);
      leave();
    }
  }

  private start(threadId: string): Query {
    const query: Query = {
      waiters: new Set(),
      stopped: new AbortController(),
      page: Promise.resolve().then(() => this.query(threadId, query)).finally(() => this.stop(threadId, query)),
    };
    this.queries.set(threadId, query);
    return query;
  }

  private stop(threadId: string, query: Query): void {
    query.stopped.abort();
    if (this.queries.get(threadId) === query) this.queries.delete(threadId);
  }

  private async query(threadId: string, query: Query): Promise<Page | null> {
    if (this.running >= MAX_QUERIES) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.running += 1;
    try {
      const signal = AbortSignal.any([this.signal, query.stopped.signal]);
      const readAt = Date.now();
      if (signal.aborted || ![...query.waiters].some(({ until }) => until > readAt)) return null;
      const { thread, messages, runs } = await this.port.snapshot(threadId, undefined, signal, QUERY);
      if (signal.aborted) return null;
      const page: Page = { thread, replies: deliveringReplies(messages, runs), readAt };
      this.pages.delete(threadId);
      this.pages.set(threadId, page);
      if (this.pages.size > MAX_THREADS) this.pages.delete(this.pages.keys().next().value!);
      return page;
    } catch {
      // The upload is shown.
      return null;
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running -= 1;
    }
  }
}
