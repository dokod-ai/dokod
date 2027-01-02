import { BrowserLiveConnection, BrowserViewError } from "@dokod/sdk/browser-live";
import {
  DokodServerError,
  type BrowserLiveView,
  type BrowserTab,
  type BrowserTabControl,
  type BrowserFrame,
  type BrowserHandbackOutcome,
  type BrowserViewCommand,
  type BrowserViewEvent,
  type BrowserViewState,
} from "@dokod/sdk";
import { AgentCursor, type AgentCursorBadge } from "./agent-cursor.ts";
import { ExactPicture } from "./exact-picture.ts";
import { giveFiles, TabDownloads, type RemoteTabDownload } from "./tab-files.ts";
import { TabInfo, type PictureInfo, type PictureMode, type TabInfoMessages, type VideoFailure } from "./tab-info.ts";
import { TabInput, textParts } from "./tab-input.ts";
import { describeFailure, sizeBucket, type ReportTabEvent } from "./tab-operation.ts";
import { TabReport, type OpenTrigger } from "./tab-report.ts";
import { receiveTabVideo, resolveFrameRatio } from "./tab-video.ts";

export type { AgentCursorBadge } from "./agent-cursor.ts";

// Credentials remain in memory. Reconnect sends no old input or navigation.
// Viewing and reconnecting never wake an environment; only an explicit resume can.
const maxReconnects = 5;
/** What lasted this long, a connection or a video, was not a failure to begin with. */
const stableAfterMs = 10_000;
const browserNotRunningClose = 4409;
const videoUnsupportedClose = 4426;
/** How long the video may take before images of the page fill in for it. */
const stillsAfterMs = 2_000;
/** How often a view looks at its network while a video plays. */
const networkSampleMs = 15_000;

export type { DownloadFailure, RemoteTabDownload } from "./tab-files.ts";
export type { TabInfoMessages } from "./tab-info.ts";
export type { ReportTabEvent } from "./tab-operation.ts";

export type ConnectionState =
  | "connecting"
  | "live"
  | "reconnecting"
  | "paused"
  | "unavailable"
  | "ended";

/** Why the connection is in its state, beyond what the state itself says. */
export type ConnectionReason =
  | { kind: "resuming" }
  | { kind: "grant-expired" }
  | { kind: "tab-closed" }
  | { kind: "error"; error: unknown };

export interface RemoteTabState {
  readonly connection: ConnectionState;
  readonly reason?: ConnectionReason;
  /** Who has the tab on screen. Unknown without a connection. */
  readonly control: BrowserTabControl | undefined;
  readonly canControl: boolean;
  /** Whether the sandbox allows switching to sibling tabs in the same Context over this connection. */
  readonly canSwitchTabs?: boolean;
  /** The user can work on the tab, because no Agent has it. */
  readonly usable: boolean;
  readonly taking: boolean;
  /** The tab of this view, followed by the popups that came from it. */
  readonly tabs: readonly BrowserTab[];
  readonly shown: string;
  readonly switching: boolean;
  readonly crashed: boolean;
  readonly playing: boolean;
  /** Whether a locally cached frozen frame is shown while connecting/reconnecting. */
  readonly hasPoster?: boolean;
  /** The picture comes as single images, because no video got through yet or the user chose so. */
  readonly stills: boolean;
  /** The mouse, text and keys reach the page. */
  readonly interactive: boolean;
  readonly width: number;
  readonly height: number;
}

export interface RemoteTabMessages {
  readonly screenAria: string;
  readonly videoAria: string;
  readonly keyboardAria: string;
  readonly emptyWaitingPage: string;
  readonly emptyConnectingVideo: string;
  readonly emptyInterrupted: string;
  readonly emptyVideoFailed: string;
  readonly emptyCrashed: string;
  readonly reload: string;
  readonly dialogAccept: string;
  readonly dialogCancel: string;
  readonly filesWanted: string;
  readonly filesChoose: string;
  readonly filesUploading: string;
  readonly info: TabInfoMessages;
}

export interface RemoteTabOptions {
  readonly messages: RemoteTabMessages;
  /** Gets access to the Browser. Only `resume` may wake it. */
  open(resume: boolean, signal: AbortSignal): Promise<BrowserLiveView>;
  onChange(state: RemoteTabState): void;
  /** The outcome of the last thing the user did, without an error when it worked. */
  onResult(error?: unknown): void;
  /** What became of the Agent after the user gave the tab back. */
  onHandedBack(outcome: BrowserHandbackOutcome): void;
  /** How something that the user downloads in the page goes. It ends up on their device. */
  onDownload(download: RemoteTabDownload): void;
  /** The place that shows this view cannot save files, so downloads wait for another one. */
  readonly keepsDownloads?: boolean;
  /** Takes how opening, watching and using the tab go. */
  readonly report?: ReportTabEvent;
  /** Loads ahead, for a user who may open the tab. Nothing is reported before `adopt`. */
  readonly preloading?: boolean;
}

type Placeholder =
  | "emptyWaitingPage"
  | "emptyConnectingVideo"
  | "emptyInterrupted"
  | "emptyVideoFailed"
  | "emptyCrashed";

/** dokod answered the grant request and the answer will not change by retrying. */
function refused(error: unknown): boolean {
  return error instanceof DokodServerError && !["UNAVAILABLE", "INTERNAL", "UNKNOWN"].includes(error.reason);
}

function expired(view: BrowserLiveView): boolean {
  const expiresAt = Date.parse(view.expiresAt);
  return !Number.isFinite(expiresAt) || expiresAt <= Date.now() + 30_000;
}

function create<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", ...children: Node[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.append(...children);
  return element;
}

