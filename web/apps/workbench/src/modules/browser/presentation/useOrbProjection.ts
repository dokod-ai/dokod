import { useEffect, useMemo, useRef, useState } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";

import { agentWorkStore } from "../application/agentWorkStore";
import { getDesktopBrowserMonitorStore, retainDesktopBrowserMonitor } from "../application/desktopBrowserMonitor";
import { desktopBrowserBridge, ICloudBrowser } from "../contract";
import { keepWorkingOrb, projectDesktopBrowserOrb, type DesktopBrowserOrbProjection } from "../domain/attention";

/** An Agent often closes a tab right before it opens the next one, and the cloud Browser reports changes once a second at most. */
const EMPTY_DELAY_MS = 1_500;

function useWithoutFlicker(projection: DesktopBrowserOrbProjection): DesktopBrowserOrbProjection {
  const last = useRef(projection);
  const [held, setHeld] = useState(false);
  const empty = projection.totalCount === 0;
  useEffect(() => {
    if (!empty) last.current = projection;
  }, [empty, projection]);
  useEffect(() => {
    if (!empty) {
      setHeld(true);
      return undefined;
    }
    const timer = setTimeout(() => setHeld(false), EMPTY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [empty]);
  return empty && held ? last.current : projection;
}

/**
 * What the orb shows of the tabs of this computer, which the shell reports, and of the cloud
 * Browser. It also counts the private tabs that the desktop client cannot open. Of the tabs that
 * Agents control it keeps those of a Thread at work, see `BrowserWorkTracker`.
 */
export function useOrbProjection(): DesktopBrowserOrbProjection {
  const hasBridge = Boolean(desktopBrowserBridge());
  const monitor = useSnapshot(getDesktopBrowserMonitorStore());
  const { tabs: cloudTabs } = useSnapshot(useService(ICloudBrowser).store);
  useEffect(() => {
    if (!hasBridge) return undefined;
    return retainDesktopBrowserMonitor();
  }, [hasBridge]);

  const projection = useMemo(
    () =>
      projectDesktopBrowserOrb(
        {
          tabs: [...((hasBridge && monitor.snapshot?.tabs) || []), ...cloudTabs],
          opensPrivateTabs: monitor.snapshot?.opensPrivateTabs,
        },
        monitor.activity,
      ),
    [cloudTabs, hasBridge, monitor.snapshot, monitor.activity],
  );
  const { threadIds } = useSnapshot(agentWorkStore);
  const working = useMemo(() => keepWorkingOrb(projection, threadIds), [projection, threadIds]);
  return useWithoutFlicker(working);
}
