import type { BrowserHandbackOutcome } from "@dokod/sdk";
import type { DownloadFailure, RemoteTabDownload, ConnectionState, TabInfoMessages } from "@dokod/remote-tab";
import type { ControlBarMessages } from "@dokod/remote-tab/control-bar";

export const supportedDokodLocales = ["en", "zh-CN"] as const;
export type DokodLocale = (typeof supportedDokodLocales)[number];

export const ZK_LOCALE_STORAGE_KEY = "zk.locale";
export const ZK_LOCALE_COOKIE_NAME = "zk.locale";

export interface DokodLocaleMeta {
  readonly code: DokodLocale;
  readonly sharedCode: "en" | "zh";
  readonly nativeName: string;
  readonly textLayout: "alphabetic" | "cjk";
  readonly browserPrefixes: readonly string[];
}

export const dokodLocaleRegistry: readonly DokodLocaleMeta[] = [
  {
    code: "en",
    sharedCode: "en",
    nativeName: "English",
    textLayout: "alphabetic",
    browserPrefixes: ["en"],
  },
  {
    code: "zh-CN",
    sharedCode: "zh",
    nativeName: "简体中文",
    textLayout: "cjk",
    browserPrefixes: ["zh"],
  },
];

export function getDokodLocaleMeta(locale: DokodLocale): DokodLocaleMeta {
  return (
    dokodLocaleRegistry.find((entry) => entry.code === locale) ??
    dokodLocaleRegistry[0]!
  );
}

export function parseDokodLocale(raw: string | null | undefined): DokodLocale | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase().replace(/_/g, "-");
  if (!normalized) return null;

  for (const entry of dokodLocaleRegistry) {
    if (
      normalized === entry.code.toLowerCase() ||
      normalized === entry.sharedCode.toLowerCase()
    ) {
      return entry.code;
    }
  }

  let best: { code: DokodLocale; length: number } | null = null;
  for (const entry of dokodLocaleRegistry) {
    for (const prefix of entry.browserPrefixes) {
      if (normalized === prefix || normalized.startsWith(`${prefix}-`)) {
        if (!best || prefix.length > best.length) {
          best = { code: entry.code, length: prefix.length };
        }
      }
    }
  }
  return best?.code ?? null;
}

function readCookieValue(name: string): string | null {
  if (typeof document === "undefined") return null;
  const cookies = document.cookie ? document.cookie.split(";") : [];
  const target = `${name}=`;
  for (const part of cookies) {
    const trimmed = part.trim();
    if (trimmed.startsWith(target)) {
      try {
        return decodeURIComponent(trimmed.slice(target.length));
      } catch {
        return trimmed.slice(target.length);
      }
    }
  }
  return null;
}

export function readStoredDokodLocale(): DokodLocale | null {
  if (typeof window !== "undefined") {
    try {
      const fromStorage = parseDokodLocale(
        window.localStorage.getItem(ZK_LOCALE_STORAGE_KEY),
      );
      if (fromStorage) return fromStorage;
    } catch {
      // Ignore storage restrictions.
    }
  }
  return parseDokodLocale(readCookieValue(ZK_LOCALE_COOKIE_NAME));
}

export function detectBrowserDokodLocale(): DokodLocale {
  if (typeof navigator === "undefined") return "en";
  const candidates =
    Array.isArray(navigator.languages) && navigator.languages.length > 0
      ? navigator.languages
      : navigator.language
        ? [navigator.language]
        : [];
  for (const tag of candidates) {
    const matched = parseDokodLocale(tag);
    if (matched) return matched;
  }
  return "en";
}

export function resolveInitialDokodLocale(): DokodLocale {
  return readStoredDokodLocale() ?? detectBrowserDokodLocale();
}