/**
 * The picture of a tab in the cloud Browser: its video, or images where no video gets
 * through, mouse and keyboard, the dialogs of its page, what the user copies, uploads and
 * downloads, and the connection with its reconnects. What surrounds the picture, such as the
 * address bar and the takeover button, belongs to the place that shows it.
 */
export class RemoteTab {
  readonly #options: RemoteTabOptions;
  #messages: RemoteTabMessages;
  #state: RemoteTabState = {
    connection: "connecting",
    control: undefined,
    canControl: false,
    usable: false,
    taking: false,
    tabs: [],
    shown: "",
    switching: false,
    crashed: false,
    playing: false,
    stills: false,
    interactive: false,
    width: 0,
    height: 0,
  };

  readonly #video = create("video", "remote-tab-picture");
  readonly #image = create("img", "remote-tab-picture");
  readonly #exact = new ExactPicture(this.#video, (request) =>
    this.send({ type: "exact_picture", tab_id: this.#state.shown, ...request }),
  );
  readonly #placeholderText = create("p");
  readonly #reload = create("button", "primary");
  readonly #placeholder = create("div", "remote-tab-placeholder", this.#placeholderText, this.#reload);
  readonly #keyboard = create("textarea", "remote-tab-keyboard");
  readonly #cursor = new AgentCursor();
  readonly #screen = create("div", "remote-tab-screen", this.#video, this.#image, this.#exact.element, this.#cursor.element, this.#placeholder, this.#keyboard);
  readonly #dialogMessage = create("p");
  readonly #prompt = create("input");
  readonly #accept = create("button", "primary");
  readonly #dismiss = create("button");
  readonly #dialog = create(
    "dialog",
    "remote-tab-dialog",
    this.#dialogMessage,
    this.#prompt,
    create("div", "remote-tab-dialog-actions", this.#dismiss, this.#accept),
  );
  readonly #filesMessage = create("p");
  readonly #files = create("input");
  readonly #filesChoose = create("button", "primary");
  readonly #filesCancel = create("button");
  /** The page waits for files. A picker only opens by itself right after a click. */
  readonly #filesDialog = create(
    "dialog",
    "remote-tab-dialog",
    this.#filesMessage,
    this.#files,
    create("div", "remote-tab-dialog-actions", this.#filesCancel, this.#filesChoose),
  );
  readonly #frame = create("div", "remote-tab", this.#screen, this.#dialog, this.#filesDialog);
  readonly #input: TabInput;
  readonly #downloads: TabDownloads;
  readonly #info: TabInfo;
  readonly #report: TabReport;
  #chooser = "";
  /** Ends what this view listens to outside its own elements. */
  readonly #lifetime = new AbortController();

  #placeholderKind: Placeholder = "emptyWaitingPage";
  #receiver: ReturnType<typeof receiveTabVideo> | undefined;
  #playingSince = Number.POSITIVE_INFINITY;
  /** Another tab is on screen, and the Browser has not said yet whether the video goes on with it. */
  #videoMoving = false;
  /** The last image, which may arrive before the Browser reports that it shows this tab. */
  #still: BrowserFrame | undefined;
  /** Locally supplied frozen preview shown immediately while connecting/reconnecting. */
  #localPosterUrl: string | null = null;
  #showingLocalPoster = false;
  /** The images of this connection, for whoever looks into how the picture gets here. */
  #stillCount = { frames: 0, bytes: 0, lastAt: 0 };
  #pictureMode: PictureMode = "auto";
  #videoFailure: VideoFailure | undefined;
  #videoTrickle = false;
  #takesExactPicture = false;
  /** No video is tried, because it failed or the user chose so. */
  #imagesOnly = false;
  /** The Browser can send images beside a video. */
  #sendsStills = false;
  /** It was asked for them, until the video plays. */
  #wantsStills = false;
  #stillsTimer: ReturnType<typeof setTimeout> | undefined;
  #stunUrls: string[] = [];
  #view: BrowserLiveView | undefined;
  #socket: BrowserLiveConnection | undefined;
  #suspended = false;
  /** The next connection is one that the user opens, and not another attempt. */
  #fresh = true;
  #opening: AbortController | undefined;
  #retries = 0;
  #liveSince = Number.POSITIVE_INFINITY;
  #reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  #renewedView = false;
  /** The tab that the user asked for, until the Browser shows it. */
  #switchingTo: string | undefined;
  /** Dimensions received for `#switchingTo` if `video_size` arrived before `state`. */
  #pendingVideoSize: { tabId: string; width: number; height: number } | undefined;

  constructor(container: HTMLElement, options: RemoteTabOptions) {
    this.#options = options;
    this.#messages = options.messages;
    this.#report = new TabReport(options.report ?? (() => {}), options.preloading);
    this.#video.autoplay = this.#video.muted = this.#video.playsInline = true;
    this.#video.hidden = this.#image.hidden = true;
    this.#screen.tabIndex = 0;
    this.#reload.type = this.#accept.type = this.#dismiss.type = "button";
    this.#filesChoose.type = this.#filesCancel.type = "button";
    this.#files.type = "file";
    this.#files.hidden = true;
    this.#prompt.autocomplete = "off";
    this.#keyboard.disabled = true;
    this.#keyboard.autocomplete = "off";
    this.#keyboard.autocapitalize = "off";
    this.#keyboard.spellcheck = false;
    this.#keyboard.setAttribute("autocorrect", "off");
    container.append(this.#frame);
    // Beside the picture, so that it stays in reach while a notice covers that.
    this.#info = new TabInfo(container, options.messages.info, {
      read: () => this.#pictureInfo(),
      choose: (mode) => {
        this.#pictureMode = mode;
        void this.connect();
      },
    });

    this.#input = new TabInput(this.#screen, this.#keyboard, {
      ready: () => this.#state.interactive,
      watching: () => this.#showing,
      usable: () => this.#state.usable,
      size: () => this.#state,
      act: (command) => this.act(command),
      move: (command) => this.send(command),
    }, this.#lifetime.signal);
    this.#video.addEventListener("loadedmetadata", () => this.#fitFrame());
    this.#video.addEventListener("resize", () => this.#fitFrame());
    this.#image.addEventListener("load", () => {
      if (this.#showingLocalPoster) {
        this.#image.hidden = false;
        this.#placeholder.hidden = true;
        this.#fitFrame();
        return;
      }
      this.#onStillLoaded();
    });
    this.#image.addEventListener("error", () => this.#acknowledgeStill());
    this.#reload.onclick = () => this.act({ type: "reload" });
    this.#accept.onclick = () => this.#answerDialog(true);
    this.#dismiss.onclick = () => this.#answerDialog(false);
    this.#dialog.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Escape") this.#answerDialog(false);
      else if (event.key === "Enter" && event.target === this.#prompt) this.#answerDialog(true);
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    this.#downloads = new TabDownloads(
      (command) => this.send(command),
      (download) => options.onDownload(download),
      options.keepsDownloads ? undefined : (name, file) => this.#saveFile(name, file),
      (size) => this.#report.operation("user_download", { size_bucket: sizeBucket(size) }),
    );
    this.#filesChoose.onclick = () => this.#files.click();
    this.#filesCancel.onclick = () => this.#giveNoFiles();
    this.#files.oncancel = () => this.#giveNoFiles();
    this.#files.onchange = () => void this.#giveFiles();
    this.#filesDialog.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      this.#giveNoFiles();
    });
    const { signal } = this.#lifetime;
    document.addEventListener("visibilitychange", () => this.#recover(), { signal });
    window.addEventListener("online", () => {
      // The other network may let a video through.
      if (this.#imagesOnly && this.#state.connection === "live") void this.connect();
      else this.#recover();
    }, { signal });
    const resized = new ResizeObserver(() => this.#cursor.fit());
    resized.observe(this.#frame);
    // The frame of the Agent only breathes where somebody can see it.
    const seen = new IntersectionObserver((entries) => this.#frame.classList.toggle("on-screen", entries.at(-1)!.isIntersecting));
    seen.observe(this.#frame);
    const sampling = setInterval(() => {
      if (this.#report.watching && this.#state.playing && !this.#state.stills && document.visibilityState === "visible")
        void this.#receiver?.facts().then((facts) => this.#report.network(facts), () => {});
    }, networkSampleMs);
    signal.addEventListener("abort", () => {
      clearInterval(sampling);
      resized.disconnect();
      seen.disconnect();
    });
    this.setMessages(options.messages);
  }

  get state(): RemoteTabState {
    return this.#state;
  }

  setMessages(messages: RemoteTabMessages): void {
    this.#messages = messages;
    this.#screen.setAttribute("aria-label", messages.screenAria);
    this.#video.setAttribute("aria-label", messages.videoAria);
    this.#image.alt = messages.videoAria;
    this.#keyboard.setAttribute("aria-label", messages.keyboardAria);
    this.#accept.textContent = messages.dialogAccept;
    this.#dismiss.textContent = this.#filesCancel.textContent = messages.dialogCancel;
    this.#filesChoose.textContent = messages.filesChoose;
    this.#filesMessage.textContent = this.#filesChoose.hidden ? messages.filesUploading : messages.filesWanted;
    this.#info.setMessages(messages.info);
    this.#showPlaceholder(this.#placeholderKind);
  }

  focus(): void {
    this.#input.focus();
  }

  blur(): void {
    this.#input.blur();
  }

  /** Sets the operating Agent's provider icon beside the in-page cursor (or null to hide). */
  setAgentBadge(badge: AgentCursorBadge | null): void {
    this.#cursor.setBadge(badge);
  }

  /** Displays a locally cached frozen frame immediately until live media renders its first frame. */
  setPoster(dataUrl: string | null): void {
    this.#localPosterUrl = dataUrl;
    if (dataUrl && !this.#state.playing) {
      this.#showingLocalPoster = true;
      this.#image.src = dataUrl;
      this.#image.hidden = false;
      this.#placeholder.hidden = true;
      this.#fitFrame();
    } else if (!dataUrl) {
      this.#showingLocalPoster = false;
      if (!this.#state.stills && !this.#still) {
        this.#image.hidden = true;
      }
    }
    const nextHasPoster = Boolean(dataUrl) && !this.#state.playing;
    if (Boolean(this.#state.hasPoster) !== nextHasPoster) {
      this.#update({ hasPoster: nextHasPoster });
    }
  }

  /** Captures the currently displayed video or still frame as a compact JPEG data URL for instant revisit. */
  captureFrame(): string | null {
    try {
      const video = this.#video;
      if (!video.hidden && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        const scale = Math.min(1, 1280 / video.videoWidth);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/jpeg", 0.78);
      }
      if (!this.#image.hidden && this.#image.src.startsWith("data:image/")) {
        return this.#image.src;
      }
    } catch {
      // Ignore canvas/DOM errors in headless test environments.
    }
    return null;
  }

  /** Opens or closes the panel that tells how the picture gets here, and lets the user choose. */
  toggleInfo(): void {
    if (!this.#pictureless) this.#info.toggle();
  }

  /** The user opens the tab of a view that was made with `preloading`. */
  adopt(): void {
    this.#report.adopt();
  }

  /** Connects, or connects again. Only `resume`, which the user asked for, may wake the Browser. */
  connect(resume = false): Promise<void> {
    return this.#open(resume, resume ? "resume" : this.#fresh || this.#state.connection === "paused" ? "open" : "reconnect");
  }

  #open(resume: boolean, trigger: OpenTrigger): Promise<void> {
    this.#suspended = this.#fresh = false;
    if (this.#over) return Promise.resolve();
    this.#report.open(trigger, this.#pictureMode);
    clearTimeout(this.#reconnectTimer);
    this.#retries = 0;
    this.#videoFailure = undefined;
    this.#imagesOnly = this.#pictureMode === "stills";
    this.#update({
      connection: "connecting",
      reason: resume ? { kind: "resuming" } : undefined,
      stills: this.#imagesOnly,
    });
    return this.#connect(resume);
  }

  /** Lets go of the Browser while the page is out of use. `connect` returns to the tab. */
  suspend(): void {
    this.#suspended = this.#fresh = true;
    this.#report.left();
    this.#stop();
    const { connection } = this.#state;
    if (!this.#over && connection !== "paused" && connection !== "unavailable") {
      this.#update({ connection: "connecting", reason: undefined });
    }
  }

  /** Lets go of the Browser for good and takes the picture off the page. */
  dispose(): void {
    this.suspend();
    this.#lifetime.abort();
    this.#cursor.dispose();
    this.#info.dispose();
    this.#frame.remove();
  }

  send(command: BrowserViewCommand): Promise<void> {
    const answer = this.#send(command);
    this.#report.sent(command, answer);
    return answer;
  }

  async #send(command: BrowserViewCommand): Promise<void> {
    const connection = this.#socket;
    if (!connection) throw new BrowserViewError("disconnected");
    if (command.type !== "text") return connection.send(command);
    // All at once, so that nothing typed meanwhile ends up between them.
    await Promise.all(textParts(command.text).map((text) => connection.send({ type: "text", text })));
  }

  /** Sends a command and reports how it went. */
  act(command: BrowserViewCommand): void {
    if (command.type === "reset_input" || command.type === "handback" || command.type === "end") this.#input.dropMoves();
    this.send(command).then(
      () => this.#options.onResult(),
      (error: unknown) => this.#options.onResult(error),
    );
  }

  async takeOver(): Promise<void> {
    if (this.#state.taking) return;
    this.#update({ taking: true });
    try {
      await this.send({ type: "takeover" });
      // Until the Browser reports the new owner, the takeover is still under way.
      if (this.#state.control?.mode !== "agent") this.#update({ taking: false });
    } catch (error) {
      this.#update({ taking: false });
      throw error;
    }
  }

  /** Discards the cached view grant and opens a fresh Live View via `options.open`. */
  reopen(): Promise<void> {
    this.#input.dropMoves();
    this.#view = undefined;
    this.#update({ shown: "" });
    return this.#open(false, "switch");
  }

  /** Shows the tab of this view or one of its popups. Input waits for the new picture. */
  async show(id: string): Promise<void> {
    if (this.#state.switching || id === this.#state.shown) return;
    this.#report.open("switch", this.#pictureMode);
    this.#report.stage("connect");
    await this.#show(id);
  }

  async #show(id: string): Promise<void> {
    this.#input.dropMoves();
    this.#switchingTo = id;
    this.#update({ switching: true });
    try {
      await this.send({ type: "show", tab_id: id });
      this.#options.onResult();
    } catch (error) {
      this.#switchingTo = undefined;
      this.#update({ switching: false });
      this.#report.missed(describeFailure(error));
      this.#options.onResult(error);
    }
  }

  /** The user can look around in the picture, also while an Agent works on the tab. */
  get #showing(): boolean {
    const { connection, canControl, switching, playing, width } = this.#state;
    return connection === "live" && canControl && !switching && playing && width > 0;
  }

  /** Nothing brings this view back. */
  get #over(): boolean {
    return this.#state.connection === "ended";
  }

  /** No picture is on its way: the tab is closed, or its Browser is paused. */
  get #pictureless(): boolean {
    return this.#over || this.#state.connection === "paused";
  }

  #update(patch: Partial<RemoteTabState> = {}): void {
    const next = { ...this.#state, ...patch };
    const usable = next.canControl && next.control !== undefined && next.control.mode !== "agent";
    this.#state = { ...next, usable, interactive: false };
    const interactive = usable && this.#showing;
    this.#state = { ...this.#state, interactive };
    const { connection, control, taking, crashed, playing, shown, switching, stills, width } = this.#state;
    if (this.#takesExactPicture && playing && !switching && !stills) this.#exact.start();
    else this.#exact.stop();
    if (this.#pictureless) this.#info.close();
    if (!this.#showing) this.#input.dropMoves();
    if (!usable) {
      this.#input.clearText();
      if (this.#chooser) this.#endFiles();
    }
    // The access runs out every few minutes, also while the user types on a phone. New access leaves
    // the keyboard open, unless an Agent has the tab by then.
    const returns = (connection === "live" || connection === "reconnecting") && !switching && control?.mode !== "agent";
    this.#keyboard.disabled = !interactive && !(returns && this.#input.keyboardOpen);
    const hasVisiblePoster = !this.#image.hidden && !crashed;
    this.#placeholder.hidden = (playing || hasVisiblePoster) && !crashed;
    this.#reload.disabled = !this.#socket || !usable;
    this.#screen.classList.toggle("control", interactive);
    this.#frame.classList.toggle("agent", this.#showing && control?.mode === "agent" && !taking);
    this.#fitFrame();
    const agentWorks = connection === "live" && !switching && playing && width > 0 && control?.mode === "agent" && !taking;
    this.#cursor.show(agentWorks ? shown : undefined, width);
    this.#options.onChange(this.#state);
  }

  #showPlaceholder(kind: Placeholder): void {
    this.#placeholderKind = kind;
    this.#placeholderText.textContent = this.#messages[kind];
    this.#reload.textContent = this.#messages.reload;
    this.#reload.hidden = kind !== "emptyCrashed";
  }

  #fitFrame(): void {
    const { width, height, stills } = this.#state;
    const ratio = stills || (this.#video.hidden && !this.#image.hidden)
      ? resolveFrameRatio(this.#image.naturalWidth, this.#image.naturalHeight, !this.#image.hidden, width, height)
      : resolveFrameRatio(this.#video.videoWidth, this.#video.videoHeight, Boolean(this.#video.srcObject), width, height);
    if (ratio !== undefined) this.#frame.style.setProperty("--frame-ratio", String(ratio));
  }

  #answerDialog(accept: boolean): void {
    this.act({ type: "dialog", accept, text: accept ? this.#prompt.value : "" });
    this.#dialog.close();
  }

  #askForFiles({ chooser, multiple, accept }: Extract<BrowserViewEvent, { type: "file_chooser" }>): void {
    this.#chooser = chooser;
    this.#files.value = "";
    this.#files.multiple = multiple;
    this.#files.accept = accept;
    this.#showFilesDialog(false);
    // The click in the page counts as one here, unless it took long to get back.
    if (navigator.userActivation?.isActive) this.#files.click();
  }

  #showFilesDialog(uploading: boolean): void {
    this.#filesChoose.hidden = uploading;
    this.#filesMessage.textContent = uploading ? this.#messages.filesUploading : this.#messages.filesWanted;
    if (!this.#filesDialog.open) this.#filesDialog.show();
  }

  #endFiles(): void {
    this.#chooser = "";
    this.#filesDialog.close();
  }

  #giveNoFiles(): void {
    const chooser = this.#chooser;
    this.#endFiles();
    if (chooser) this.send({ type: "give_files", chooser, accept: false }).catch(() => {}); // The page went on already.
  }

  async #giveFiles(): Promise<void> {
    const chooser = this.#chooser, files = Array.from(this.#files.files ?? []);
    if (!chooser || !files.length) return;
    this.#showFilesDialog(true);
    const upload = this.#report.operation<"transfer" | "accept">("user_upload", {
      file_count: files.length,
      size_bucket: sizeBucket(files.reduce((bytes, file) => bytes + file.size, 0)),
    });
    upload.enter("transfer");
    let failure: unknown;
    try {
      await giveFiles(chooser, files, (command) => this.send(command), () => upload.enter("accept"));
      upload.succeed();
    } catch (error) {
      failure = error;
      const lost = error instanceof BrowserViewError && error.code === "disconnected" && !this.#suspended;
      if (this.#chooser === chooser || lost) upload.fail(describeFailure(error));
      else upload.cancel();
    }
    if (this.#chooser !== chooser) return; // The user stopped it.
    if (failure === undefined) this.#endFiles();
    else this.#giveNoFiles();
    this.#options.onResult(failure);
  }

  #saveFile(name: string, file: Blob): void {
    const link = create("a");
    link.href = URL.createObjectURL(file);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }

  // Closes the connection and everything that belongs to it.
  #disconnect(): void {
    this.#receiver?.close();
    this.#receiver = undefined;
    clearTimeout(this.#stillsTimer);
    this.#videoTrickle = this.#sendsStills = this.#wantsStills = false;
    this.#still = undefined;
    this.#stillCount = { frames: 0, bytes: 0, lastAt: 0 };
    if (this.#localPosterUrl) {
      this.#showingLocalPoster = true;
      if (this.#image.src !== this.#localPosterUrl) this.#image.src = this.#localPosterUrl;
      this.#image.hidden = false;
    } else {
      this.#showingLocalPoster = false;
      this.#image.hidden = true;
    }
    const connection = this.#socket;
    this.#socket = undefined;
    connection?.close();
    this.#switchingTo = undefined;
    this.#pendingVideoSize = undefined;
    this.#input.dropMoves(true);
    this.#dialog.close();
    this.#endFiles();
    this.#downloads.drop();
    this.#update({
      control: undefined,
      taking: false,
      switching: false,
      crashed: false,
      playing: false,
      stills: this.#imagesOnly,
      hasPoster: Boolean(this.#localPosterUrl),
    });
  }

  #stop(): void {
    clearTimeout(this.#reconnectTimer);
    this.#opening?.abort();
    this.#input.stop();
    this.#disconnect();
  }

  #recover(): void {
    const { connection } = this.#state;
    if (this.#over || this.#suspended || connection === "paused" || document.visibilityState !== "visible") return;
    if (this.#opening || (this.#socket && this.#socket.readyState <= WebSocket.OPEN)) return;
    clearTimeout(this.#reconnectTimer);
    this.#retries = 0;
    void this.#connect();
  }

  #reconnectLater(cause = "connection_lost"): void {
    this.#report.open("reconnect", this.#pictureMode, { reconnect_cause: cause });
    if (Date.now() - this.#liveSince >= stableAfterMs) this.#retries = 0;
    this.#liveSince = Number.POSITIVE_INFINITY;
    if (this.#retries >= maxReconnects) {
      this.#report.failed(describeFailure({ code: "CONNECTION_LOST" }));
      this.#update({ connection: "unavailable", reason: undefined });
      return;
    }
    const delay = Math.min(500 * 2 ** this.#retries++, 5000);
    this.#update({ connection: "reconnecting", reason: undefined });
    this.#reconnectTimer = setTimeout(() => {
      // Nobody looks at a hidden page. It connects once somebody does (see #recover).
      if (document.visibilityState === "visible") void this.#connect();
    }, delay);
  }

  async #connect(resume = false): Promise<void> {
    this.#opening?.abort();
    this.#disconnect();
    const opening = new AbortController();
    this.#opening = opening;
    try {
      if (resume || !this.#view || expired(this.#view)) {
        this.#report.stage("grant");
        const view = await this.#options.open(resume, opening.signal);
        if (opening.signal.aborted) return;
        this.#view = view;
      }
      this.#report.stage("connect");
      const connection: BrowserLiveConnection = new BrowserLiveConnection(
        this.#view,
        // Without this protocol the Browser sends images.
        (url) => (this.#imagesOnly ? new WebSocket(url) : new WebSocket(url, "dokod-browser-webrtc")),
        {
          event: (event) => {
            if (this.#socket === connection) this.#receive(event);
          },
          closed: (code) => {
            if (this.#socket === connection) this.#closed(code);
          },
        },
      );
      this.#socket = connection;
    } catch (error) {
      if (opening.signal.aborted) return;
      if (error instanceof DokodServerError && error.reason === "BROWSER_NOT_RUNNING") {
        this.#report.paused();
        this.#update({ connection: "paused", reason: undefined });
      } else if (error instanceof DokodServerError && error.reason === "NOT_FOUND") {
        this.#closedTab();
      } else if (refused(error)) {
        this.#report.failed(describeFailure(error));
        this.#update({ connection: "ended", reason: { kind: "error", error } });
      } else if (this.#view) this.#reconnectLater();
      else {
        this.#report.failed(describeFailure(error));
        this.#update({ connection: "unavailable", reason: { kind: "error", error } });
      }
    } finally {
      if (this.#opening === opening) this.#opening = undefined;
    }
  }

  #closed(code: number): void {
    this.#disconnect();
    if (code === browserNotRunningClose) {
      this.#report.paused();
      this.#update({ connection: "paused", reason: undefined });
    } else if (code === videoUnsupportedClose) this.#withoutVideo("refused");
    else if (code !== 1008) this.#reconnectLater();
    else if (this.#renewedView) {
      this.#report.failed({ code: "GRANT_EXPIRED", fault: "platform" });
      this.#update({ connection: "ended", reason: { kind: "grant-expired" } });
    } else {
      // The access may just have run out. New access that is refused as well ends the view.
      this.#renewedView = true;
      this.#view = undefined;
      this.#reconnectLater("access_expired");
    }
  }

  #closedTab(): void {
    this.#report.failed({ code: "tab_closed", fault: "state" }, "tab_closed");
    this.#stop();
    this.#update({ connection: "ended", reason: { kind: "tab-closed" } });
  }

  #receive(event: BrowserViewEvent): void {
    switch (event.type) {
      case "ready":
      case "state":
        this.#receiveState(event);
        break;
      case "video_answer":
        if (event.tab_id === this.#state.shown) this.#receiver?.answer(event.sdp);
        break;
      case "video_ice":
        if (event.tab_id === this.#state.shown) {
          this.#receiver?.addIceCandidate({
            candidate: event.candidate,
            ...(event.sdp_mid !== undefined ? { sdpMid: event.sdp_mid } : {}),
            ...(event.sdp_mline_index !== undefined ? { sdpMLineIndex: event.sdp_mline_index } : {}),
          });
        }
        break;
      case "video_switched":
        if (event.tab_id === this.#state.shown) {
          this.#videoMoving = false;
          this.#receiver?.setTab(event.tab_id);
          this.#fitFrame();
          if (this.#state.playing) void this.#report.shown("video", this.#receiver?.facts());
        }
        break;
      case "video_size":
        if (event.width > 0 && event.height > 0) {
          if (event.tab_id === this.#state.shown) {
            this.#pendingVideoSize = undefined;
            this.#update({ width: event.width, height: event.height });
          } else if (event.tab_id === this.#switchingTo) {
            this.#pendingVideoSize = { tabId: event.tab_id, width: event.width, height: event.height };
          }
        }
        break;
      case "exact_picture":
        this.#exact.part(event);
        break;
      case "video_stopped":
        if (event.tab_id !== this.#state.shown) break;
        // The video of a popup ends with it, and cannot go on with the page behind it.
        if (this.#videoMoving) this.#startPicture();
        else this.#receiver?.failed("stopped");
        break;
      case "frame":
        this.#still = event;
        this.#stillCount = {
          frames: this.#stillCount.frames + 1,
          bytes: this.#stillCount.bytes + Math.floor((event.data.length * 3) / 4),
          lastAt: performance.now(),
        };
        this.#drawStill();
        break;
      case "pointer":
        this.#cursor.step(event);
        break;
      case "editing":
        if (event.tab_id === this.#state.shown) this.#input.takesText(event.editing);
        break;
      case "dialog":
        this.#dialogMessage.textContent = event.message;
        this.#prompt.value = "";
        this.#prompt.hidden = event.kind !== "prompt";
        // Only this page waits for an answer, not what is around the tab.
        if (!this.#dialog.open) this.#dialog.show();
        break;
      case "dialog_closed":
        this.#dialog.close();
        break;
      case "copied":
        navigator.clipboard.writeText(event.text).catch(() => this.#options.onResult(new BrowserViewError("copy_failed")));
        break;
      case "file_chooser":
        this.#askForFiles(event);
        break;
      case "download":
        void this.#downloads.follow(event);
        break;
      case "file_part":
        this.#downloads.part(event);
        break;
      case "handed_back":
        this.#report.handedBack(event.outcome);
        this.#options.onHandedBack(event.outcome);
        break;
      case "closed":
        this.#closedTab();
        break;
      case "error":
        // The Browser has no picture to show. A new connection starts over.
        this.#socket?.close();
        this.#disconnect();
        this.#reconnectLater("tab_not_shown");
        break;
    }
  }

  #receiveState(event: BrowserViewState): void {
    const ready = event.type === "ready";
    if (ready) {
      this.#renewedView = false;
      this.#liveSince = Date.now();
      this.#videoTrickle = event.video_trickle === true;
      // On a phone the difference is too small to see for what it costs.
      this.#takesExactPicture = event.exact_picture === true && !matchMedia("(pointer: coarse)").matches;
      this.#sendsStills = event.stills === true;
      this.#stunUrls = event.video_stun_urls ?? [];
      if (event.can_control) this.send({ type: "use_device" }).catch(() => {}); // Without it the tab still works.
      this.send({ type: "follow_pointer" }).catch(() => {}); // Without it the picture still shows the page.
      if (event.can_control && matchMedia("(any-pointer: coarse)").matches)
        this.send({ type: "follow_editing" }).catch(() => {}); // Without it the user opens the keyboard by hand.
      this.#options.onResult();
    }
    if (event.control.mode === "human") this.#report.taken();
    const { shown, crashed, control } = this.#state;
    const shownChanged = event.shown_tab_id !== shown;
    if (shownChanged || event.shown_tab_id === this.#switchingTo) this.#switchingTo = undefined;
    if (shownChanged) this.#input.takesText(false);
    const sizePatch = shownChanged
      ? this.#pendingVideoSize?.tabId === event.shown_tab_id
        ? { width: this.#pendingVideoSize.width, height: this.#pendingVideoSize.height }
        : { width: 0, height: 0 }
      : {};
    if (shownChanged) this.#pendingVideoSize = undefined;
    this.#update({
      connection: "live",
      reason: undefined,
      control: event.control,
      canControl: event.can_control,
      ...(ready ? { canSwitchTabs: event.allow_switch_tabs === true } : {}),
      taking: this.#state.taking && event.control.mode === "agent",
      tabs: event.tabs,
      shown: event.shown_tab_id,
      switching: this.#switchingTo !== undefined,
      crashed: event.crashed,
      ...sizePatch,
    });
    if (ready && shownChanged && event.tabs.some((tab) => tab.id === shown)) {
      void this.#show(shown); // New access starts at the tab of the link, not at the popup on screen.
      return;
    }
    if (ready || shownChanged || crashed !== event.crashed) {
      const canReuseConnectedVideo =
        !ready &&
        shownChanged &&
        !event.crashed &&
        !this.#state.stills &&
        Boolean(this.#receiver?.isConnected());
      if (canReuseConnectedVideo) {
        this.#report.stage("video");
        this.#receiver?.setTab(event.shown_tab_id);
        this.#fitFrame();
      } else {
        this.#startPicture();
      }
      this.#videoMoving = !ready && shownChanged;
    }
    if (!ready && control?.mode !== "human" && event.control.mode === "human") this.#renewAccess();
  }

  #iceServers(): RTCIceServer[] {
    const servers = this.#view?.iceServers;
    if (servers?.length)
      return servers.map((server) => ({
        urls: server.urls,
        ...(server.username ? { username: server.username } : {}),
        ...(server.credential ? { credential: server.credential } : {}),
      }));
    return this.#stunUrls.length ? [{ urls: this.#stunUrls }] : [];
  }

  /**
   * A Browser keeps running for a user who got access while they had the tab. This view got
   * its access before that, and would only ask again when it ends.
   */
  #renewAccess(): void {
    const connection = this.#socket;
    this.#options.open(false, new AbortController().signal).then(
      (view) => {
        if (this.#socket === connection) this.#view = view;
      },
      () => {}, // The access of this view still holds, and it asks again when that ends.
    );
  }

  #startPicture(): void {
    this.#receiver?.close();
    this.#receiver = undefined;
    clearTimeout(this.#stillsTimer);
    this.#videoMoving = false;
    if (!this.#localPosterUrl) this.#image.hidden = true;
    const connection = this.#socket;
    const { shown, crashed, stills } = this.#state;
    if (stills) this.#update({ playing: false });
    if (crashed) {
      this.#localPosterUrl = null;
      this.#image.hidden = true;
      this.#showPlaceholder("emptyCrashed");
      this.#report.missed({ code: "PAGE_CRASHED", fault: "state" });
      return;
    }
    if (!connection || !shown) {
      this.#showPlaceholder("emptyWaitingPage");
      return;
    }
    this.#showPlaceholder("emptyConnectingVideo");
    this.#report.stage("video");
    if (this.#imagesOnly) {
      this.#drawStill();
      return;
    }
    if (this.#videoTrickle && !this.#localPosterUrl && !this.#wantsStills) {
      // Request a single fast JPEG poster in parallel with WebRTC setup on cold tabs.
      void connection.send({ type: "poster", tab_id: shown }).catch(() => {});
    }
    this.#playingSince = Number.POSITIVE_INFINITY;
    try {
      const receiver = receiveTabVideo(
        this.#video,
        connection,
        shown,
        this.#iceServers(),
        (state, failure) => {
          // Only the end of an earlier video still matters, because it leaves the picture empty.
          if (this.#receiver !== receiver && state !== "closed") return;
          this.#video.hidden = state === "closed" || state === "failed" || (state === "interrupted" && this.#state.stills);
          if (state === "interrupted") this.#showPlaceholder("emptyInterrupted");
          if ((state === "interrupted" || state === "failed") && !this.#state.stills) this.#report.interrupted();
          if (state === "playing") {
            if (!this.#state.playing || this.#state.stills) void this.#report.shown("video", receiver.facts());
            this.#playingSince = Math.min(this.#playingSince, Date.now());
            this.#videoFailure = undefined;
            this.#localPosterUrl = null;
            this.#showingLocalPoster = false;
            this.#image.hidden = true;
            this.#stopStills();
          }
          const stills = this.#state.stills && state !== "playing";
          this.#update({ playing: stills || state === "playing", stills, hasPoster: Boolean(this.#localPosterUrl) && state !== "playing" });
          if (state !== "failed") return;
          this.#receiver = undefined;
          // A video that worked is worth another try.
          if (Date.now() - this.#playingSince >= stableAfterMs) this.#startPicture();
          else this.#withoutVideo(failure ?? "failed");
        },
        { trickle: this.#videoTrickle },
      );
      this.#receiver = receiver;
      if (this.#sendsStills && this.#pictureMode === "auto") this.#stillsTimer = setTimeout(() => this.#startStills(), stillsAfterMs);
    } catch {
      this.#withoutVideo("unsupported");
    }
  }

  /** Has images fill in for a video that is late or fails. The user can work in them. */
  #startStills(): void {
    clearTimeout(this.#stillsTimer);
    if (this.#wantsStills) return;
    this.#wantsStills = true;
    this.send({ type: "stills_start" }).catch(() => {}); // The video may still come.
  }

  #stopStills(): void {
    clearTimeout(this.#stillsTimer);
    if (!this.#wantsStills) return;
    this.#wantsStills = false;
    this.send({ type: "stills_stop" }).catch(() => {});
  }

  /**
   * Goes on without a video, until the user connects anew or the network changes. A user who chose
   * the video gets to see that it fails instead.
   */
  #withoutVideo(failure: VideoFailure): void {
    this.#videoFailure = failure;
    this.#report.videoFailed(failure);
    if (this.#pictureMode !== "video") {
      this.#imagesOnly = true;
      // A Browser that cannot handle the video any more recovers with a new connection.
      if (this.#sendsStills && failure !== "failed") {
        if (this.#state.stills) void this.#report.shown("stills");
        else this.#showPlaceholder("emptyConnectingVideo");
        this.#startStills();
        return;
      }
      this.#update({ connection: "connecting", reason: undefined, stills: true });
      void this.#connect();
      return;
    }
    this.#report.missed({ code: `video_${failure}`, fault: "platform" });
    if (!this.#socket) {
      this.#update({ connection: "unavailable", reason: undefined });
      return;
    }
    this.#localPosterUrl = null;
    this.#image.hidden = true; // Behind a poster nobody would see that the video failed.
    this.#showPlaceholder("emptyVideoFailed");
    this.#update({ hasPoster: false });
  }

  async #pictureInfo(): Promise<PictureInfo> {
    const video = await this.#receiver?.facts().catch(() => undefined);
    const { playing, stills } = this.#state;
    const { frames, bytes, lastAt } = this.#stillCount;
    const picture = { mode: this.#pictureMode, failure: this.#videoFailure };
    if (!playing) return { ...picture, source: undefined, width: 0, height: 0, count: undefined };
    if (stills)
      return {
        ...picture,
        source: "stills",
        width: this.#image.naturalWidth,
        height: this.#image.naturalHeight,
        count: { at: performance.now(), frames, bytes },
        lastImageAt: lastAt,
      };
    const { videoWidth: width, videoHeight: height } = this.#video;
    return { ...picture, source: "video", width, height, count: video?.count, video };
  }

  #drawStill(): void {
    const { shown, crashed } = this.#state;
    if (this.#still?.tab_id === shown && !crashed) {
      const nextSrc = "data:image/jpeg;base64," + this.#still.data;
      const sameSrc = this.#image.src === nextSrc && this.#image.complete && this.#image.naturalWidth > 0;
      this.#showingLocalPoster = false;
      if (sameSrc) this.#onStillLoaded();
      else this.#image.src = nextSrc;
    } else this.#acknowledgeStill();
  }

  #onStillLoaded(): void {
    this.#acknowledgeStill();
    const still = this.#still;
    if (still?.tab_id !== this.#state.shown) return;
    const fills = this.#imagesOnly || this.#wantsStills;
    // A poster is of use only until the video plays, or fails.
    if (!fills && (!this.#receiver || (this.#state.playing && !this.#video.hidden))) return;
    this.#image.hidden = false;
    this.#placeholder.hidden = true;
    const { playing, width, height, stills, hasPoster } = this.#state;
    if (!fills) {
      // Poster frame in native-video mode: display immediately while WebRTC connects underneath.
      this.#report.poster();
      if (still.width > 0 && still.height > 0 && (width !== still.width || height !== still.height)) {
        this.#update({ width: still.width, height: still.height });
      } else {
        this.#fitFrame();
      }
      return;
    }
    this.#localPosterUrl = null;
    if (playing && stills && !hasPoster && still.width === width && still.height === height) {
      // Only the picture is new, so whoever shows this view has nothing to draw again.
      this.#fitFrame();
      this.#cursor.fit();
      return;
    }
    // Images that fill in for a video are not yet the picture that stays.
    if (this.#imagesOnly) void this.#report.shown("stills");
    else this.#report.filledIn();
    this.#update({ width: still.width, height: still.height, playing: true, stills: true, hasPoster: false });
  }

  /** Asks for the next image. A Browser that does not number them does not wait to be asked. */
  #acknowledgeStill(): void {
    if (this.#still?.seq !== undefined) this.#socket?.acknowledge(this.#still.seq);
  }
}
