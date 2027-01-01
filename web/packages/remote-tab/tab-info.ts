import { attachTooltip, type RemoteTabTooltipHandle } from "./tooltip.ts";

/** How the picture gets here: a video while one gets through, or always the one that the user chose. */
export type PictureMode = "auto" | "video" | "stills";
const modes = ["auto", "video", "stills"] as const satisfies readonly PictureMode[];

/** Why there is no video. */
export type VideoFailure =
  /** This browser has no WebRTC. */
  | "unsupported"
  /** The cloud Browser did not agree to send a video. */
  | "refused"
  | "timeout"
  | "network"
  /** The cloud Browser ended the video. */
  | "stopped"
  | "failed";

export interface TabInfoMessages {
  readonly title: string;
  readonly close: string;
  readonly auto: string;
  readonly picture: string;
  readonly waiting: string;
  readonly reason: string;
  readonly size: string;
  readonly frameRate: string;
  readonly bitrate: string;
  readonly route: string;
  readonly direct: string;
  readonly relayed: string;
  readonly codec: string;
  readonly latency: string;
  readonly loss: string;
  readonly lastImage: string;
  readonly failures: Readonly<Record<VideoFailure, string>>;
}

/** What has arrived so far. Two of these make a rate. */
export interface PictureCount {
  /** In milliseconds. */
  readonly at: number;
  readonly frames: number;
  readonly bytes: number;
}

export interface VideoFacts {
  readonly count: PictureCount;
  readonly codec?: string;
  readonly relayed?: boolean;
  readonly protocol?: string;
  /** In milliseconds, there and back. */
  readonly latency?: number;
  /** The share of packets that got lost, from 0 to 1. */
  readonly loss?: number;
}

export interface PictureInfo {
  readonly mode: PictureMode;
  /** What is on screen, if anything is. */
  readonly source: "video" | "stills" | undefined;
  readonly failure: VideoFailure | undefined;
  readonly width: number;
  readonly height: number;
  readonly count: PictureCount | undefined;
  readonly video?: VideoFacts;
  /** When the last image arrived, on the clock of `count`. */
  readonly lastImageAt?: number;
}

/** The parts of the statistics of WebRTC that matter here. The types of the DOM leave most of them out. */
interface Statistic {
  readonly id: string;
  readonly type: string;
  readonly timestamp: number;
  readonly kind?: string;
  readonly framesDecoded?: number;
  readonly bytesReceived?: number;
  readonly packetsReceived?: number;
  readonly packetsLost?: number;
  readonly codecId?: string;
  readonly mimeType?: string;
  readonly selectedCandidatePairId?: string;
  readonly nominated?: boolean;
  readonly state?: string;
  readonly currentRoundTripTime?: number;
  readonly localCandidateId?: string;
  readonly remoteCandidateId?: string;
  readonly candidateType?: string;
  readonly protocol?: string;
  readonly relayProtocol?: string;
}

