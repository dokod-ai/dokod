import {
  createDokodClient,
  DokodClientError,
  DokodServerError,
  type BrowserTab,
  type BrowserViewCommand,
  type BrowserHandbackOutcome,
} from "@dokod/sdk";
import { BrowserViewError } from "@dokod/sdk/browser-live";
import { RemoteTab, type DownloadFailure, type RemoteTabDownload, type RemoteTabState } from "@dokod/remote-tab";
import { ControlBar, type ControlBarPlace } from "@dokod/remote-tab/control-bar";
import { appAround } from "./app.js";
import {
  browserLiveMessages,
  getDokodLocaleMeta,
  parseDokodLocale,
  persistDokodLocale,
  resolveInitialDokodLocale,
  type DokodLocale,
} from "./i18n.js";

// The page around one cloud Browser tab: control, navigation, its popups and notices.
// The tab itself, with its picture, input and connection, is a RemoteTab.

type NoticeSpec =
  | { kind: "none" }
  | { kind: "takeover-uncertain" }
  | { kind: "handed-back"; outcome: BrowserHandbackOutcome }
  | { kind: "download"; name: string; state: Exclude<RemoteTabDownload["state"], "elsewhere" | "failed"> | DownloadFailure }
  | { kind: "download-kept"; name: string }
  | { kind: "error"; error: unknown };

class MissingTabError extends Error {
  constructor() {
    super("MISSING_TAB");
  }
}

let noticeSpec: NoticeSpec = { kind: "none" };
let noticeDismissTimer: ReturnType<typeof setTimeout> | undefined;
let composerOpen = false;
let handingBack = false;
let reportedTabs: readonly BrowserTab[] = [];

function copy() {
  return browserLiveMessages[locale];
}

function byId<T extends HTMLElement>(id: string, kind: { new (): T }): T {
  const found = document.getElementById(id);
  if (!(found instanceof kind)) throw new Error(`Missing #${id}`);
  return found;
}

function formatError(error: unknown): string {
  const t = copy();
  if (error instanceof MissingTabError) return t.errMissingTab;
  if (error instanceof DokodClientError && error.kind === "NETWORK_UNCONFIRMED") return t.errDisconnected;
  if (error instanceof DokodServerError && error.reason === "UNAUTHENTICATED") return t.errUnauthenticated;
  if (error instanceof BrowserViewError) {
    if (error.code === "disconnected" && !error.uncertain) return t.errDisconnected;
    return t.resultErrors[error.code] || (error.uncertain ? t.errUncertain : t.errFailed);
  }
  return t.errFailed;
}

const langSwitch = byId("lang-switch", HTMLElement);
const langButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-locale]"));
const statusText = byId("status", HTMLElement);
const moreActions = byId("more-actions", HTMLButtonElement);

const navBar = byId("nav-bar", HTMLElement);
const back = byId("back", HTMLButtonElement);
const forward = byId("forward", HTMLButtonElement);
const reload = byId("reload", HTMLButtonElement);
const navigationForm = byId("navigation", HTMLFormElement);
const urlInput = byId("url", HTMLInputElement);
const go = byId("go", HTMLButtonElement);
const tabPicker = byId("tab-picker", HTMLButtonElement);
const viewMode = byId("view-mode", HTMLElement);
const viewModeLabel = byId("view-mode-label", HTMLElement);
const streamLabel = byId("stream-label", HTMLElement);
const streamOrigin = byId("stream-origin", HTMLElement);

const connectionPanel = byId("connection-panel", HTMLElement);
const connectionTitle = byId("connection-title", HTMLElement);
const connectionDescription = byId("connection-description", HTMLElement);
const resume = byId("resume", HTMLButtonElement);
const noticeText = byId("notice", HTMLElement);

const textComposer = byId("text-composer", HTMLElement);
const textLabel = byId("text-label", HTMLElement);
const textInput = byId("text", HTMLInputElement);
const sendButton = byId("send", HTMLButtonElement);
const hideText = byId("hide-text", HTMLButtonElement);
const frameSize = byId("frame-size", HTMLElement);

