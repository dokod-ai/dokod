import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const STUBS: Record<string, string> = {
  "/i18n":
    "data:text/javascript,export function t(key){return key;} export function formatLocaleNumber(n){return String(n);} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}",
  "@dokod/ui-system/components/sonner": "data:text/javascript,export const toast = { error(){}, success(){} };",
  "/localReadCache":
    "data:text/javascript,export async function readLocalReadCache(){return null;} export function writeLocalReadCache(){} export function getLocalReadCacheAccount(){return '';} export function getLocalReadCacheClearGeneration(){return 0;} export function isLocalReadCacheAccountCurrentForPersist(){return true;} export function onLocalReadCacheCleared(){return () => {};}",
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = Object.keys(STUBS).find((suffix) => specifier.endsWith(suffix));
    if (stub) return { url: STUBS[stub]!, shortCircuit: true };
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});
const { ThreadService } = await import("./threadService.ts");

const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
/** One projection frame in Node, where there is no requestAnimationFrame. */

const PER_ROUND = 5;
interface Row {
  id: string; threadId: string; runId: string; role: string; kind: string; status: string; ordinal: string;
  version: string; textBody: { text: string };
}
interface Round { id: string; state: string; order: string; errorClass?: string }

/** A conversation the way the server keeps it: whole history, paged by "before this ordinal" cursors. */
class FakeServer {
  readonly rows: Row[] = [];
  readonly runs = new Map<string, Round>();
  readonly requests: string[] = [];
  changeCursor = 10;
  holdContext: Promise<void> | null = null;
  holdHistory: Promise<void> | null = null;
  failContext = false;
  contextAnswer: ((page: Record<string, unknown>) => Record<string, unknown>) | null = null;
  readonly thread: { id: string; title: string; status: string; origin: string };
  readonly service: InstanceType<typeof ThreadService>;
  idle = true;
  keepFrom = 0;
  constructor(origin: "router" | "task", rounds: number) {
    this.thread = { id: `thread-${origin}`, title: "Long", status: "open", origin };
    for (let round = 0; round < rounds; round += 1) this.addRound(round);
    this.service = new ThreadService(
      this.port() as never, this.thread as never, "client", () => undefined, () => undefined, () => true,
    );
  }
  addRound(round: number, state = "completed"): { run: Round; rows: Row[] } {
    const run = { id: `run-${round}`, state, order: String(round + 1) };
    this.runs.set(run.id, run);
    const rows = Array.from({ length: PER_ROUND }, (_, index): Row => ({
      id: `m-${round}-${index}`,
      threadId: this.thread.id,
      runId: run.id,
      role: index === 0 ? "user" : "assistant",
      kind: index > 0 && index < PER_ROUND - 1 ? "tool_call" : "text",
      status: "completed",
      ordinal: String(this.rows.length + index + 1),
      version: "1",
      textBody: { text: `${round}/${index}` },
    }));
    this.rows.push(...rows);
    return { run, rows };
  }
  private page(rows: readonly Row[], hasMore: boolean) {
    const copies = rows.map((row) => ({ ...row }));
    const runIds = new Set(rows.map((row) => row.runId));
    return {
      thread: this.thread,
      changeCursor: String(this.changeCursor),
      messages: copies,
      runs: [...this.runs.values()].filter((run) => runIds.has(run.id)).map((run) => ({ run: { ...run } })),
      interactions: [],
      hasMore,
      nextHistoryCursor: hasMore ? `before-${rows[0]!.ordinal}` : "",
    };
  }
  /** Pages of the dialogue view list only what was said; live changes carry everything. */
  listed(viewMode?: string) {
    return viewMode === "dialogue" ? this.rows.filter((row) => row.kind === "text") : this.rows;
  }
  private before(ordinal: number, size: number, viewMode?: string) {
    const older = this.listed(viewMode).filter((row) => Number(row.ordinal) < ordinal);
    return this.page(older.slice(-size), older.length > size);
  }
  private port() {
    return {
      thread: async () => this.thread,
      snapshot: async (_id: string, cursor?: string, _signal?: AbortSignal, options?: { pageSize?: number; viewMode?: string }) => {
        this.requests.push(cursor ?? "latest");
        const before = cursor ? Number(cursor.slice("before-".length)) : Number.POSITIVE_INFINITY;
        const page = this.before(before, options?.pageSize ?? 30, options?.viewMode);
        if (cursor && this.holdHistory) await this.holdHistory;
        return page;
      },
      messageContext: async (_id: string, messageId: string, _signal: AbortSignal, options?: { pageSize?: number; viewMode?: string }) => {
        this.requests.push(`context:${messageId}`);
        assert.equal(options?.pageSize, 1);
        if (this.holdContext) await this.holdContext;
        if (this.failContext) throw new Error("offline");
        const row = this.rows.find((item) => item.id === messageId)!;
        const page = this.before(Number(row.ordinal) + 1, 1, options?.viewMode);
        return this.contextAnswer ? this.contextAnswer(page) : page;
      },
      queuedInputs: async () => ({ queuedInputs: [] }),
      demand: async () => ({ expiresAt: new Date(Date.now() + 180_000).toISOString() }),
      releaseDemand: async () => undefined,
      changes: async (_id: string, after: string) => ({
        changes: [], afterCursor: after, throughCursor: String(this.changeCursor), hasMore: false,
      }),
    };
  }
  push(...changes: Record<string, unknown>[]) {
    const afterCursor = String(this.changeCursor);
    const stamped = changes.map((change) => ({ ...change, cursor: String((this.changeCursor += 1)) }));
    this.service.receive([
      { threadId: this.thread.id, afterCursor, throughCursor: String(this.changeCursor), changes: stamped },
    ] as never);
  }
  pushRound(round: number, state = "completed") {
    const { run, rows } = this.addRound(round, state);
    this.push({ run: { run: { ...run } } }, ...rows.map((message) => ({ message: { ...message } })));
  }
  /** Everything pushed so far has reached what the page draws from. */
  async drawn() {
    const service = this.service as unknown as {
      cursor: string; syncing: unknown; syncAgain: boolean; canonicalProjectionDirty: boolean; pendingProjectionFrame: unknown;
    };
    const settled = () =>
      service.cursor === String(this.changeCursor) && !service.syncing && !service.syncAgain &&
      !service.canonicalProjectionDirty && service.pendingProjectionFrame === null;
    for (let waited = 0; !settled(); waited += 5) {
      assert.ok(waited < 5_000, "the pushed changes never arrived");
      await wait(5);
    }
  }
  get held() {
    return this.service.store.messages.map((message) => message.id);
  }
  /** Opens at the latest page and receives `rounds` more rounds live. */
  async openAndReceive(rounds = 60) {
    await this.service.open(this.thread as never, undefined, this.thread.origin === "router" ? "dialogue" : "outline");
    await wait(20);
    this.service.guardTrim(() =>
      this.idle ? (first) => Number(first.ordinal) <= (this.keepFrom || Number.POSITIVE_INFINITY) : null,
    );
    const first = this.runs.size;
    for (let round = first; round < first + rounds; round += 1) this.pushRound(round);
    await this.drawn();
  }
  expectContiguous() {
    const ordinals = this.service.store.messages.map((message) => Number(message.ordinal));
    assert.ok(ordinals.every((ordinal, index) => index === 0 || ordinal > ordinals[index - 1]!), "a repeat or wrong order");
    const held = new Set(this.held);
    const missing = this.listed(this.thread.origin === "router" ? "dialogue" : "outline")
      .filter((row) => Number(row.ordinal) > ordinals[0]! && !held.has(row.id));
    assert.deepEqual(missing.map((row) => row.id), [], "a gap");
    assert.equal(ordinals.at(-1), this.rows.length);
  }
  async readBackToStart() {
    for (let turn = 0; this.service.store.hasMore && turn < 60; turn += 1) {
      await this.service.older();
      assert.equal(this.service.store.olderError, "");
    }
    assert.equal(this.service.store.hasMore, false);
    this.expectContiguous();
    assert.equal(this.held[0], this.rows[0]!.id);
  }
}

