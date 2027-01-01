import { isDesktopShell } from "../../../../shared/desktopShell";

/** Reserve a tab in the original click so the address can be fetched asynchronously. */
export function reserveDriveLinkTab() {
  const tab = window.open("about:blank", "_blank");
  if (!tab) return null;
  tab.opener = null;

  return {
    navigate(url: string) {
      if (tab.closed) return;
      const anchor = tab.document.createElement("a");
      anchor.href = url;
      anchor.rel = "noopener noreferrer";
      anchor.referrerPolicy = "no-referrer";
      tab.document.body.append(anchor);
      anchor.click();
      anchor.remove();
    },
    close() {
      tab.close();
    },
  };
}

/** The desktop shell opens a link in the system browser; no tab handle exists. */
export function driveOpensExternally(): boolean {
  return isDesktopShell();
}

export function openDriveLinkExternally(url: string): void {
  window.open(url, "_blank", "noopener,noreferrer");
}
