import { useEffect, useState } from "react";

import { desktopBrowserBridge } from "../contract";

/** Whether the user has ever imported into the browser of this computer. True until the shell says no. */
export function useHasImported(): boolean {
  const bridge = desktopBrowserBridge();
  const [imported, setImported] = useState(true);
  useEffect(() => {
    if (!bridge?.hasImported) return undefined;
    let active = true;
    void bridge.hasImported().then((has) => {
      if (active) setImported(has);
    });
    const unsubscribe = bridge.onImported?.(() => {
      active = false;
      setImported(true);
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [bridge]);
  return imported;
}
