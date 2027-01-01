import { useEffect, useState } from "react";

import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import { desktopBrowserBridge, type DesktopBrowserDownload } from "../contract";

const none: readonly DesktopBrowserDownload[] = [];

/** The user's downloads in the shell's tabs; none outside a desktop client that reports them. */
export function useDesktopBrowserDownloads(enabled = true): readonly DesktopBrowserDownload[] {
  const bridge = desktopBrowserBridge();
  const paneVisible = usePaneVisibility();
  const activeSubscription = enabled && paneVisible;
  const [downloads, setDownloads] = useState(none);
  useEffect(() => {
    if (!bridge?.downloads || !activeSubscription) return undefined;
    let active = true;
    let reported = false;
    const unsubscribe = bridge.onDownloads?.((next) => {
      reported = true;
      setDownloads(next);
    });
    void bridge.downloads().then((initial) => {
      if (active && !reported) setDownloads(initial);
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [activeSubscription, bridge]);
  return downloads;
}
