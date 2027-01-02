import { useEffect, useState } from "react";

import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import { desktopBrowserBridge, type DesktopBrowserDownload } from "../contract";

const none: readonly DesktopBrowserDownload[] = [];

/**
 * The user's downloads in the shell's tabs; none outside a desktop client that reports them.
 * `known` turns true once the client has answered: until then, a tab without a page may still
 * turn out to hold a download.
 */
export function useDesktopBrowserDownloads(
  enabled = true,
): { readonly downloads: readonly DesktopBrowserDownload[]; readonly known: boolean } {
  const bridge = desktopBrowserBridge();
  const paneVisible = usePaneVisibility();
  const activeSubscription = enabled && paneVisible;
  const [downloads, setDownloads] = useState(none);
  const [answered, setAnswered] = useState(false);
  useEffect(() => {
    if (!bridge?.downloads || !activeSubscription) return undefined;
    let active = true;
    let reported = false;
    const unsubscribe = bridge.onDownloads?.((next) => {
      reported = true;
      setDownloads(next);
      setAnswered(true);
    });
    void bridge.downloads().then(
      (initial) => {
        if (!active) return;
        if (!reported) setDownloads(initial);
        setAnswered(true);
      },
      () => {
        if (active) setAnswered(true);
      },
    );
    return () => {
      active = false;
      unsubscribe?.();
      setAnswered(false);
    };
  }, [activeSubscription, bridge]);
  return { downloads, known: answered || !bridge?.downloads };
}
