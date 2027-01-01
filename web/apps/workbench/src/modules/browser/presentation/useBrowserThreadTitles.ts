import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useService } from "@dokod/infra/di";
import { ICloudBrowser } from "../contract";

/** Read titles by owning Thread only while visible, without waking a sandbox. */
export function useBrowserThreadTitles(
  items: readonly { readonly threadId?: string }[],
  enabled: boolean,
): (threadId: string | undefined) => string {
  const browser = useService(ICloudBrowser);
  const [resolved, setResolved] = useState<Readonly<Record<string, string>>>({});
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
    for (const item of items) {
      if (item.threadId && !ids.includes(item.threadId)) ids.push(item.threadId);
    }
    return ids;
  }, [items]);

  const threadIdsKey = threadIds.join("\0");

  useEffect(() => {
    const readTitle = browser?.readTabThreadTitle;
    if (!enabled || !threadIds.length || !readTitle) return;
    for (const threadId of threadIds) {
      if (attempted.current.has(threadId)) continue;
      const synced = browser.peekTabThreadTitle?.(threadId)?.trim();
      if (synced) {
        attempted.current.add(threadId);
        setResolved((prev) => (prev[threadId] === synced ? prev : { ...prev, [threadId]: synced }));
        continue;
      }
      attempted.current.add(threadId);
      const ownerBrowser = browser;
      void readTitle
        .call(ownerBrowser, threadId)
        .then((title) => {
          if (!mounted.current || lastBrowser.current !== ownerBrowser) return;
          const trimmed = title?.trim() ?? "";
          setResolved((prev) => (prev[threadId] === trimmed ? prev : { ...prev, [threadId]: trimmed }));
        })
        .catch(() => {
          if (lastBrowser.current === ownerBrowser) attempted.current.delete(threadId);
        });
    }
  }, [browser, enabled, threadIdsKey]);

  return useCallback(
    (threadId: string | undefined): string => {
      if (!threadId) return "";
      return resolved[threadId] || browser?.peekTabThreadTitle?.(threadId)?.trim() || "";
    },
    [browser, resolved],
  );
}