async function withServer(
  run: (server: FakeServer) => Promise<void>, origin: "router" | "task" = "task", rounds = 40,
) {
  const server = new FakeServer(origin, rounds);
  try {
    await run(server);
  } finally {
    server.service.dispose();
  }
}
type Internals = { stopRequestedAt: Map<string, number>; sendRequest: Promise<void> | null };

describe("letting go of early messages of a conversation left open", { concurrency: true }, () => {
  for (const origin of ["router", "task"] as const) {
    it(`${origin}: drops early whole rounds and reads them back without a gap or repeat`, () =>
      withServer(async (server) => {
        await server.openAndReceive();
        const before = server.held.length;
        assert.ok(server.service.trimDue && before > 300);
        await server.service.trimOldMessages();
        assert.equal(server.held.length, 120);
        assert.equal(server.held[0], "m-76-0", "the cut is where a round starts");
        assert.equal(server.service.store.runs.length, 24);
        assert.equal(server.service.store.hasMore, true);
        assert.equal(server.service.trimDue, false);
        server.expectContiguous();
        await server.readBackToStart();
        assert.equal(server.service.store.runs.length, server.runs.size);
      }, origin));
  }

  it("router: trims at rounds that start with a message its pages do not list", () =>
    withServer(async (server) => {
      await server.openAndReceive(0);
      for (let round = 40; round < 100; round += 1) {
        const { run, rows } = server.addRound(round);
        rows[0]!.kind = "native_wake";
        server.push({ run: { run: { ...run } } }, ...rows.map((message) => ({ message: { ...message } })));
      }
      await server.drawn();
      await server.service.trimOldMessages();
      assert.equal(server.held.length, 120);
      await server.readBackToStart();
    }, "router"));

  it("stays bounded over many rounds", () =>
    withServer(async (server) => {
      await server.openAndReceive(0);
      let most = 0;
      for (let round = 40; round < 340; round += 1) {
        server.pushRound(round);
        if (round % 10 === 0) {
          await server.drawn();
          await server.service.trimOldMessages();
          most = Math.max(most, server.held.length);
          server.expectContiguous();
        }
      }
      assert.ok(most <= 330, `held ${most}`);
      await server.readBackToStart();
    }));

  it("does nothing before 150 live messages or at 200 held or fewer", () =>
    withServer(async (server) => {
      await server.openAndReceive(29);
      assert.equal(server.service.trimDue, false);
      await server.service.trimOldMessages();
      assert.ok(!server.requests.some((request) => request.startsWith("context:")));
    }));

  const blockers: Record<string, (server: FakeServer) => void> = {
    "a view that is not idle": (server) => { server.idle = false; },
    "a running reply": (server) => server.pushRound(500, "running"),
    "a stop still being confirmed": (server) => {
      (server.service as unknown as Internals).stopRequestedAt.set("run-1", Date.now());
    },
    "a queued message": (server) => { server.service.store.queuedInputs = [{ id: "q" }] as never; },
    "a message being sent": (server) => { server.service.store.pendingInputs = [{ id: "p", status: "sending", attachments: [] }] as never; },
    "a message whose outcome is unknown": (server) => { server.service.store.sendUnconfirmed = true; },
    "a pending confirmation": (server) => {
      server.service.store.interactions = [{ id: "i", runId: "run-99", status: "pending" }] as never;
    },
    "history focus": (server) => { server.service.store.historyFocus = "m-1-0"; },
    "a jump being located": (server) => { server.service.store.locatingMessage = true; },
    "older messages being read": (server) => { server.service.store.loadingOlder = true; },
    "a connection not caught up": (server) => { server.service.store.liveSynced = false; },
    "updates not drawn yet": (server) => server.push({ message: { ...server.rows.at(-1)!, version: "2" } }),
  };
  for (const [name, block] of Object.entries(blockers)) {
    it(`keeps everything with ${name}`, () =>
      withServer(async (server) => {
        await server.openAndReceive();
        block(server);
        const held = server.service.store.messages.length;
        await server.service.trimOldMessages();
        assert.equal(server.service.store.messages.length, held);
        assert.ok(!server.requests.some((request) => request.startsWith("context:")));
        assert.equal(server.service.trimDue, true, "the next quiet moment can still trim");
      }));
  }

  it("keeps a message being replied to, and what a view still needs", () =>
    withServer(async (server) => {
      await server.openAndReceive();
      server.service.store.replyTo = { target: { messageId: "m-50-4", version: "1" }, excerpt: "" } as never;
      await server.service.trimOldMessages();
      assert.equal(server.held[0], "m-50-0", "cuts before the round being replied to");
      server.expectContiguous();
    }));

  it("keeps a published channel reply being replied to, which has its own id", () =>
    withServer(async (server) => {
      await server.openAndReceive();
      const row = Object.assign(server.rows.find((item) => item.id === "m-50-4")!, {
        kind: "reference", version: "2", reference: { refKind: "router_reply", refId: "r1" },
      });
      server.push({ message: { ...row } });
      await server.drawn();
      server.service.store.replyTo = { target: { messageId: "channel-reply:r1", version: "0" }, excerpt: "" } as never;
      await server.service.trimOldMessages();
      assert.equal(server.held[0], "m-50-0");
      server.expectContiguous();
    }));

  it("trims after all when asked again while a request that something interrupted is under way", () =>
    withServer(async (server) => {
      await server.openAndReceive();
      let release!: () => void;
      server.holdContext = new Promise((resolve) => { release = resolve; });
      const first = server.service.trimOldMessages();
      server.pushRound(500);
      await server.drawn();
      const second = server.service.trimOldMessages();
      release();
      await Promise.all([first, second]);
      assert.equal(server.held.length, 120);
      server.expectContiguous();
    }));

  it("cuts earlier when a view still needs a message", () =>
    withServer(async (server) => {
      await server.openAndReceive();
      server.keepFrom = Number(server.rows.find((row) => row.id === "m-60-0")!.ordinal);
      await server.service.trimOldMessages();
      assert.equal(server.held[0], "m-60-0");
    }));

  it("never cuts inside a very long round", () =>
    withServer(async (server) => {
      await server.openAndReceive(5);
      const { run, rows } = server.addRound(45);
      const long = Array.from({ length: 200 }, (_, index) => ({
        ...rows[1]!, id: `long-${index}`, ordinal: String(server.rows.length + index + 1),
      }));
      server.rows.push(...long);
      server.push({ run: { run } }, ...[...rows, ...long].map((message) => ({ message: { ...message } })));
      await server.drawn();
      await server.service.trimOldMessages();
      assert.equal(server.held[0], "m-45-0");
      assert.equal(server.held.length, 205);
    }));

  const interruptions: Record<string, (server: FakeServer) => Promise<void> | void> = {
    "a message arrives": async (server) => { server.pushRound(500); await server.drawn(); },
    "a round starts": async (server) => { server.pushRound(500, "running"); await server.drawn(); },
    "the reader leaves the end": (server) => { server.idle = false; },
    "the conversation is left and opened again": async (server) => {
      server.service.pauseLive(true);
      await server.service.open(server.thread as never, undefined, "outline");
    },
    "it is synchronized again": (server) => server.service.refresh(),
  };
  for (const [name, interrupt] of Object.entries(interruptions)) {
    it(`gives up when ${name} while the way back is read`, () =>
      withServer(async (server) => {
        await server.openAndReceive();
        let release!: () => void;
        server.holdContext = new Promise((resolve) => { release = resolve; });
        const trimming = server.service.trimOldMessages();
        await interrupt(server);
        const held = [...server.held];
        release();
        await trimming;
        assert.deepEqual(server.held, held);
        server.expectContiguous();
        // The chance is kept: once quiet, it trims.
        server.holdContext = null;
        server.idle = true;
        if (name === "a round starts") {
          server.push({ run: { run: { ...server.runs.get("run-500")!, state: "completed" } } });
          await server.drawn();
        }
        if (server.service.trimDue) {
          await server.service.trimOldMessages();
          assert.ok(server.held.length < held.length);
        }
        await server.readBackToStart();
      }));
  }

  it("keeps everything when the way back cannot be read or names another message", () =>
    withServer(async (server) => {
      await server.openAndReceive();
      const held = [...server.held];
      server.failContext = true;
      await server.service.trimOldMessages();
      server.failContext = false;
      server.contextAnswer = (page) => ({ ...page, messages: [{ ...(page.messages as Row[])[0], id: "other" }] });
      await server.service.trimOldMessages();
      server.contextAnswer = (page) => ({ ...page, hasMore: false, nextHistoryCursor: "" });
      await server.service.trimOldMessages();
      assert.deepEqual(server.held, held);
      assert.equal(server.service.store.error, "");
      server.contextAnswer = null;
      await server.service.trimOldMessages();
      assert.equal(server.held.length, 120);
    }));

  it("does not append an update to a message it let go, and reads the new version back", () =>
    withServer(async (server) => {
      await server.openAndReceive();
      await server.service.trimOldMessages();
      // One page up is buffered with the old version before the update arrives.
      server.service.prefetchOlder();
      await wait(20);
      assert.equal(server.service.hasPrefetchedOlder(), true);
      const old = server.rows.find((row) => row.id === "m-75-4")!;
      Object.assign(old, { version: "2", textBody: { text: "edited" } });
      server.push({ message: { ...old } }, { run: { run: { ...server.runs.get("run-75")! } } });
      await server.drawn();
      server.expectContiguous();
      assert.equal(server.held.length, 120);
      assert.equal(server.service.store.runs.at(-1)!.run.id, "run-99", "an early run never becomes the latest");
      await server.readBackToStart();
      assert.equal(server.service.store.messages.find((message) => message.id === old.id)!.version, "2");
    }));

  for (const [name, arrivesFirst] of [["while", true], ["just after", false]] as const) {
    it(`ends with the new version of a message that changed ${name} its page was read`, () =>
      withServer(async (server) => {
        await server.openAndReceive();
        await server.service.trimOldMessages();
        let release!: () => void;
        server.holdHistory = new Promise((resolve) => { release = resolve; });
        const reading = server.service.older();
        await wait(5);
        const old = server.rows.find((row) => row.id === "m-75-4")!;
        const change = () => {
          Object.assign(old, { version: "2" });
          server.push({ message: { ...old } });
          return server.drawn();
        };
        if (arrivesFirst) await change();
        server.holdHistory = null;
        release();
        await reading;
        if (!arrivesFirst) await change();
        assert.equal(server.service.store.loadingOlder, false);
        assert.equal(server.service.store.messages.find((message) => message.id === old.id)!.version, "2");
        server.expectContiguous();
      }));
  }

  it("reads a page once while something let go keeps changing", () =>
    withServer(async (server) => {
      await server.openAndReceive();
      await server.service.trimOldMessages();
      const cursor = `before-${server.service.store.messages[0]!.ordinal}`;
      let release!: () => void;
      server.holdHistory = new Promise((resolve) => { release = resolve; });
      const reading = server.service.older();
      const old = server.rows.find((row) => row.id === "m-75-2")!;
      const run = server.runs.get("run-75")!;
      for (let version = 2; version <= 5; version += 1) {
        Object.assign(old, { version: String(version) });
        Object.assign(run, { errorClass: `E${version}` });
        server.push({ message: { ...old } }, { run: { run: { ...run } } });
        await server.drawn();
      }
      release();
      await reading;
      assert.equal(server.requests.filter((request) => request === cursor).length, 1);
      assert.equal(server.service.store.loadingOlder, false);
      assert.equal(server.service.store.messages.find((message) => message.id === old.id)!.version, "5");
      assert.equal(
        (server.service.store.runs.find((item) => item.run.id === run.id)!.run as unknown as Round).errorClass, "E5",
      );
      server.expectContiguous();
      // Dropped again and changed since, it comes back as the server has it.
      server.holdHistory = null;
      Object.assign(old, { version: "6" });
      server.push({ message: { ...old } });
      for (let round = 100; round < 140; round += 1) server.pushRound(round);
      await server.drawn();
      await server.service.trimOldMessages();
      assert.equal(server.held.includes(old.id), false);
      await server.readBackToStart();
      assert.equal(server.service.store.messages.find((message) => message.id === old.id)!.version, "6");
    }));

  it("keeps the version a page was read with when it is newer than the last change received", () =>
    withServer(async (server) => {
      await server.openAndReceive();
      await server.service.trimOldMessages();
      server.service.prefetchOlder(5);
      await wait(20);
      assert.equal(server.service.hasPrefetchedOlder(), true);
      const old = server.rows.find((row) => row.id === "m-60-2")!;
      Object.assign(old, { version: "2", status: "running" });
      server.push({ message: { ...old } });
      await server.drawn();
      Object.assign(old, { version: "3", status: "completed" });
      while (!server.held.includes(old.id)) await server.service.older();
      assert.equal(server.service.store.messages.find((message) => message.id === old.id)!.version, "3");
    }));

  it("leaves no gap when messages caught up after a disconnect arrived out of order", () =>
    withServer(async (server) => {
      await server.openAndReceive(35);
      // The previous round went on after the next one had started: 380, 383, 382, 384 is the order they arrive in.
      const late = server.addRound(75);
      const next = server.addRound(76);
      const [lateRow, startRow] = [late.rows.at(-1)!, next.rows[0]!];
      [lateRow.ordinal, startRow.ordinal] = [startRow.ordinal, lateRow.ordinal];
      server.rows.sort((a, b) => Number(a.ordinal) - Number(b.ordinal));
      server.push(...[late, next].flatMap(({ run, rows }) => [
        { run: { run: { ...run } } }, ...rows.map((message) => ({ message: { ...message } })),
      ]));
      for (let round = 77; round < 100; round += 1) server.pushRound(round);
      await server.drawn();
      // The newest round start that keeps 120 messages is the one the late message overtook.
      assert.equal(Number(server.rows.at(-1)!.ordinal) - Number(startRow.ordinal), 120);
      await server.service.trimOldMessages();
      assert.ok(server.held.length > 120 && server.held.length < 200);
      while (server.service.store.hasMore) await server.service.older();
      assert.deepEqual([...server.held].sort(), server.rows.map((row) => row.id).sort());
    }));

  it("updates a message read back in place", () =>
    withServer(async (server) => {
      await server.openAndReceive();
      await server.service.trimOldMessages();
      await server.readBackToStart();
      const old = server.rows.find((row) => row.id === "m-3-4")!;
      Object.assign(old, { version: "2" });
      server.push({ message: { ...old } });
      await server.drawn();
      server.expectContiguous();
      assert.equal(server.service.store.messages.find((message) => message.id === old.id)!.version, "2");
    }));

  it("keeps the latest run and recent runs that have no message", () =>
    withServer(async (server) => {
      await server.openAndReceive();
      server.push({ run: { run: { id: "failed-now", state: "interrupted", order: "101", errorClass: "X" } } });
      await server.drawn();
      await server.service.trimOldMessages();
      assert.equal(server.held.length, 120);
      assert.equal(server.service.store.runs.at(-1)!.run.id, "failed-now");
    }));

  it("keeps updating run state and confirmations of early rounds", () =>
    withServer(async (server) => {
      await server.openAndReceive();
      await server.service.trimOldMessages();
      server.push(
        { run: { run: { ...server.runs.get("run-10")!, state: "running" } } },
        { interaction: { id: "ask", runId: "run-10", status: "pending" } },
      );
      await server.drawn();
      assert.equal(server.service.store.hasActiveRun, true);
      assert.equal(server.service.store.runs.at(-1)!.run.id, "run-99");
      assert.equal(server.service.store.interactions.some((item) => item.id === "ask"), true);
    }));
});
