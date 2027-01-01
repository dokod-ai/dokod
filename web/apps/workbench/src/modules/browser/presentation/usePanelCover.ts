import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { claimNativePage, showNativePage, type NativePagePanel } from "../application/nativePage";
import type { DesktopBrowserPanelBridge } from "../contract";

const DIALOG_BACKDROP_SELECTOR = '[data-slot="dialog-overlay"], [data-slot="drawer-overlay"]';

/** Past this the dialog matters more than what is behind it. */
const SNAPSHOT_DEADLINE_MS = 150;

/** The picture stays under the returning page until the page has surely painted. */
const SNAPSHOT_LINGER_MS = 200;

/**
 * Whether a dialog's backdrop is on screen. Dialogs mount theirs directly under
 * `document.body` and remove it once the exit animation ends, so watching the
 * body's own children is enough and streaming messages never wake this up.
 */
function useDialogBackdrop(enabled: boolean): boolean {
  const [present, setPresent] = useState(
    () => enabled && document.body.querySelector(DIALOG_BACKDROP_SELECTOR) !== null,
  );
  useLayoutEffect(() => {
    if (!enabled) {
      setPresent(false);
      return undefined;
    }
    const sync = (): void => {
      setPresent(document.body.querySelector(DIALOG_BACKDROP_SELECTOR) !== null);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true });
    return () => observer.disconnect();
  }, [enabled]);
  return enabled ? present : false;
}

async function decodedSnapshot(bridge: DesktopBrowserPanelBridge): Promise<string | null> {
  const bytes = await bridge.snapshot?.();
  if (!bytes) return null;
  const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return url;
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/** The page's picture, or `null` when it fails or misses the deadline. */
function snapshotInTime(bridge: DesktopBrowserPanelBridge): Promise<string | null> {
  return new Promise((resolve) => {
    let waiting = true;
    const settle = (url: string | null): void => {
      if (!waiting) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      waiting = false;
      clearTimeout(timer);
      resolve(url);
    };
    const timer = setTimeout(() => settle(null), SNAPSHOT_DEADLINE_MS);
    decodedSnapshot(bridge).then(settle, () => settle(null));
  });
}

/** The second frame starts only after the first one, with the picture, is drawn. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

/**
 * Shows and hides the native page, which paints above every dialog the
 * workbench draws. While a dialog is open the page steps aside and leaves the
 * returned picture in its place; a client without `setCovered` just hides it.
 */
export function usePanelCover(
  bridge: DesktopBrowserPanelBridge | null,
  panel: NativePagePanel,
  visible: boolean,
): string | null {
  const covered = useDialogBackdrop(visible);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const onScreen = useRef(visible);
  onScreen.current = visible;

  // Before the visibility report, so a panel opening under a dialog is already
  // covered when the shell shows it.
  useEffect(() => {
    if (!bridge?.setCovered) return undefined;
    const setCovered = bridge.setCovered.bind(bridge);
    if (!covered) {
      void setCovered(false);
      const timer = setTimeout(() => setSnapshot(null), SNAPSHOT_LINGER_MS);
      return () => clearTimeout(timer);
    }
    if (!onScreen.current) {
      void setCovered(true);
      return undefined;
    }
    let current = true;
    void (async () => {
      const url = await snapshotInTime(bridge);
      if (!current) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      flushSync(() => setSnapshot(url));
      if (url) await nextPaint();
      if (current) void setCovered(true);
    })();
    return () => {
      current = false;
    };
  }, [bridge, covered]);

  useEffect(() => {
    if (!snapshot) return undefined;
    return () => URL.revokeObjectURL(snapshot);
  }, [snapshot]);

  const nativeVisible = visible && (!covered || Boolean(bridge?.setCovered));
  // A panel that leaves hides the page before the frame that no longer has room
  // for it. The microtask lets a panel that takes over in the same commit claim
  // the page first, so switching conversations never blanks it.
  useLayoutEffect(() => {
    if (nativeVisible) {
      claimNativePage(panel);
      return undefined;
    }
    let current = true;
    queueMicrotask(() => {
      if (current) showNativePage(bridge, panel, false);
    });
    return () => {
      current = false;
    };
  }, [bridge, nativeVisible, panel]);

  useEffect(() => {
    if (nativeVisible) showNativePage(bridge, panel, true);
  }, [bridge, nativeVisible, panel]);

  return snapshot;
}
