import { dokodRequestTimeoutMs } from "../transport/http.js";
import type { DokodTransport } from "../transport/client.js";
import type { BrowserHandbackOutcome } from "./live.js";

export interface BrowserInstance {
  status: string;
  createdAt: string;
  leaseExpiresAt: string;
  failureCode: string;
}
export interface BrowserStorageState {
  cookies: Array<Record<string, unknown> & { domain: string }>;
  origins: Array<Record<string, unknown> & { origin: string }>;
}
export interface BrowserProfile {
  id: string;
  parentId: string;
  status: string;
  liveSync?: string;
  blockedOrigins?: string[];
  createdAt: string;
}
export interface BrowserContext {
  id: string;
  profileId: string;
  status: string;
  createdAt: string;
  mode?: string;
  expiresAt?: string;
}
export interface BrowserProxyRule {
  domainPattern: string;
  proxyId: string;
  createdAt?: string;
  updatedAt?: string;
}
export interface BrowserContextClosed {
  status?: string;
  closed?: boolean;
}
export interface BrowserIceServer {
  urls: string[];
  username?: string;
  credential?: string;
}
export interface BrowserLiveView {
  websocketUrl: string;
  accessToken: string;
  expiresAt: string;
  id: string;
  tabId: string;
  allowControl: boolean;
  allowSwitchTabs?: boolean;
  iceServers?: BrowserIceServer[];
}
/** A tab of the cloud Browser as its user sees it. */
export interface BrowserTabSummary {
  id: string;
  contextId: string;
  url: string;
  title: string;
  createdBy: "user" | "agent";
  control: "default" | "agent" | "human";
  /** Why the user has it: `human_takeover`, `agent_handoff` or `page_crashed`. */
  controlReason: string;
  /** What the Agent asked the user to do. */
  handoffNote: string;
  private: boolean;
  crashed: boolean;
  /** Thread that holds the tab, or gets it back from the user. */
  threadId?: string;
  /** When the user got the tab, RFC 3339. Absent unless the user has it. */
  humanControlSince?: string;
}
/**
 * What became of the Agent. `page_not_responding` leaves the tab with the user, and "" means that
 * the user did not have it any more.
 */
export type BrowserTabHandback = BrowserHandbackOutcome | "page_not_responding" | "";
export interface BrowserTabClose {
  threadId?: string;
  runId?: string;
  guidanceId?: string;
}

export interface BrowserTabTask {
  guidanceId?: string;
  runId?: string;
  taskThreadId?: string;
  title?: string;
}
export interface BrowserTabs {
  /** False when the Browser is paused or there is none. Its tabs are unknown then. */
  running: boolean;
  tabs: BrowserTabSummary[];
}
/** What an Agent asked with `browser_sign_in_request`. */
export interface BrowserSignInRequest {
  id: string;
  /** The tab is in the browser of the user's Mac, not in the cloud Browser. */
  local: boolean;
  tabId: string;
  /** Of the tab, in the cloud Browser. */
  contextId: string;
  url: string;
  reason: string;
  state: "pending" | "imported" | "signed_in" | "declined" | "expired";
  /** Whether the Agent continued after the answer. Empty until then. */
  continuation: "" | "accepted" | "refused";
}
export interface BrowserContextsQuery {
  status?: string;
  offset?: number;
  limit?: number;
}

