import { useMemo } from "react";
import { useService } from "@dokod/infra/di";

import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { ICloudBrowser, type CloudBrowserTab } from "../contract";
import { isVisibleTab } from "../domain/attention";

/** The tabs of the cloud Browser that the user should see. */
export function useCloudBrowserTabs(): readonly CloudBrowserTab[] {
  const { tabs } = usePaneSnapshot(useService(ICloudBrowser).store);
  return useMemo(() => tabs.filter((tab) => isVisibleTab(tab)), [tabs]);
}
