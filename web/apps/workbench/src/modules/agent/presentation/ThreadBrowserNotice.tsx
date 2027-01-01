import { useCallback, useMemo } from "react";

import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import { agentWentOn, showsNoticesOf } from "../../browser/application/tabs";
import { BrowserHandoffNotice } from "../../browser/presentation/BrowserHandoffNotice";
import { useHandedOverTabs } from "../../browser/presentation/useHandedOverTabs";
import type { ListedThreads } from "../domain/listedThreads";
import { useListedThreads } from "./useListedThreads";

/** What Agents wait for the user to do in browser tabs, in the conversation that is about it. */
export function ThreadBrowserNotice({
  threadId,
  isRouter,
  visibleTaskThreadId,
  sentRevision,
}: {
  readonly threadId: string;
  readonly isRouter: boolean;
  readonly visibleTaskThreadId: string | null;
  readonly sentRevision: number;
}) {
  const scope = useMemo(() => ({ threadId, isRouter, visibleTaskThreadId }), [threadId, isRouter, visibleTaskThreadId]);
  const handedOver = useHandedOverTabs();
  const waiting = useListedThreads(
    useCallback(
      ({ byId }: ListedThreads) =>
        handedOver.filter(
          (tab) =>
            showsNoticesOf(tab.threadId, scope) &&
            !agentWentOn(tab, tab.threadId && byId.get(tab.threadId)?.progress?.runStartedAt),
        ),
      [handedOver, scope],
    ),
    usePaneVisibility(),
  );
  return <BrowserHandoffNotice tabs={waiting} scope={scope} sentRevision={sentRevision} />;
}