export function createBrowserClient({ api }: DokodTransport<"browser">) {
  return {
    /** Recorded metadata only. Never activates the Browser. */
    get: (signal: AbortSignal) =>
      api.getBrowser<BrowserInstance>(signal),
    profiles: async (signal: AbortSignal) => {
      const value = await api.listProfiles<{ profiles?: BrowserProfile[] }>(signal);
      return value.profiles ?? [];
    },
    uploadProfile: (state: BrowserStorageState, parentId: string, signal: AbortSignal) =>
      api.uploadProfile<BrowserProfile>(signal, {
        body: {
          parentId,
          stateJson: JSON.stringify(state),
        },
      }),
    contexts: async (query: BrowserContextsQuery, signal: AbortSignal) => {
      const value = await api.listBrowserContexts<{
        contexts?: BrowserContext[];
        hasMore?: boolean;
      }>(signal, { query: { status: query.status || undefined, offset: query.offset, limit: query.limit } });
      return {
        contexts: value.contexts ?? [],
        hasMore: value.hasMore === true,
      };
    },
    /** The open tabs. Never wakes the Browser or keeps it running. */
    tabs: async (signal: AbortSignal): Promise<BrowserTabs> => {
      const value = await api.listBrowserTabs<Partial<BrowserTabs>>(signal);
      return { running: value.running === true, tabs: value.tabs ?? [] };
    },
    tabTask: (tabId: string, threadId: string, contextId: string | undefined, signal: AbortSignal) =>
      api.getBrowserTabTask<BrowserTabTask>(signal, { path: { tabId }, query: { threadId, contextId } }),
    /** Gives a tab that the user has back to its Agent, which continues. Never wakes a paused Browser. */
    handBackTab: async (tabId: string, signal: AbortSignal): Promise<BrowserTabHandback> => {
      const value = await api.handBackBrowserTab<{ outcome?: BrowserTabHandback }>(signal, { path: { tabId }, body: {} });
      return value.outcome ?? "";
    },
    /** Closes a tab, whoever has it. One that is gone counts as closed. Never wakes a paused Browser. */
    closeTab: async (tabId: string, signal: AbortSignal, intent: BrowserTabClose = {}): Promise<void> => {
      await api.closeBrowserTab(signal, { path: { tabId }, body: intent });
    },
    signInRequest: (id: string, signal: AbortSignal) =>
      api.getBrowserSignInRequest<BrowserSignInRequest>(signal, { path: { id } }),
    /** The Agent continues. Can be repeated until it did. */
    answerSignInRequest: (id: string, outcome: "imported" | "declined", signal: AbortSignal) =>
      api.answerBrowserSignInRequest<BrowserSignInRequest>(signal, { path: { id }, body: { outcome } }),
    checkpoint: (id: string, signal: AbortSignal) =>
      api.checkpointBrowserContext<BrowserProfile>(signal, { path: { id }, body: {}, timeoutMs: dokodRequestTimeoutMs }),
    close: (id: string, signal: AbortSignal) =>
      api.closeBrowserContext<BrowserContextClosed>(signal, { path: { id }, body: {}, timeoutMs: dokodRequestTimeoutMs }),
    /** List saved per-domain proxy rules without waking the Browser. */
    proxyRules: async (signal: AbortSignal) => {
      const value = await api.listBrowserProxyRules<{ rules?: BrowserProxyRule[] }>(signal);
      return value.rules ?? [];
    },
    /** Bind a domain pattern to a published proxy_id. Hot-reloads if running; never wakes. */
    upsertProxyRule: (domainPattern: string, proxyId: string, signal: AbortSignal) =>
      api.upsertBrowserProxyRule<BrowserProxyRule>(signal, { body: { domainPattern, proxyId } }),
    /** Delete a per-domain proxy rule. Hot-reloads if running; never wakes. */
    deleteProxyRule: async (domainPattern: string, signal: AbortSignal) => {
      await api.deleteBrowserProxyRule(signal, { query: { domainPattern } });
    },
    /** A view of one tab (or any tab in the same Context when `allowSwitchTabs` is set). Viewing/reconnecting never wakes an environment; resume is an explicit user operation, and starting a cold Browser gets the Server request budget. */
    createLiveView: (
      id: string,
      input: { tabId: string; allowControl: boolean; resume?: boolean; allowSwitchTabs?: boolean },
      signal: AbortSignal,
    ) =>
      api.createBrowserLiveView<BrowserLiveView>(signal, {
        path: { id },
        body: input,
        ...(input.resume ? { timeoutMs: dokodRequestTimeoutMs } : {}),
      }),
  };
}
