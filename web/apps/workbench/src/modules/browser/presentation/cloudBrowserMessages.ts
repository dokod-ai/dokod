import type { RemoteTabMessages, TabInfoMessages } from "@dokod/remote-tab";
import type { useDokodI18n } from "../../../i18n";

type Translate = ReturnType<typeof useDokodI18n>["t"];

function cloudText(t: Translate, key: string, values?: Record<string, string>): string {
  return t(`workspaces.preview.cloudBrowser.${key}`, values);
}

function infoMessages(t: Translate): TabInfoMessages {
  const text = (key: string) => cloudText(t, `info.${key}`);
  return {
    title: text("title"),
    close: text("close"),
    auto: text("auto"),
    picture: text("picture"),
    waiting: text("waiting"),
    reason: text("reason"),
    size: text("size"),
    frameRate: text("frameRate"),
    bitrate: text("bitrate"),
    route: text("route"),
    direct: text("direct"),
    relayed: text("relayed"),
    codec: text("codec"),
    latency: text("latency"),
    loss: text("loss"),
    lastImage: text("lastImage"),
    failures: {
      unsupported: text("failures.unsupported"),
      refused: text("failures.refused"),
      timeout: text("failures.timeout"),
      network: text("failures.network"),
      stopped: text("failures.stopped"),
      failed: text("failures.failed"),
    },
  };
}

/** Shared localized strings for `RemoteTab` (kept free of runtime `@dokod/remote-tab` imports). */
export function cloudBrowserTabMessages(t: Translate): RemoteTabMessages {
  return {
    screenAria: cloudText(t, "screenAria"),
    videoAria: cloudText(t, "tabAria"),
    keyboardAria: cloudText(t, "keyboardAria"),
    emptyWaitingPage: cloudText(t, "connecting"),
    emptyConnectingVideo: cloudText(t, "connecting"),
    emptyInterrupted: cloudText(t, "reconnecting"),
    emptyVideoFailed: cloudText(t, "videoFailed"),
    emptyCrashed: t("workspaces.preview.desktopBrowserPageCrashed"),
    reload: t("workspaces.preview.reloadTitle"),
    dialogAccept: t("common.actions.confirm"),
    dialogCancel: t("common.actions.cancel"),
    filesWanted: cloudText(t, "filesWanted"),
    filesChoose: cloudText(t, "filesChoose"),
    filesUploading: cloudText(t, "filesUploading"),
    info: infoMessages(t),
  };
}