export function videoFacts(report: Iterable<Statistic>): VideoFacts | undefined {
  const all = new Map(Array.from(report, (entry) => [entry.id, entry]));
  const entries = [...all.values()];
  const inbound = entries.find(({ type, kind }) => type === "inbound-rtp" && kind === "video");
  if (!inbound) return undefined;
  const selected = entries.find(({ type }) => type === "transport")?.selectedCandidatePairId;
  const pair = selected
    ? all.get(selected)
    : entries.find(({ type, nominated, state }) => type === "candidate-pair" && nominated && state === "succeeded");
  const local = all.get(pair?.localCandidateId ?? ""), remote = all.get(pair?.remoteCandidateId ?? "");
  const lost = Math.max(0, inbound.packetsLost ?? 0), packets = lost + (inbound.packetsReceived ?? 0);
  return {
    count: { at: inbound.timestamp, frames: inbound.framesDecoded ?? 0, bytes: inbound.bytesReceived ?? 0 },
    codec: all.get(inbound.codecId ?? "")?.mimeType?.replace(/^video\//i, ""),
    relayed: local && remote && (local.candidateType === "relay" || remote.candidateType === "relay"),
    // To a relay the way may differ from the one that the relay takes from there.
    protocol: (local?.relayProtocol ?? local?.protocol)?.toUpperCase(),
    latency: pair?.currentRoundTripTime === undefined ? undefined : pair.currentRoundTripTime * 1000,
    loss: packets ? lost / packets : undefined,
  };
}

/** Frames and bits per second between two counts, unless a new connection began in between. */
export function pictureRate(now: PictureCount, before: PictureCount | undefined) {
  if (!before || now.at <= before.at || now.frames < before.frames || now.bytes < before.bytes) return undefined;
  const seconds = (now.at - before.at) / 1000;
  return { frames: (now.frames - before.frames) / seconds, bits: ((now.bytes - before.bytes) * 8) / seconds };
}

export function formatBitrate(bits: number): string {
  return bits < 1_000_000 ? `${Math.round(bits / 1000)} kbps` : `${(bits / 1_000_000).toFixed(1)} Mbps`;
}

type Row = "picture" | "reason" | "size" | "frameRate" | "bitrate" | "route" | "codec" | "latency" | "loss" | "lastImage";

/** The rows to show, in order. What is unknown or does not apply is left out. */
export function describePicture(
  info: PictureInfo,
  before: PictureCount | undefined,
  messages: TabInfoMessages,
): readonly (readonly [Row, string])[] {
  const { source, failure, video, count, lastImageAt } = info;
  const rows: [Row, string | undefined][] = [
    ["picture", source === "video" ? "WebRTC" : source === "stills" ? "JPEG" : messages.waiting],
    ["reason", failure && messages.failures[failure]],
  ];
  if (source) {
    const rate = count && pictureRate(count, before);
    rows.push(
      ["size", info.width > 0 ? `${info.width} × ${info.height}` : undefined],
      ["frameRate", rate && `${Math.round(rate.frames)} fps`],
      ["bitrate", rate && formatBitrate(rate.bits)],
    );
    if (video) {
      const way = video.relayed === undefined ? undefined : video.relayed ? messages.relayed : messages.direct;
      rows.push(
        ["route", way && [way, video.protocol].filter(Boolean).join(" ")],
        ["codec", video.codec],
        ["latency", video.latency === undefined ? undefined : `${Math.round(video.latency)} ms`],
        ["loss", video.loss === undefined ? undefined : `${(video.loss * 100).toFixed(1)}%`],
      );
    }
    if (count && lastImageAt !== undefined)
      rows.push(["lastImage", `${Math.max(0, (count.at - lastImageAt) / 1000).toFixed(1)} s`]);
  }
  return rows.filter((row): row is [Row, string] => Boolean(row[1]));
}

export interface TabInfoActions {
  read(): Promise<PictureInfo>;
  choose(mode: PictureMode): void;
}

function button(press: () => void): HTMLButtonElement {
  const created = document.createElement("button");
  created.type = "button";
  created.onclick = press;
  return created;
}

/**
 * How the picture gets here and how well, for whoever looks into a slow or blurred one. It lies
 * over a corner of the picture and lets the mouse through, except on its buttons.
 */
export class TabInfo {
  readonly #actions: TabInfoActions;
  #messages: TabInfoMessages;
  readonly #title = document.createElement("strong");
  readonly #close = button(() => this.close());
  readonly #closeTip: RemoteTabTooltipHandle;
  readonly #rows = document.createElement("dl");
  readonly #choices: ReadonlyMap<PictureMode, HTMLButtonElement>;
  readonly #element = document.createElement("section");
  #timer: ReturnType<typeof setInterval> | undefined;
  #before: PictureCount | undefined;

  constructor(container: HTMLElement, messages: TabInfoMessages, actions: TabInfoActions) {
    this.#actions = actions;
    this.#messages = messages;
    this.#choices = new Map(modes.map((mode) => [mode, button(() => this.#choose(mode))]));
    const header = document.createElement("header"), choices = document.createElement("div");
    this.#close.className = "tab-info-close";
    this.#close.textContent = "×";
    this.#closeTip = attachTooltip(this.#close);
    header.append(this.#title, this.#close);
    choices.className = "tab-info-modes";
    choices.append(...this.#choices.values());
    this.#element.className = "tab-info";
    this.#element.hidden = true;
    this.#element.append(header, this.#rows, choices);
    container.append(this.#element);
    this.setMessages(messages);
  }

  setMessages(messages: TabInfoMessages): void {
    this.#messages = messages;
    this.#element.setAttribute("aria-label", messages.title);
    this.#title.textContent = messages.title;
    this.#closeTip.set(messages.close);
    this.#close.setAttribute("aria-label", messages.close);
    for (const [mode, choice] of this.#choices)
      choice.textContent = { auto: messages.auto, video: "WebRTC", stills: "JPEG" }[mode];
    if (this.#timer !== undefined) void this.#refresh();
  }

  toggle(): void {
    if (this.#timer !== undefined) return this.close();
    this.#element.hidden = false;
    this.#timer = setInterval(() => {
      if (document.visibilityState === "visible") void this.#refresh();
      // The picture may come over a new connection by then, which counts from zero.
      else this.#before = undefined;
    }, 1_000);
    void this.#refresh();
  }

  close(): void {
    this.#closeTip.hide();
    this.#element.hidden = true;
    clearInterval(this.#timer);
    this.#timer = this.#before = undefined;
  }

  dispose(): void {
    this.#closeTip.dispose();
    this.close();
    this.#element.remove();
  }

  #choose(mode: PictureMode): void {
    this.#actions.choose(mode);
    void this.#refresh();
  }

  async #refresh(): Promise<void> {
    const info = await this.#actions.read();
    if (this.#timer === undefined) return;
    for (const [mode, choice] of this.#choices) choice.setAttribute("aria-pressed", String(mode === info.mode));
    this.#rows.replaceChildren(
      ...describePicture(info, this.#before, this.#messages).flatMap(([row, value]) => {
        const name = document.createElement("dt"), text = document.createElement("dd");
        name.textContent = this.#messages[row];
        text.textContent = value;
        text.dataset.row = row;
        return [name, text];
      }),
    );
    this.#before = info.count;
  }
}