export function persistDokodLocale(locale: DokodLocale): void {
  const { sharedCode } = getDokodLocaleMeta(locale);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(ZK_LOCALE_STORAGE_KEY, sharedCode);
    } catch {
      // Ignore storage restrictions.
    }
  }
  if (typeof document !== "undefined") {
    const maxAge = 60 * 60 * 24 * 365;
    const base = `${ZK_LOCALE_COOKIE_NAME}=${encodeURIComponent(sharedCode)}; path=/; max-age=${maxAge}; samesite=lax`;
    try {
      const host = typeof window !== "undefined" ? window.location.hostname : "";
      if (host === "dokod.ai" || host.endsWith(".dokod.ai")) {
        document.cookie = `${base}; domain=.dokod.ai`;
      } else {
        document.cookie = base;
      }
    } catch {
      // Ignore cookie write errors.
    }
  }
}

export interface BrowserLiveCopy {
  readonly docTitle: string;
  readonly langSwitchAria: string;
  readonly control: ControlBarMessages;
  readonly moreActions: string;
  readonly navAria: string;
  readonly back: string;
  readonly forward: string;
  readonly reload: string;
  readonly urlAria: string;
  readonly go: string;
  readonly switchTabAria: string;
  readonly tabsLabel: string;
  readonly viewOnly: string;
  readonly streamOrigin: string;
  readonly screenAria: string;
  readonly videoAria: string;
  readonly keyboardAria: string;
  readonly resumeButton: string;
  readonly textComposerLabel: string;
  readonly textComposerPlaceholder: string;
  readonly sendButton: string;
  readonly hideTextAria: string;
  readonly tabListAria: string;
  readonly blankTabTitle: string;
  readonly closeTab: string;
  readonly showText: string;
  readonly dialogAccept: string;
  readonly dialogCancel: string;
  readonly filesWanted: string;
  readonly filesChoose: string;
  readonly filesUploading: string;
  readonly formatDownload: Readonly<Record<Exclude<RemoteTabDownload["state"], "elsewhere" | "failed"> | DownloadFailure, (name: string) => string>>;
  /** In the App, which cannot save files. */
  readonly formatDownloadKept: (name: string) => string;
  readonly resumeDialogTitle: string;
  readonly resumeDialogDescription: string;
  readonly resumeConfirm: string;
  readonly resumeCancel: string;
  readonly connectionTitle: Record<ConnectionState, string>;
  readonly connectionDescription: Record<ConnectionState, string>;
  readonly streamSwitching: string;
  readonly streamLiveWebRTC: string;
  readonly streamLiveStills: string;
  readonly streamWaitingVideo: string;
  readonly streamEnded: string;
  readonly streamPaused: string;
  readonly streamDisconnected: string;
  readonly formatFrameSize: (width: number, height: number) => string;
  readonly emptyWaitingPage: string;
  readonly emptyConnectingVideo: string;
  readonly emptyInterrupted: string;
  readonly emptyVideoFailed: string;
  readonly info: TabInfoMessages;
  readonly statusConnecting: string;
  readonly statusLive: string;
  readonly statusReconnecting: string;
  readonly statusDisconnectedRetry: string;
  readonly statusPaused: string;
  readonly statusGrantExpired: string;
  readonly statusResuming: string;
  readonly statusEnded: string;
  readonly errUnauthenticated: string;
  readonly errUncertain: string;
  readonly errFailed: string;
  readonly errDisconnected: string;
  readonly errMissingTab: string;
  readonly errTakeoverUncertain: string;
  readonly handedBack: Readonly<Record<BrowserHandbackOutcome, string>>;
  readonly emptyCrashed: string;
  readonly statusFree: string;
  readonly statusWatching: string;
  readonly statusCrashed: string;
  readonly statusTabClosed: string;
  readonly resultErrors: Readonly<Record<string, string>>;
}