const tabList = byId("tab-list", HTMLElement);
const tabs = byId("tabs", HTMLElement);
const tools = byId("tools", HTMLElement);
const closeTab = byId("close", HTMLButtonElement);
const closeLabel = byId("close-label", HTMLElement);
const showText = byId("show-text", HTMLButtonElement);
const showTextLabel = byId("show-text-label", HTMLElement);
const showInfo = byId("show-info", HTMLButtonElement);
const showInfoLabel = byId("show-info-label", HTMLElement);
const request = byId("request", HTMLElement);

const resumeDialog = byId("resume-dialog", HTMLDialogElement);
const resumeTitle = byId("resume-title", HTMLElement);
const resumeDescription = byId("resume-description", HTMLElement);
const confirmResume = byId("confirm-resume", HTMLButtonElement);
const cancelResume = byId("cancel-resume", HTMLButtonElement);
const params = new URLSearchParams(location.search);
const context = params.get("context");
const tab = params.get("tab");
const app = appAround(params, (action) => {
  switch (action.type) {
    case "navigate":
      return goTo(action.url);
    case "show_tab":
      return void cloudTab.show(action.id);
    case "text":
      return showText.click();
    case "info":
      return cloudTab.toggleInfo();
    case "blur":
      textInput.blur();
      cloudTab.blur();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      return;
    default:
      return cloudTab.act({ type: action.type });
  }
});
// The App has a language and a look of its own, which need not be those of the phone.
let locale: DokodLocale = app ? (parseDokodLocale(params.get("lang")) ?? "en") : resolveInitialDokodLocale();
if (app) {
  document.body.classList.add("in-app");
  document.documentElement.dataset.theme = params.get("theme") === "dark" ? "dark" : "light";
}
const client = createDokodClient({ fetch, credentials: "same-origin" });
const tabView = byId("tab-view", HTMLElement);
tabView.addEventListener("pointerdown", () => {
  if (document.activeElement === textInput) textInput.blur();
});
const cloudTab = new RemoteTab(tabView, {
  messages: copy(),
  open(wake, signal) {
    if (!context || !tab) return Promise.reject(new MissingTabError());
    if (app) return app.open(wake, signal);
    const allowControl = params.get("watch") !== "1";
    return client.browser.createLiveView(context, { tabId: tab, allowControl, resume: wake }, signal);
  },
  keepsDownloads: app !== undefined,
  onChange: render,
  onHandedBack: (outcome) => setNotice({ kind: "handed-back", outcome }),
  onDownload({ name, state, failure = "unfinished" }) {
    if (state === "failed") setNotice({ kind: "download", name, state: failure });
    else if (state !== "elsewhere") setNotice({ kind: "download", name, state });
    else setNotice(app ? { kind: "download-kept", name } : { kind: "none" });
  },
  onResult(error) {
    if (error !== undefined) setNotice({ kind: "error", error });
    else clearError();
  },
});

// In the App the bar has a place of its own below the picture, where it covers nothing.
const barPlaces = app ? undefined : new Map<string, ControlBarPlace>();
const controlBar = new ControlBar(
  byId("tab-control", HTMLElement),
  {
    takeOver: () => void takeOver(),
    handBack,
    end: () => cloudTab.act({ type: "end" }),
    dismissProblem: () => setNotice({ kind: "none" }),
  },
  barPlaces,
);

function setNotice(spec: NoticeSpec) {
  clearTimeout(noticeDismissTimer);
  noticeSpec = spec;
  renderNotice();
  // An Agent that did not go on by itself needs the user, however long they look away.
  const lasting = spec.kind === "handed-back" && spec.outcome !== "continued";
  const underWay = spec.kind === "download" && spec.state === "saving";
  if (spec.kind !== "none" && !lasting && !underWay) noticeDismissTimer = setTimeout(() => setNotice({ kind: "none" }), 8_000);
}

/** Something worked, so an earlier error is over. What became of the Agent or a download still holds. */
function clearError() {
  if (noticeSpec.kind === "error" || noticeSpec.kind === "takeover-uncertain") setNotice({ kind: "none" });
}

function describeNotice(): string {
  const t = copy();
  return {
    none: () => "",
    "takeover-uncertain": () => t.errTakeoverUncertain,
    "handed-back": () => {
      if (noticeSpec.kind !== "handed-back") return "";
      // The Agent went on, and needs the user again already.
      return noticeSpec.outcome === "continued" && describeRequest() ? "" : t.handedBack[noticeSpec.outcome];
    },
    download: () => (noticeSpec.kind === "download" ? t.formatDownload[noticeSpec.state](noticeSpec.name) : ""),
    "download-kept": () => (noticeSpec.kind === "download-kept" ? t.formatDownloadKept(noticeSpec.name) : ""),
    error: () => formatError(noticeSpec.kind === "error" && noticeSpec.error),
  }[noticeSpec.kind]();
}

