import type { CenterBrowser } from "../../ports/accountCenter";
import { isDesktopShell } from "../../../../shared/desktopShell";
import { downloadBlob } from "../../../../shared/fileDownload";
import { answerPaymentReturns } from "../../../../shared/paymentReturn";

export function createCenterBrowser(): CenterBrowser {
  return {
    now: () => new Date(),
    orderKey: () => crypto.randomUUID(),
    reserveTab() {
      const tab = window.open("about:blank", "_blank");
      if (tab) tab.opener = null;
      return {
        go(url) {
          if (!tab || tab.closed) return false;
          tab.location.replace(url);
          return true;
        },
        cancel() {
          if (tab && !tab.closed) tab.close();
        },
      };
    },
    opensExternally: () => isDesktopShell(),
    openExternal(url) {
      window.open(url, "_blank", "noopener,noreferrer");
    },
    whenBack(action, signal) {
      window.addEventListener("focus", action, { signal });
      document.addEventListener("visibilitychange", () => { if (!document.hidden) action(); }, { signal });
    },
    onPaymentReturn: answerPaymentReturns,
    saveCsv: (name, csv) => downloadBlob(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }), name),
  };
}