export const browserLiveMessages: Record<DokodLocale, BrowserLiveCopy> = {
  en: {
    docTitle: "dokod Browser - Live View",
    langSwitchAria: "Language",
    control: {
      agentHolding: "Agent in control",
      humanTakeover: "You have control of this tab",
      needsHelp: "Needs your help",
      takeOver: "Take over",
      handBack: "Hand back to Agent",
      end: "End collaboration",
      dismiss: "Close",
      moveBack: "Double-click to reset position",
    },
    moreActions: "More actions",
    navAria: "Browser navigation",
    back: "Back",
    forward: "Forward",
    reload: "Reload",
    urlAria: "Page address",
    go: "Go",
    switchTabAria: "Switch tab",
    tabsLabel: "Tabs",
    viewOnly: "View only",
    streamOrigin: "Remote browser",
    screenAria: "Browser screen. Take control to interact.",
    videoAria: "Browser tab video",
    keyboardAria: "Remote browser keyboard input",
    resumeButton: "Resume browser",
    textComposerLabel: "Send text",
    textComposerPlaceholder: "Type CJK text, 2FA codes, or pasted content",
    sendButton: "Send",
    hideTextAria: "Hide text input",
    tabListAria: "Browser tabs",
    blankTabTitle: "New Tab",
    closeTab: "Close tab",
    showText: "Send text",
    dialogAccept: "OK",
    dialogCancel: "Cancel",
    filesWanted: "This page asks for files.",
    filesChoose: "Choose files",
    filesUploading: "Uploading…",
    formatDownload: {
      saving: (name) => `Downloading ${name}…`,
      saved: (name) => `Saved ${name}`,
      too_large: (name) => `${name} is over 50 MB and can't be downloaded.`,
      stopped: (name) => `${name} didn't finish downloading. Download it again from the original page. Files over 50 MB can't be downloaded.`,
      unfinished: (name) => `${name} didn't finish downloading. Download it again from the original page.`,
    },
    formatDownloadKept: (name) => `${name} is ready. Open this tab on a computer to save it.`,
    resumeDialogTitle: "Resume browser?",
    resumeDialogDescription:
      "This will wake the paused browser so you can continue viewing. Resuming incurs compute usage.",
    resumeConfirm: "Resume & continue",
    resumeCancel: "Cancel",
    connectionTitle: {
      connecting: "Connecting to browser",
      live: "",
      reconnecting: "Connection interrupted",
      paused: "Browser paused",
      unavailable: "Unable to connect to browser",
      ended: "Live view ended",
    },
    connectionDescription: {
      connecting:
        "Fetching live stream. Viewing never wakes a paused browser automatically.",
      live: "",
      reconnecting:
        "Attempting to reconnect. Reconnecting will not wake a paused browser.",
      paused:
        "Viewing does not wake the browser automatically. Resume it to continue viewing or interacting.",
      unavailable:
        "Try resuming the browser. Error details are shown in the top status bar.",
      ended:
        "The tab is no longer available here. Details are shown in the top status bar.",
    },
    streamSwitching: "Switching tab…",
    streamLiveWebRTC: "Live (WebRTC)",
    streamLiveStills: "Live (images)",
    streamWaitingVideo: "Waiting for video",
    streamEnded: "Stream ended",
    streamPaused: "Stream paused",
    streamDisconnected: "Disconnected",
    formatFrameSize: (width, height) => `${width} × ${height} (Fit)`,
    emptyWaitingPage: "Waiting for page view",
    emptyConnectingVideo: "Connecting to tab video…",
    emptyInterrupted:
      "Video connection interrupted. Waiting for stream to recover…",
    emptyVideoFailed: "The video did not get through",
    info: {
      title: "Picture info",
      close: "Close picture info",
      auto: "Auto",
      picture: "Source",
      waiting: "Connecting…",
      reason: "Why no video",
      size: "Size",
      frameRate: "Frame rate",
      bitrate: "Bitrate",
      route: "Route",
      direct: "Direct",
      relayed: "Relayed",
      codec: "Codec",
      latency: "Round trip",
      loss: "Packet loss",
      lastImage: "Last image",
      failures: {
        unsupported: "This browser does not support WebRTC",
        refused: "The cloud browser could not send video",
        timeout: "No video within 20 seconds",
        network: "The network connection failed",
        stopped: "The cloud browser stopped the video",
        failed: "The video could not start",
      },
    },
    statusConnecting: "Connecting…",
    statusLive: "Connected",
    statusReconnecting:
      "Connection lost, reconnecting…",
    statusDisconnectedRetry:
      'Disconnected. The browser may be paused—click "Resume browser" to reconnect.',
    statusPaused:
      'Browser is paused. Viewing will not wake it—click "Resume browser" to continue.',
    statusGrantExpired: "Live view authorization expired. Reopen this page.",
    statusResuming: "Resuming browser…",
    statusEnded: "Live view ended",
    errUnauthenticated: "Please sign in to dokod first",
    errUncertain:
      "Action unconfirmed. Check the current state before resubmitting text.",
    errFailed: "Disconnected or action failed",
    errDisconnected: "Disconnected",
    errMissingTab: "This link is incomplete. Ask the Agent for a new one.",
    errTakeoverUncertain:
      "Takeover result unconfirmed. Check the current control state.",
    handedBack: {
      continued: "Handed back. The Agent continues.",
      not_notified: "The Agent could not be notified. Say “continue” in the conversation.",
      thread_ended: "This conversation can't continue. The tab stays open.",
      tab_closed: "This conversation can't continue, so the private tab was closed.",
    },
    emptyCrashed: "This page crashed",
    statusFree: "You can use this tab",
    statusWatching: "You are watching. This link does not allow control.",
    statusCrashed: "This page crashed. Reload it, then tell the Agent to continue.",
    statusTabClosed: "This tab was closed",
    resultErrors: {
      control_required: "Take over first",
      page_not_responding:
        "This page isn’t responding. Reload it before handing it back to the Agent.",
      denied: "This action is not permitted by your current authorization",
      address_refused: "Only http and https addresses can be opened",
      file_too_large: "A file can be up to 50 MB",
      no_room: "The cloud browser has no room for more files. Close tabs that you uploaded files in, then try again.",
      copy_failed: "The text was copied in the cloud browser only, because this browser blocks access to the clipboard",
    },
  },
  "zh-CN": {
    docTitle: "dokod Browser - 实时画面",
    langSwitchAria: "切换语言",
    control: {
      agentHolding: "Agent 控制中",
      humanTakeover: "你已接管此标签页",
      needsHelp: "需要你帮忙",
      takeOver: "接管",
      handBack: "交还给 Agent",
      end: "结束协作",
      dismiss: "关闭",
      moveBack: "双击回到原位",
    },
    moreActions: "更多操作",
    navAria: "浏览器导航",
    back: "后退",
    forward: "前进",
    reload: "刷新",
    urlAria: "页面地址",
    go: "前往",
    switchTabAria: "切换标签页",
    tabsLabel: "标签页",
    viewOnly: "只读",
    streamOrigin: "远端浏览器",
    screenAria: "云端浏览器画面，接管后可操作",
    videoAria: "云端标签页视频",
    keyboardAria: "远端浏览器键盘输入",
    resumeButton: "恢复浏览器",
    textComposerLabel: "输入文字",
    textComposerPlaceholder: "中文、验证码或粘贴内容",
    sendButton: "发送",
    hideTextAria: "收起文字输入",
    tabListAria: "浏览器标签页",
    blankTabTitle: "空白页",
    closeTab: "关闭标签页",
    showText: "输入文字",
    dialogAccept: "确定",
    dialogCancel: "取消",
    filesWanted: "网页要选择文件。",
    filesChoose: "选择文件",
    filesUploading: "正在上传…",
    formatDownload: {
      saving: (name) => `正在下载 ${name}…`,
      saved: (name) => `已保存 ${name}`,
      too_large: (name) => `${name} 超过 50 MB，无法下载。`,
      stopped: (name) => `${name} 下载没完成，请回到原网页重新下载。超过 50 MB 的文件无法下载。`,
      unfinished: (name) => `${name} 下载没完成，请回到原网页重新下载。`,
    },
    formatDownloadKept: (name) => `${name} 已下载好，请在电脑上打开这个标签页保存`,
    resumeDialogTitle: "恢复浏览器？",
    resumeDialogDescription:
      "将唤醒原浏览器以继续观看，恢复运行后会产生运行费用。",
    resumeConfirm: "恢复并继续",
    resumeCancel: "取消",
    connectionTitle: {
      connecting: "正在连接浏览器",
      live: "",
      reconnecting: "与浏览器的连接中断",
      paused: "浏览器已暂停",
      unavailable: "暂时无法连接浏览器",
      ended: "已退出观看",
    },
    connectionDescription: {
      connecting: "正在获取实时画面，观看不会自动唤醒浏览器。",
      live: "",
      reconnecting: "正在尝试重新连接。重连不会自动唤醒已暂停的浏览器。",
      paused: "观看不会自动唤醒浏览器。恢复后继续查看和操作。",
      unavailable: "可以尝试恢复原浏览器。错误原因显示在顶部状态栏。",
      ended: "这里已经看不到这个标签页，原因显示在顶部状态栏。",
    },
    streamSwitching: "正在切换标签页…",
    streamLiveWebRTC: "实时画面 (WebRTC)",
    streamLiveStills: "实时画面（图片）",
    streamWaitingVideo: "等待视频画面",
    streamEnded: "直播已结束",
    streamPaused: "画面已暂停",
    streamDisconnected: "画面未连接",
    formatFrameSize: (width, height) => `${width} × ${height}（适应窗口）`,
    emptyWaitingPage: "等待页面画面",
    emptyConnectingVideo: "正在连接标签页视频…",
    emptyInterrupted: "视频连接暂时中断，正在等待画面恢复…",
    emptyVideoFailed: "视频没有连上",
    info: {
      title: "画面信息",
      close: "关闭画面信息",
      auto: "自动",
      picture: "传输方式",
      waiting: "正在连接…",
      reason: "没有视频的原因",
      size: "画面尺寸",
      frameRate: "帧率",
      bitrate: "码率",
      route: "线路",
      direct: "直连",
      relayed: "中转",
      codec: "编码",
      latency: "往返延迟",
      loss: "丢包",
      lastImage: "距上一张图片",
      failures: {
        unsupported: "当前浏览器不支持 WebRTC",
        refused: "云端浏览器无法发送视频",
        timeout: "20 秒内没有收到视频",
        network: "网络连接失败",
        stopped: "云端浏览器停止了视频",
        failed: "视频未能启动",
      },
    },
    statusConnecting: "正在连接…",
    statusLive: "已连接",
    statusReconnecting: "连接中断，正在重连…",
    statusDisconnectedRetry:
      "连接已断开。浏览器可能已暂停，点击“恢复浏览器”重新连接",
    statusPaused: "浏览器已暂停，观看不会唤醒它。点击“恢复浏览器”继续",
    statusGrantExpired: "观看授权已失效，请重新打开页面",
    statusResuming: "正在恢复浏览器…",
    statusEnded: "观看已结束",
    errUnauthenticated: "请先登录 dokod",
    errUncertain: "操作未确认，请检查当前状态，不要重复提交文字",
    errFailed: "连接已断开或操作失败",
    errDisconnected: "连接已断开",
    errMissingTab: "链接不完整，请让 Agent 重新发一个",
    errTakeoverUncertain: "接管结果未确认，请查看当前控制状态",
    handedBack: {
      continued: "已交还，Agent 会接着做。",
      not_notified: "没能通知 Agent，请在对话里说一声“继续”",
      thread_ended: "这个对话无法继续，标签页会保留",
      tab_closed: "这个对话无法继续，无痕标签页已关闭",
    },
    emptyCrashed: "网页崩溃了",
    statusFree: "你可以直接操作这个标签页",
    statusWatching: "正在观看，这个链接不能操作",
    statusCrashed: "网页崩溃了。重新加载后，在对话里让 Agent 继续",
    statusTabClosed: "这个标签页已经关闭",
    resultErrors: {
      control_required: "请先接管",
      page_not_responding: "网页没有响应，请刷新后再交还给 Agent。",
      denied: "当前授权不允许此操作",
      address_refused: "只能打开 http 和 https 地址",
      file_too_large: "单个文件最大 50 MB",
      no_room: "云端浏览器放不下更多文件，请关闭上传过文件的标签页后重试",
      copy_failed: "文字只复制到了云端浏览器，当前浏览器不允许写入剪贴板",
    },
  },
};