/** What went wrong is told in the bar that controls the tab, as long as that is there. */
function renderNotice() {
  const { control, connection, canControl, shown, taking } = cloudTab.state;
  const t = copy(), text = describeNotice();
  const owner = connection === "live" && canControl && control?.mode !== "default" ? control?.mode : undefined;
  const failed =
    noticeSpec.kind === "error" ||
    noticeSpec.kind === "takeover-uncertain" ||
    (noticeSpec.kind === "handed-back" && noticeSpec.outcome === "not_notified");
  const inBar = owner !== undefined && failed;
  controlBar.show({ tab: shown, owner, request: describeRequest(), busy: taking || handingBack, problem: inBar ? text : "" }, t.control);
  noticeText.textContent = inBar ? "" : text;
}

/** What the Agent wants from the user, who has the tab because of it. */
function describeRequest(): string {
  const { control } = cloudTab.state;
  if (control?.mode !== "human") return "";
  if (control.reason === "page_crashed") return copy().statusCrashed;
  return control.reason === "agent_handoff" ? (control.note ?? "") : "";
}

function describeStatus(state: RemoteTabState): string {
  const t = copy();
  switch (state.reason?.kind) {
    case "resuming":
      return t.statusResuming;
    case "grant-expired":
      return t.statusGrantExpired;
    case "tab-closed":
      return t.statusTabClosed;
    case "error":
      return formatError(state.reason.error);
  }
  switch (state.connection) {
    case "connecting":
      return t.statusConnecting;
    case "reconnecting":
      return t.statusReconnecting;
    case "paused":
      return t.statusPaused;
    case "unavailable":
      return t.statusDisconnectedRetry;
    case "ended":
      return t.statusEnded;
    case "live":
      if (state.crashed) return t.statusCrashed;
      if (!state.canControl) return t.statusWatching;
      return state.control?.mode === "default" ? t.statusFree : t.statusLive;
  }
}

function describeStream(state: RemoteTabState): string {
  const t = copy();
  if (state.connection === "live") {
    if (state.switching) return t.streamSwitching;
    if (state.width > 0) {
      if (!state.playing) return t.streamWaitingVideo;
      return state.stills ? t.streamLiveStills : t.streamLiveWebRTC;
    }
  }
  if (state.connection === "ended") return t.streamEnded;
  return state.connection === "paused" ? t.streamPaused : t.streamDisconnected;
}

function render(state: RemoteTabState) {
  const t = copy();
  const live = state.connection === "live";
  const canNavigate = state.usable && !state.switching;
  const current = state.tabs.find((item) => item.id === state.shown);
  document.body.dataset.control = state.control?.mode ?? "disconnected";
  document.title = current?.title || t.docTitle;

  statusText.textContent = statusText.title = describeStatus(state);
  streamLabel.textContent = describeStream(state);
  frameSize.textContent = state.width > 0 ? t.formatFrameSize(state.width, state.height) : "";
  viewMode.hidden = state.usable;
  const asked = describeRequest();
  request.hidden = !asked;
  request.textContent = asked;

  connectionPanel.hidden = live;
  connectionTitle.textContent = t.connectionTitle[state.connection];
  // Elsewhere the status bar tells the reason.
  const reason = app && (state.reason || state.connection === "unavailable" || state.connection === "ended");
  connectionDescription.textContent = reason ? describeStatus(state) : t.connectionDescription[state.connection];
  resume.hidden = state.connection !== "paused" && state.connection !== "unavailable";

  for (const button of [back, forward, reload, go]) button.disabled = !canNavigate;
  closeTab.disabled = !live || !state.canControl || state.switching;
  showInfo.disabled = state.connection === "paused" || state.connection === "ended";
  urlInput.readOnly = !canNavigate;
  // Every report of the Browser brings a new list. In between, a typed address stays.
  if (state.tabs !== reportedTabs) {
    reportedTabs = state.tabs;
    if (live) for (const id of barPlaces?.keys() ?? []) if (!state.tabs.some((item) => item.id === id)) barPlaces?.delete(id);
    if (document.activeElement !== urlInput) urlInput.value = current?.url || "";
  }
  document
    .getElementById("address-symbol")
    ?.setAttribute("href", current?.url?.startsWith("https:") ? "#icon-lock" : "#icon-globe");

  if (!state.usable) composerOpen = false;
  textComposer.hidden = !composerOpen;
  for (const control of [textInput, sendButton, showText]) control.disabled = !state.interactive;

  renderNotice();
  renderTabs(state);
  tabPicker.title = current?.title || t.tabsLabel;
  tabPicker.hidden = state.tabs.length < 2;
  tabPicker.disabled = !live || state.switching;
  app?.tell({
    tabs: state.tabs.map(({ id, title, url }) => ({ id, title, url })),
    shown: state.shown,
    canNavigate,
    canClose: !closeTab.disabled,
    canType: !showText.disabled,
  });
}

