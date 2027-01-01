/**
 * Turns browser.sock requests into page driver operations of the desktop host, and
 * their results into the snake_case fields of the contract.
 */

import { normalizeAddress } from "../address.ts";
import type { DriverMethod } from "../pagedriver/protocol.ts";
import type { DesktopBrowserHost } from "../host.ts";
import type { BrowserControlError } from "../tabs/locks.ts";
import { isEphemeralPartition } from "../tabs/partitions.ts";
import { BrowserRpcError, type BrowserBackend, type PageResult, type SockProxyRule } from "./sock-rpc.ts";

type Fields = Record<string, unknown>;

const invalid = (message: string) => new BrowserRpcError("INVALID_ARGUMENT", message);

/** Renames the keys of driver output. */
function snakeCase(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(snakeCase);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key.replace(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`), snakeCase(item)]),
  );
}

function addressOf(input: string): string {
  if (input === "about:blank") return input;
  const url = normalizeAddress(input);
  if (!url) throw invalid(`Invalid URL: ${input}`);
  return url.href;
}

const decodeJson = (base64: unknown): unknown => JSON.parse(Buffer.from(String(base64), "base64").toString("utf8"));

export function createHostSockAdapter(host: () => DesktopBrowserHost, isHostComposing: () => boolean): BrowserBackend {
  const refuse = ({ code, message, details }: BrowserControlError) => new BrowserRpcError(code, message, { details: { ...details } });

  const run = async (tabId: string, method: DriverMethod, input: Fields, signal: AbortSignal, spaceId: string): Promise<Fields> =>
    (await host().runAgentOperation(tabId, spaceId, method, input, signal)) as Fields;

  const proxyActiveField = (tabId: string, url: string): { readonly proxy_active?: boolean } => {
    const active = host().documentProxyActive(tabId, url);
    return active === undefined ? {} : { proxy_active: active };
  };

  /** The page after an operation, with everything the driver noticed on the way. */
  const observed = (tabId: string, data: Fields): PageResult => {
    const page = (data.page ?? {}) as { url?: string; title?: string; modal?: unknown };
    const snapshot = data.snapshot as { snapshot: string; mode?: string; truncated?: boolean; hint?: string } | undefined;
    const url = page.url ?? "";
    return {
      tab_id: tabId,
      url,
      title: page.title ?? "",
      ...proxyActiveField(tabId, url),
      ...(page.modal ? { dialog: snakeCase(page.modal) } : {}),
      ...(snapshot
        ? {
            snapshot: snapshot.snapshot,
            snapshot_mode: snapshot.mode ?? "full",
            ...(snapshot.truncated ? { truncated: true } : {}),
            ...(snapshot.hint ? { hint: snapshot.hint } : {}),
          }
        : {}),
      ...(data.httpStatus ? { http_status: data.httpStatus as number } : {}),
      ...(data.events ? { events: snakeCase(data.events) } : {}),
      ...(data.tabsChanged ? { tabs_changed: true } : {}),
    };
  };

  const heldTab = (spaceId: string, tabId: string) => {
    const auth = host().locks.authorizeAgentCommand(tabId, spaceId, { action: "proxy" });
    if (!auth.ok) throw refuse(auth.error);
    return host().locks.get(tabId)!;
  };

  const proxyRulesOf = (spaceId: string, tabId: string): SockProxyRule[] => {
    const { partition } = heldTab(spaceId, tabId);
    return host().proxies.list(partition).map(({ pattern, proxyId, port, active }) => ({
      domain: pattern,
      proxy_id: proxyId,
      scope: isEphemeralPartition(partition) ? "tab" : "browser",
      ...(active ? { status: "active", runs_on: "workspace", port } : { status: "expired" }),
    }));
  };

  const withFiles = async <T>(spaceId: string, paths: readonly string[], use: (stagedFileIds: string[]) => Promise<T>): Promise<T> => {
    const stagedFileIds = paths.map((path) => host().stageFile(spaceId, path));
    try {
      return await use(stagedFileIds);
    } finally {
      for (const id of stagedFileIds) host().unstageFile(id);
    }
  };

  return {
    isHostComposing,

    async listSpaceTabs(spaceId) {
      return host().snapshot().tabs.flatMap((tab) => {
        const owner = host().locks.get(tab.tabId)?.owner;
        const holder = owner?.kind === "agent" ? owner.controllerId : owner?.kind === "human" ? owner.pausedControllerId : undefined;
        const own = holder === spaceId;
        // Of the tabs that no Agent holds, a private one belongs to nobody else.
        if (!own && (owner?.kind !== "none" || tab.isEphemeral)) return [];
        return [{
          tab_id: tab.tabId,
          url: tab.url,
          title: tab.title,
          owned: own,
          created_by: tab.createdBy,
          control_state: own ? (owner!.kind as "agent" | "human") : "default" as const,
          ...(owner?.kind === "human" && owner.handoffReason ? { handoff_reason: owner.handoffReason } : {}),
        }];
      });
    },

    async claimTab(spaceId, tabId, signal) {
      const claimed = await host().claimAgentTab(tabId, spaceId, signal);
      if (!claimed.ok) throw refuse(claimed.error);
      const { url, title, epoch } = claimed.value;
      return { tab_id: tabId, url, title, epoch, ...proxyActiveField(tabId, url) };
    },

    async openTab({ spaceId, url, ephemeral, proxy, signal }) {
      const address = addressOf(url);
      if (proxy && !proxy.domains && address === "about:blank") throw invalid("proxy_id needs a url or proxy_domains");
      const plan = proxy && await host().proxies.plan(proxy.domains ?? [new URL(address).hostname], proxy.proxyId);
      signal.throwIfAborted();
      const { tabId } = host().openAgentTab({
        identity: { controllerId: spaceId, threadId: spaceId, label: `Agent (${spaceId})` },
        mode: ephemeral ? "ephemeral" : "persistent",
      });
      if (plan) {
        try {
          await host().setTabProxy(tabId, plan);
        } catch (error) {
          // Without the proxy the address would show the live site.
          await host().closeTab(tabId);
          throw error;
        }
      }
      if (address === "about:blank") return { tab_id: tabId, url: address, title: "", proxy_active: false };
      try {
        return observed(tabId, await run(tabId, "Navigate", { url: address }, signal, spaceId));
      } catch (error) {
        // The tab stays open, so the Agent has to learn its ID. Omit proxy_active since the final navigation state is unconfirmed.
        if (!(error instanceof BrowserRpcError) || signal.aborted || !["NAVIGATION_FAILED", "TIMEOUT"].includes(error.code)) throw error;
        return { tab_id: tabId, url: address, title: "", navigation_error: error.message };
      }
    },

    proxyRules: async (spaceId, tabId) => proxyRulesOf(spaceId, tabId),

    async changeProxyRules(spaceId, tabId, { domains, proxyId }) {
      const { partition } = heldTab(spaceId, tabId);
      if (proxyId) await host().setTabProxy(tabId, await host().proxies.plan(domains, proxyId));
      else await host().proxies.remove(partition, domains);
      return proxyRulesOf(spaceId, tabId);
    },

    async closeTab(tabId, spaceId) {
      const auth = host().locks.authorizeAgentCommand(tabId, spaceId, { action: "close" });
      if (!auth.ok) throw refuse(auth.error);
      await host().closeTab(tabId);
    },

    async releaseTab(spaceId, tabId) {
      const tab = host().snapshot().tabs.find((other) => other.tabId === tabId);
      if (!tab || (tab.ownerKind === "none" && !tab.isEphemeral)) return { released: false, closed: false };
      const auth = host().locks.authorizeAgentCommand(tabId, spaceId, { action: "release" });
      if (!auth.ok) throw refuse(auth.error);
      if (tab.isEphemeral) return { released: false, closed: await host().closeTab(tabId) };
      return { released: host().releaseAgentTab(tabId, spaceId), closed: false };
    },

    async releaseSpace(spaceId) {
      const held = new Set(host().locks.tabsOwnedBy(spaceId).map(({ tabId }) => tabId));
      const secret = host().snapshot().tabs.filter((tab) => tab.isEphemeral && held.has(tab.tabId)).map(({ tabId }) => tabId);
      for (const tabId of secret) await host().closeTab(tabId);
      return { released_tab_ids: host().releaseAgentController(spaceId), closed_tab_ids: secret };
    },

    async handoffTab(spaceId, tabId, reason) {
      const handed = host().agentHandoffTab(tabId, spaceId, reason);
      if (!handed.ok) throw refuse(handed.error);
      return handed.value;
    },

    async startRecording(tabId, options, signal, spaceId) {
      return host().startRecording(tabId, spaceId, options, signal);
    },

    stopRecording: (tabId, spaceId) => host().stopRecording(tabId, spaceId),

    runScript: (tabId, { script, timeout_ms: timeoutMs, files, include_snapshot: includeSnapshot }, signal, spaceId) =>
      withFiles(spaceId, files.map(({ path }) => path), async (stagedFileIds) => {
        const data = await run(tabId, "RunScript", {
          script, timeoutMs, includeSnapshot, files: files.map(({ name }, index) => ({ name, stagedFileId: stagedFileIds[index] })),
        }, signal, spaceId);
        return {
          page: {
            ...observed(tabId, data),
            ...(data.hasResult ? { result: decodeJson(data.resultJson) } : {}),
            // The value was too large, so result is the start of it as text.
            ...(data.resultTotalBytes ? { result_truncated: true, result_total_bytes: data.resultTotalBytes } : {}),
            ...(data.logs ? { logs: data.logs } : {}),
            ...(data.logsTruncated ? { logs_truncated: true } : {}),
          },
          screenshots: ((data.screenshots ?? []) as string[]).map((base64) => Buffer.from(base64, "base64")),
          downloads: ((data.savedDownloads ?? []) as { id?: string; filename: string; error?: string }[])
            .map(({ id, filename, error }) => ({ filename, download_id: id, error })),
        };
      }),

    async readDownload(spaceId, downloadId) {
      const download = await host().downloads.read(spaceId, downloadId);
      if (!download) throw invalid(`No complete download has the ID ${downloadId}.`);
      return download;
    },
  };
}
