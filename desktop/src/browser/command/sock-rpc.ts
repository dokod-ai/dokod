import { join } from "node:path";

import {
  atomicWriteArtifact,
  defaultArtifactDir,
  formatArtifactFilename,
  ownerHomeDir,
  pruneArtifactsCache,
  validateCustomOutputPath,
  validateSpaceId,
  validateUserHomeFilePath,
} from "../download/artifacts.ts";
import { NotStartedError, PageQueueRegistry } from "./concurrency.ts";
import { boundOutput } from "./long-output.ts";
import { InvalidArguments, isOperation, isWriteOperation, readArguments, type Operation } from "./operations.ts";
import type { FinishedRecording, RecordingOptions } from "../recording/recording.ts";
import type { RpcErrorPayload, RpcResponseEnvelope } from "./sock-server.ts";

const DEFAULT_TIMEOUT_MS = 30_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 180_000;

export class BrowserRpcError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly uncertain: boolean;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    options: {
      readonly retryable?: boolean;
      readonly uncertain?: boolean;
      readonly details?: Record<string, unknown>;
    } = {},
  ) {
    super(message);
    this.name = "BrowserRpcError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.uncertain = options.uncertain ?? false;
    this.details = options.details;
  }

  toPayload(): RpcErrorPayload {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      uncertain: this.uncertain,
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

export interface SockTabInfo {
  readonly tab_id: string;
  /** The address and the title are left out while the user controls the tab. */
  readonly url?: string;
  readonly title?: string;
  readonly owned: boolean;
  readonly created_by: "user" | "agent";
  readonly control_state: "default" | "agent" | "human";
  readonly handoff_reason?: string;
}

/** As browser_proxy_list of the cloud Browser gives it. */
export interface SockProxyRule {
  readonly domain: string;
  readonly proxy_id: string;
  /** Only this private tab, or all normal ones. */
  readonly scope: "tab" | "browser";
  readonly status: "active" | "expired";
  readonly runs_on?: "workspace";
  readonly port?: number;
}

/** The page after an operation, and what happened on the way. */
export interface PageResult {
  readonly tab_id: string;
  readonly url: string;
  readonly title: string;
  /** Whether the landed page goes through an active dev proxy rule in its partition. */
  readonly proxy_active?: boolean;
  /** A dialog that is open on the page. */
  readonly dialog?: unknown;
  readonly snapshot?: string;
  readonly snapshot_mode?: string;
  readonly truncated?: boolean;
  readonly hint?: string;
  readonly http_status?: number;
  /** New console errors, failed requests and downloads. */
  readonly events?: unknown;
  /** Tabs opened or closed. The reply then lists them. */
  readonly tabs_changed?: true;
}

export interface AgentActivityEvent {
  readonly activeCount: number;
  readonly spaceId: string;
  readonly pageId?: string;
  readonly method: string;
}

/** A file on this Mac that a script uploads, by the name it has there. */
export interface ScriptFile {
  readonly name: string;
  readonly path: string;
}

export interface BrowserBackend {
  isHostComposing(): boolean;
  listSpaceTabs(spaceId: string): Promise<readonly SockTabInfo[]>;
  claimTab(spaceId: string, tabId: string, signal: AbortSignal): Promise<{
    readonly tab_id: string;
    readonly url: string;
    readonly title: string;
    readonly epoch: number;
    readonly proxy_active?: boolean;
  }>;
  openTab(input: {
    readonly spaceId: string;
    readonly url: string;
    readonly ephemeral: boolean;
    /** Sends the domains, or the host of the url, through a published Workspace proxy. */
    readonly proxy?: { readonly proxyId: string; readonly domains?: readonly string[] };
    readonly signal: AbortSignal;
  }): Promise<PageResult & { readonly navigation_error?: string }>;
  closeTab(tabId: string, spaceId: string): Promise<void>;
  /** The proxy rules that the tab goes by. */
  proxyRules(spaceId: string, tabId: string): Promise<readonly SockProxyRule[]>;
  changeProxyRules(
    spaceId: string,
    tabId: string,
    change: { readonly domains: readonly string[]; readonly proxyId?: string },
  ): Promise<readonly SockProxyRule[]>;
  releaseTab(spaceId: string, tabId: string): Promise<{ readonly released: boolean; readonly closed: boolean }>;
  releaseSpace(spaceId: string): Promise<{
    readonly released_tab_ids: readonly string[];
    readonly closed_tab_ids: readonly string[];
  }>;
  handoffTab(spaceId: string, tabId: string, reason: string): Promise<{
    readonly status: "waiting_for_human";
    readonly tab_id: string;
    readonly reason: string;
    readonly epoch: number;
  }>;
  startRecording(
    tabId: string,
    options: RecordingOptions,
    signal: AbortSignal,
    spaceId: string,
  ): Promise<{ readonly width: number; readonly height: number }>;
  /** Null when the session has no recording of the tab. */
  stopRecording(tabId: string, spaceId: string): Promise<FinishedRecording | null>;
  /** Runs a script. `page` is the reply to the Agent, which also gets the two lists as files. A file may have failed to save. */
  runScript(
    tabId: string,
    params: {
      readonly script: string;
      readonly timeout_ms: number;
      readonly files: readonly ScriptFile[];
      /** Absent returns the short changes of a script that acted. */
      readonly include_snapshot?: boolean;
    },
    signal: AbortSignal,
    spaceId: string,
  ): Promise<{
    readonly page: PageResult & Record<string, unknown>;
    readonly screenshots: readonly Uint8Array[];
    readonly downloads: readonly { readonly filename: string; readonly download_id?: string; readonly error?: string }[];
  }>;
  readDownload(spaceId: string, downloadId: string): Promise<Uint8Array>;
}

export interface BrowserSockServiceOptions {
  readonly backend: BrowserBackend;
  readonly homeDir?: string;
  readonly onAgentActivity?: (event: AgentActivityEvent) => void;
}

export class BrowserSockService {
  private readonly backend: BrowserBackend;
  private readonly homeDir: string;
  private readonly onAgentActivity?: (event: AgentActivityEvent) => void;
  private readonly pageQueues = new PageQueueRegistry();
  private activeRpcCount = 0;

  constructor(options: BrowserSockServiceOptions) {
    this.backend = options.backend;
    this.homeDir = options.homeDir ?? ownerHomeDir();
    this.onAgentActivity = options.onAgentActivity;
  }

  async handleRpc(
    rawReq: Record<string, unknown>,
    outerSignal: AbortSignal,
  ): Promise<RpcResponseEnvelope> {
    const method = typeof rawReq.method === "string" ? rawReq.method : "";
    const spaceId =
      rawReq.space_id === undefined
        ? "default"
        : typeof rawReq.space_id === "string"
          ? rawReq.space_id
          : "";
    const requestedTabId = typeof rawReq.tab_id === "string" ? rawReq.tab_id : undefined;
    const params =
      rawReq.params && typeof rawReq.params === "object" && !Array.isArray(rawReq.params)
        ? (rawReq.params as Record<string, unknown>)
        : {};

    if (!method) {
      return this.fail("INVALID_ARGUMENT", "Missing required field: method");
    }
    if (!validateSpaceId(spaceId)) {
      return this.fail("INVALID_ARGUMENT", `Invalid space_id: ${String(rawReq.space_id)}`);
    }

    let timeoutMs = DEFAULT_TIMEOUT_MS;
    if (rawReq.timeout_ms !== undefined) {
      if (
        typeof rawReq.timeout_ms !== "number" ||
        !Number.isFinite(rawReq.timeout_ms) ||
        rawReq.timeout_ms < MIN_TIMEOUT_MS ||
        rawReq.timeout_ms > MAX_TIMEOUT_MS
      ) {
        return this.fail(
          "INVALID_ARGUMENT",
          `timeout_ms must be between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`,
        );
      }
      timeoutMs = rawReq.timeout_ms;
    }

    const controller = new AbortController();
    let timedOut = false;
    const onOuterAbort = () => controller.abort(outerSignal.reason);
    outerSignal.addEventListener("abort", onOuterAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new BrowserRpcError("TIMEOUT", `${method} timed out after ${timeoutMs}ms`, {
        uncertain: isWriteOperation(method),
      }));
    }, timeoutMs);
    timer.unref?.();

    this.activeRpcCount += 1;
    this.onAgentActivity?.({
      activeCount: this.activeRpcCount,
      spaceId,
      pageId: requestedTabId,
      method,
    });

    try {
      const result = await this.dispatch(
        method,
        spaceId,
        requestedTabId,
        this.readParams(method, params),
        controller.signal,
      );
      return {
        ok: true,
        space_id: spaceId,
        ...(result.tabId ? { tab_id: result.tabId } : {}),
        data: result.data,
      };
    } catch (error) {
      if (error instanceof NotStartedError) {
        return this.fail(
          timedOut ? "TIMEOUT" : "CANCELLED",
          `${method} did not run: an earlier command is still running in this tab. Retry when it ends.`,
          { retryable: true, uncertain: false, ...(requestedTabId ? { details: { tab_id: requestedTabId } } : {}) },
        );
      }
      if (timedOut) {
        return this.fail("TIMEOUT", `${method} timed out after ${timeoutMs}ms`, {
          retryable: false,
          uncertain: isWriteOperation(method),
          ...(requestedTabId ? { details: { tab_id: requestedTabId } } : {}),
        });
      }
      if (error instanceof BrowserRpcError) {
        return { ok: false, error: error.toPayload() };
      }
      if (controller.signal.aborted) {
        return this.fail("CANCELLED", `${method} cancelled`, {
          uncertain: isWriteOperation(method),
        });
      }
      const message = error instanceof Error ? error.message : String(error);
      return this.fail("INTERNAL_ERROR", message, {
        uncertain: isWriteOperation(method),
      });
    } finally {
      clearTimeout(timer);
      outerSignal.removeEventListener("abort", onOuterAbort);
      this.activeRpcCount = Math.max(0, this.activeRpcCount - 1);
      this.onAgentActivity?.({
        activeCount: this.activeRpcCount,
        spaceId,
        pageId: requestedTabId,
        method,
      });
    }
  }

  private readParams(method: string, params: Record<string, unknown>): Record<string, unknown> {
    if (!isOperation(method)) throw new BrowserRpcError("UNSUPPORTED", `Unsupported browser.sock method: ${method}`);
    try {
      return readArguments(method, params);
    } catch (error) {
      if (error instanceof InvalidArguments) throw new BrowserRpcError("INVALID_ARGUMENT", error.message);
      throw error;
    }
  }

  /** The tab that the command names. Those of other sessions are not told apart from ones that do not exist. */
  private async requireTab(spaceId: string, tabId: string | undefined): Promise<string> {
    if (!tabId) throw new BrowserRpcError("INVALID_ARGUMENT", "Name the tab with --tab <tab_id>. tab list shows the IDs.");
    if (!(await this.listTabs(spaceId)).some((tab) => tab.tab_id === tabId)) {
      throw new BrowserRpcError("TAB_NOT_FOUND", `This session has no tab ${tabId}. Run tab list, or open one with tab new.`, {
        details: { tab_id: tabId },
      });
    }
    return tabId;
  }

  /** The tabs of the session and those that nobody holds. Where the user goes in a tab they control is not for the Agent. */
  private async listTabs(spaceId: string): Promise<SockTabInfo[]> {
    return (await this.backend.listSpaceTabs(spaceId)).map(({ url, title, ...tab }) =>
      tab.control_state === "human" ? tab : { ...tab, url, title });
  }

  /** The reply for an operation on a page. It lists the tabs when some opened or closed. */
  private async pageReply(spaceId: string, result: PageResult): Promise<Record<string, unknown>> {
    const { tabs_changed: tabsChanged, ...data } = result;
    return tabsChanged ? { ...data, tabs: await this.listTabs(spaceId) } : data;
  }

  private requireNoComposition(tabId: string): void {
    if (!this.backend.isHostComposing()) return;
    throw new BrowserRpcError(
      "BROWSER_USER_COMPOSING",
      "The desktop window is currently in IME composition; retry after composition completes.",
      { retryable: true, uncertain: false, details: { tab_id: tabId } },
    );
  }

  private async userFile({ name, path }: Partial<ScriptFile>): Promise<ScriptFile> {
    if (!name || !path) throw new BrowserRpcError("INVALID_ARGUMENT", "A file needs a name and a path");
    try {
      return { name, path: await validateUserHomeFilePath(path, this.homeDir, "path") };
    } catch (error) {
      throw new BrowserRpcError("INVALID_ARGUMENT", error instanceof Error ? error.message : String(error));
    }
  }

  private async resolveArtifactTargetPath(
    spaceId: string,
    kind: "shot" | "recording" | "download" | "output",
    extOrName: string,
    output?: string,
  ): Promise<string> {
    if (output !== undefined) {
      try {
        return await validateCustomOutputPath(output, this.homeDir);
      } catch (error) {
        throw new BrowserRpcError(
          "INVALID_ARGUMENT",
          error instanceof Error ? error.message : String(error),
        );
      }
    }
    return join(
      defaultArtifactDir(this.homeDir, spaceId),
      formatArtifactFilename(kind, extOrName),
    );
  }

  private scheduleArtifactPrune(): void {
    const cacheRoot = join(this.homeDir, "Library", "Caches", "ai.dokod.mac", "browser-artifacts");
    void pruneArtifactsCache(cacheRoot).catch(() => {});
  }

  private async dispatch(
    method: string,
    spaceId: string,
    requestedTabId: string | undefined,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<{ readonly tabId?: string; readonly data: unknown }> {
    switch (method as Operation) {
      case "tab list":
        return { data: { tabs: await this.listTabs(spaceId) } };

      case "tab claim": {
        const tabId = await this.requireTab(spaceId, requestedTabId);
        return { tabId, data: await this.backend.claimTab(spaceId, tabId, signal) };
      }

      case "tab new": {
        const { url = "about:blank", ephemeral = false, proxy_id: proxyId, proxy_domains: domains } = args as {
          url?: string; ephemeral?: boolean; proxy_id?: string; proxy_domains?: readonly string[];
        };
        if (domains && !proxyId) throw new BrowserRpcError("INVALID_ARGUMENT", "proxy_domains needs a proxy_id");
        const opened = await this.backend.openTab({
          spaceId, url: url.trim(), ephemeral, signal,
          ...(proxyId ? { proxy: { proxyId, ...(domains ? { domains } : {}) } } : {}),
        });
        return { tabId: opened.tab_id, data: await this.pageReply(spaceId, { ...opened, tabs_changed: true }) };
      }

      case "tab close": {
        if (!args.owned) {
          const tabId = await this.requireTab(spaceId, requestedTabId);
          await this.backend.closeTab(tabId, spaceId);
          return { data: { closed_tab_ids: [tabId] } };
        }
        this.requireAllTabs(spaceId, requestedTabId, "owned");
        const closed: string[] = [];
        const released: string[] = [];
        for (const { tab_id: tabId, created_by: createdBy, control_state: state } of await this.listTabs(spaceId)) {
          if (state !== "agent") continue;
          if (createdBy === "user") {
            await this.backend.releaseTab(spaceId, tabId);
            released.push(tabId);
          } else {
            await this.backend.closeTab(tabId, spaceId);
            closed.push(tabId);
          }
        }
        return { data: { closed_tab_ids: closed, ...(released.length > 0 ? { released_tab_ids: released } : {}) } };
      }

      case "tab release": {
        if (args.all) {
          this.requireAllTabs(spaceId, requestedTabId, "all");
          return { data: await this.backend.releaseSpace(spaceId) };
        }
        const tabId = await this.requireTab(spaceId, requestedTabId);
        return { tabId, data: { tab_id: tabId, ...await this.backend.releaseTab(spaceId, tabId) } };
      }

      case "tab handoff": {
        const tabId = await this.requireTab(spaceId, requestedTabId);
        return { tabId, data: await this.backend.handoffTab(spaceId, tabId, (args.reason as string).trim()) };
      }

      case "proxy list": {
        const tabId = await this.requireTab(spaceId, requestedTabId);
        return { tabId, data: { rules: await this.backend.proxyRules(spaceId, tabId) } };
      }

      case "proxy write": {
        const { action, domains, proxy_id: proxyId } = args as { action: string; domains: readonly string[]; proxy_id?: string };
        if ((action === "set") !== (proxyId !== undefined)) throw new BrowserRpcError("INVALID_ARGUMENT", "set needs a proxy_id, and remove takes none");
        const tabId = await this.requireTab(spaceId, requestedTabId);
        return { tabId, data: { rules: await this.backend.changeProxyRules(spaceId, tabId, { domains, ...(proxyId ? { proxyId } : {}) }) } };
      }

      case "page record":
        return args.action === "start"
          ? this.startRecording(spaceId, await this.requireTab(spaceId, requestedTabId), args, signal)
          : this.stopRecording(spaceId, requestedTabId);

      case "script run":
        return this.runScript(spaceId, await this.requireTab(spaceId, requestedTabId), args, signal);
    }
  }

  private async startRecording(spaceId: string, tabId: string, args: Record<string, unknown>, signal: AbortSignal) {
    const { width, height, fps, max_duration_seconds: maxDurationSeconds, output } = args as {
      width: number; height: number; fps: number; max_duration_seconds: number; output?: string;
    };
    const filePath = await this.resolveArtifactTargetPath(spaceId, "recording", "mp4", output);
    const started = await this.backend.startRecording(tabId, { width, height, fps, maxDurationSeconds, filePath }, signal, spaceId);
    return { tabId, data: { tab_id: tabId, width: started.width, height: started.height, max_duration_seconds: maxDurationSeconds } };
  }

  private async stopRecording(spaceId: string, requestedTabId: string | undefined) {
    // The tab may have closed since, or be with the user. What was recorded is still there.
    const recording = requestedTabId ? await this.backend.stopRecording(requestedTabId, spaceId) : null;
    if (!recording) {
      const tabId = await this.requireTab(spaceId, requestedTabId);
      throw new BrowserRpcError("BROWSER_NOT_RECORDING", "This tab has no recording to stop. Start one first.", { details: { tab_id: tabId } });
    }
    this.scheduleArtifactPrune();
    return {
      tabId: requestedTabId,
      data: {
        file_path: recording.filePath,
        mime_type: "video/mp4",
        width: recording.width,
        height: recording.height,
        duration_ms: recording.durationMs,
        truncated: recording.cut !== undefined,
        ...(recording.cut ? { truncated_reason: recording.cut } : {}),
      },
    };
  }

  private async runScript(spaceId: string, tabId: string, args: Record<string, unknown>, signal: AbortSignal) {
    const { script, timeout_ms, include_snapshot, files: given = [] } = args as {
      script: string; timeout_ms: number; include_snapshot?: boolean; files?: readonly Partial<ScriptFile>[];
    };
    if (new Set(given.map(({ name }) => name)).size < given.length) throw new BrowserRpcError("INVALID_ARGUMENT", "Two files have the same name");
    const files = await Promise.all(given.map((file) => this.userFile(file)));
    this.requireNoComposition(tabId);
    const result = await this.pageQueues.enqueue(
      tabId, (s) => this.backend.runScript(tabId, { script, files, timeout_ms, include_snapshot }, s, spaceId), signal,
    );
    const screenshots: string[] = [];
    for (const image of result.screenshots) {
      screenshots.push(await atomicWriteArtifact(await this.resolveArtifactTargetPath(spaceId, "shot", "jpg"), image));
    }
    const downloads: Record<string, unknown>[] = [];
    for (const { filename, download_id: downloadId, error } of result.downloads) {
      if (!downloadId) {
        downloads.push({ filename, error });
        continue;
      }
      const data = await this.backend.readDownload(spaceId, downloadId);
      const path = await this.resolveArtifactTargetPath(spaceId, "download", filename);
      downloads.push({ filename, file_path: await atomicWriteArtifact(path, data) });
    }
    const page = await this.pageReply(spaceId, result.page);
    const reply = await boundOutput(page, async (name, text) =>
      atomicWriteArtifact(await this.resolveArtifactTargetPath(spaceId, "output", name), Buffer.from(text)));
    if (screenshots.length + downloads.length > 0 || reply !== page) this.scheduleArtifactPrune();
    const proxyActive = typeof result.page.proxy_active === "boolean" ? { proxy_active: result.page.proxy_active } : {};
    return {
      tabId,
      data: {
        ...reply,
        ...proxyActive,
        ...(result.page.url ? { url: result.page.url } : {}),
        ...(screenshots.length > 0 ? { screenshots } : {}),
        ...(downloads.length > 0 ? { downloads } : {}),
      },
    };
  }

  /** For an argument that stands for all tabs of the session. */
  private requireAllTabs(spaceId: string, requestedTabId: string | undefined, name: string): void {
    if (requestedTabId) throw new BrowserRpcError("INVALID_ARGUMENT", `Give either a tab or ${name}, not both.`);
    // The default space may hold tabs of several Agents.
    if (spaceId === "default") throw new BrowserRpcError("INVALID_ARGUMENT", `${name} is forbidden in the default space; name the tab.`);
  }

  private fail(
    code: string,
    message: string,
    options: {
      readonly retryable?: boolean;
      readonly uncertain?: boolean;
      readonly details?: Record<string, unknown>;
    } = {},
  ): RpcResponseEnvelope {
    return {
      ok: false,
      error: {
        code,
        message,
        retryable: options.retryable ?? false,
        uncertain: options.uncertain ?? false,
        ...(options.details ? { details: options.details } : {}),
      },
    };
  }
}