const tabRows = new Map<
  string,
  { button: HTMLButtonElement; title: HTMLElement; address: HTMLElement; use: SVGUseElement }
>();

function createTabRow({ id }: BrowserTab) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "tab-option";
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.classList.add("icon");
  icon.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  icon.append(use);
  const description = document.createElement("span");
  description.className = "tab-description";
  const title = document.createElement("strong");
  const address = document.createElement("small");
  description.append(title, address);
  button.append(icon, description);
  button.onclick = () => {
    tabList.hidePopover();
    void cloudTab.show(id);
  };
  return { button, title, address, use };
}

function renderTabs({ tabs: list, shown }: RemoteTabState) {
  const t = copy();
  const ids = new Set(list.map((item) => item.id));
  for (const [id, row] of tabRows) {
    if (!ids.has(id)) {
      row.button.remove();
      tabRows.delete(id);
    }
  }
  for (const [index, item] of list.entries()) {
    let row = tabRows.get(item.id);
    if (!row) {
      row = createTabRow(item);
      tabRows.set(item.id, row);
    }
    const active = item.id === shown;
    const activeStr = String(active);
    if (row.button.getAttribute("aria-pressed") !== activeStr)
      row.button.setAttribute("aria-pressed", activeStr);
    const nextHref = active ? "#icon-check" : "#icon-browser";
    if (row.use.getAttribute("href") !== nextHref)
      row.use.setAttribute("href", nextHref);
    const title = item.title || item.url || t.blankTabTitle;
    if (row.title.textContent !== title) row.title.textContent = title;
    if (row.address.textContent !== (item.url || "")) row.address.textContent = item.url || "";
    const nextTitle = [title, item.url].filter(Boolean).join(" — ");
    if (row.button.title !== nextTitle) row.button.title = nextTitle;
    // Preserve the native focused node on every state tick and title change.
    if (tabs.children[index] !== row.button)
      tabs.insertBefore(row.button, tabs.children[index] || null);
  }
}

function renderLocale() {
  const t = copy();
  const meta = getDokodLocaleMeta(locale);
  document.documentElement.lang = locale;
  document.documentElement.setAttribute("data-text-layout", meta.textLayout);

  langSwitch.setAttribute("aria-label", t.langSwitchAria);
  for (const btn of langButtons) {
    btn.setAttribute("aria-pressed", String(btn.dataset.locale === locale));
  }

  moreActions.setAttribute("aria-label", t.moreActions);
  moreActions.title = t.moreActions;

  navBar.setAttribute("aria-label", t.navAria);
  back.setAttribute("aria-label", t.back);
  back.title = t.back;
  forward.setAttribute("aria-label", t.forward);
  forward.title = t.forward;
  reload.setAttribute("aria-label", t.reload);
  reload.title = t.reload;
  urlInput.setAttribute("aria-label", t.urlAria);
  go.setAttribute("aria-label", t.go);
  go.title = t.go;
  tabPicker.setAttribute("aria-label", t.switchTabAria);
  viewModeLabel.textContent = t.viewOnly;
  streamOrigin.textContent = t.streamOrigin;
  resume.textContent = t.resumeButton;

  textLabel.textContent = t.textComposerLabel;
  textInput.placeholder = t.textComposerPlaceholder;
  sendButton.textContent = t.sendButton;
  hideText.setAttribute("aria-label", t.hideTextAria);

  tabList.setAttribute("aria-label", t.tabListAria);
  tools.setAttribute("aria-label", t.moreActions);
  closeLabel.textContent = t.closeTab;
  showTextLabel.textContent = t.showText;
  showInfoLabel.textContent = t.info.title;

  resumeTitle.textContent = t.resumeDialogTitle;
  resumeDescription.textContent = t.resumeDialogDescription;
  confirmResume.textContent = t.resumeConfirm;
  cancelResume.textContent = t.resumeCancel;

  cloudTab.setMessages(t);
  render(cloudTab.state);
}

