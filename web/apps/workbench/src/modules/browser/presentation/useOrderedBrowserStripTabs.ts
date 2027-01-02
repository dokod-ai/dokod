import { useEffect, useMemo } from "react";

import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import {
  orderBrowserStripTabs,
  recordStripTabs,
  stripOrderStore,
} from "../application/stripTabOrder";
import type { DesktopBrowserTabSummary } from "../contract";

/**
 * Projects local and cloud browser tabs into a single unified opened-order strip
 * shared across `DesktopBrowserPanel`, `CloudBrowserTabPanel`, and `OpenedTabStrip`.
 */
export function useOrderedBrowserStripTabs(
  localTabs: readonly DesktopBrowserTabSummary[],
  cloudTabs: readonly DesktopBrowserTabSummary[],
): readonly DesktopBrowserTabSummary[] {
  const { order } = usePaneSnapshot(stripOrderStore);
  const ordered = useMemo(
    () => orderBrowserStripTabs(localTabs, cloudTabs, order),
    [localTabs, cloudTabs, order],
  );

  useEffect(() => {
    recordStripTabs(localTabs, cloudTabs);
  }, [localTabs, cloudTabs]);

  return ordered;
}
