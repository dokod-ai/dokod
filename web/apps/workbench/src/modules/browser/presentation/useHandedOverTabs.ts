import { useMemo } from "react";

import { isHandedOver } from "../application/tabs";
import type { DesktopBrowserTabSummary } from "../contract";
import { useCloudBrowserTabs } from "./useCloudBrowserTabs";
import { useDesktopBrowserTabs } from "./useDesktopBrowserTabs";

/** The tabs, on this computer and in the cloud, that Agents gave to the user to do something in. */
export function useHandedOverTabs(): readonly DesktopBrowserTabSummary[] {
  const local = useDesktopBrowserTabs()?.tabs;
  const cloud = useCloudBrowserTabs();
  return useMemo(() => [...(local ?? []), ...cloud].filter(isHandedOver), [local, cloud]);
}
