import { useEffect, useMemo, useRef, useState } from "react";
import { useService } from "@dokod/infra/di";

import { normalizeAgentKey, resolveAgentArtwork } from "../../../shared/chat/agentArtwork";
import { ICloudBrowser, type DesktopBrowserTabSummary } from "../contract";
import { takenFromAgent } from "../application/tabs";

const KNOWN_AGENT_PROVIDERS = new Set(["codex", "claude-code", "antigravity", "grok"]);

export interface BrowserTabAgentBadge {
  readonly agentKey: string;
  readonly displayName: string;
  readonly iconUrl: string;
}

/**
 * Resolves a known official Agent provider badge for browser tabs and in-page cursors.
 * Returns `null` when the provider cannot be resolved so callers show NO fallback icon.
 */
export function resolveKnownAgentBadge(rawAgentKey: string | undefined | null): BrowserTabAgentBadge | null {
  if (!rawAgentKey) return null;
  const normalized = normalizeAgentKey(rawAgentKey);
  if (!KNOWN_AGENT_PROVIDERS.has(normalized)) return null;
  const artwork = resolveAgentArtwork(normalized, "providerRail");
  if (!artwork.url) return null;
  return {
    agentKey: normalized,
    displayName: artwork.displayName,
    iconUrl: artwork.url,
  };
}

/**
 * Resolves known Agent provider badges for all Agent-owned or Agent-handed-off browser tabs
 * via read-only thread metadata lookups (never wakes a sandbox).
 */
export function useBrowserTabAgents(tabs: readonly DesktopBrowserTabSummary[]): {
  readonly badgeOf: (tab: DesktopBrowserTabSummary | null | undefined) => BrowserTabAgentBadge | null;
} {
  const browser = useService(ICloudBrowser);
  const [resolvedByThread, setResolvedByThread] = useState<Readonly<Record<string, string | null>>>({});
  const attempted = useRef(new Set<string>());
  const mounted = useRef(true);
  const lastBrowser = useRef(browser);

  if (lastBrowser.current !== browser) {
    lastBrowser.current = browser;
    attempted.current.clear();
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const threadIds = useMemo(() => {
    const ids: string[] = [];
    for (const tab of tabs) {
      if (!tab.threadId) continue;
      if (tab.ownerKind !== "agent" && !takenFromAgent(tab)) continue;
      if (!ids.includes(tab.threadId)) ids.push(tab.threadId);
    }
    return ids;
  }, [tabs]);

  const threadIdsKey = threadIds.join("\0");

  useEffect(() => {
    const readKey = browser?.readTabAgentKey;
    if (!threadIds.length || !readKey) return;
    for (const threadId of threadIds) {
      if (attempted.current.has(threadId)) continue;
      const synced = browser.peekTabAgentKey?.(threadId);
      if (synced) {
        attempted.current.add(threadId);
        setResolvedByThread((prev) => (prev[threadId] === synced ? prev : { ...prev, [threadId]: synced }));
        continue;
      }
      attempted.current.add(threadId);
      const ownerBrowser = browser;
      void readKey
        .call(ownerBrowser, threadId)
        .then((agentKey) => {
          if (!mounted.current || lastBrowser.current !== ownerBrowser) return;
          const value = agentKey || null;
          setResolvedByThread((prev) => (prev[threadId] === value ? prev : { ...prev, [threadId]: value }));
        })
        .catch(() => {
          // Transient lookup failures can be retried on a future tab change.
          if (lastBrowser.current === ownerBrowser) attempted.current.delete(threadId);
        });
    }
  }, [browser, threadIdsKey]);

  const badgeOf = useMemo(
    () => (tab: DesktopBrowserTabSummary | null | undefined): BrowserTabAgentBadge | null => {
      if (!tab?.threadId) return null;
      if (tab.ownerKind !== "agent" && !takenFromAgent(tab)) return null;
      const rawKey = resolvedByThread[tab.threadId] ?? browser?.peekTabAgentKey?.(tab.threadId);
      return resolveKnownAgentBadge(rawKey);
    },
    [browser, resolvedByThread],
  );

  return { badgeOf };
}