for (const btn of langButtons) {
  btn.addEventListener("click", () => {
    const next = btn.dataset.locale as DokodLocale | undefined;
    if (!next || next === locale) return;
    locale = next;
    persistDokodLocale(locale);
    renderLocale();
  });
}
noticeText.onclick = () => setNotice({ kind: "none" });

async function takeOver() {
  setNotice({ kind: "none" });
  try {
    await cloudTab.takeOver();
  } catch (error) {
    setNotice(
      error instanceof BrowserViewError && error.uncertain
        ? { kind: "takeover-uncertain" }
        : { kind: "error", error },
    );
  }
}

function handBack() {
  handingBack = true;
  setNotice({ kind: "none" });
  cloudTab
    .send({ type: "handback" })
    .then(
      clearError,
      (error: unknown) => setNotice({ kind: "error", error }),
    )
    .finally(() => {
      handingBack = false;
      renderNotice();
    });
}

resume.onclick = () => {
  resumeDialog.returnValue = "";
  resumeDialog.showModal();
};
resumeDialog.onclose = () => {
  if (resumeDialog.returnValue === "resume") void cloudTab.connect(true);
};

for (const [button, type] of [
  [back, "back"],
  [forward, "forward"],
  [reload, "reload"],
  [closeTab, "close_tab"],
] as const satisfies readonly (readonly [HTMLButtonElement, BrowserViewCommand["type"]])[])
  button.onclick = () => {
    cloudTab.act({ type });
    tools.hidePopover();
  };
function goTo(address: string) {
  let url = address.trim();
  if (!url) return;
  if (!/^[a-z]+:/i.test(url)) url = "https://" + url;
  cloudTab.act({ type: "navigate", url });
}
navigationForm.onsubmit = (event) => {
  event.preventDefault();
  if (!go.disabled) goTo(urlInput.value);
};
showText.onclick = () => {
  composerOpen = true;
  render(cloudTab.state);
  tools.hidePopover();
  textInput.focus();
};
showInfo.onclick = () => {
  cloudTab.toggleInfo();
  tools.hidePopover();
};
hideText.onclick = () => {
  composerOpen = false;
  render(cloudTab.state);
};
sendButton.onclick = () => {
  if (!textInput.value) return;
  cloudTab.send({ type: "text", text: textInput.value }).then(
    () => {
      textInput.value = "";
      clearError();
      tools.hidePopover();
      if (!app) cloudTab.focus();
    },
    (error: unknown) => setNotice({ kind: "error", error }),
  );
};
textInput.onkeydown = (event) => {
  if (event.key === "Enter" && !event.isComposing) sendButton.click();
};

// The keyboard of a phone lies over the page. What it leaves free shows the tab.
// The App makes the page smaller instead, and nothing else does while the page is as wide as before.
const { visualViewport } = window;
let full = { width: window.innerWidth, height: window.innerHeight };
visualViewport?.addEventListener("resize", () => {
  // The user zoomed in. `scale` does not tell: in an App on an iPhone it can stay at the size that
  // the page grew by when the keyboard closed.
  if (document.documentElement.clientWidth - visualViewport.width > 1) return;
  const { innerWidth: width, innerHeight: height } = window;
  if (!app || width !== full.width || height > full.height) full = { width, height };
  const covered = full.height - visualViewport.height > 100;
  document.body.classList.toggle("keyboard-open", covered);
  document.body.style.height = covered ? `${visualViewport.height}px` : "";
  window.scrollTo(0, 0); // iOS moves the page up to show the text field.
});

window.addEventListener("pagehide", () => cloudTab.suspend());
window.addEventListener("pageshow", (event) => {
  if (event.persisted) void cloudTab.connect();
});
renderLocale();
void cloudTab.connect();
