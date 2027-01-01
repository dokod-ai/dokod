/** Films the tabs of Agents. Each recording has a hidden window whose page encodes the MP4. */

import { BrowserWindow, type WebContents } from "electron";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { atomicWriteArtifact } from "../download/artifacts.ts";
import { recordingSize } from "../panel/layout.ts";
import { BrowserRpcError } from "../command/sock-rpc.ts";

const recorderPageUrl = new URL("./browser-recorder.html", import.meta.url);
const recorderPreloadUrl = new URL("./browser-recorder-preload.cjs", import.meta.url);

const MAX_ACTIVE_RECORDINGS = 2;
/** As in the cloud. Five minutes of ordinary pages take a few MB; only a page that changes everywhere all the time gets here. */
const MAX_BYTES = 20 * 1024 * 1024;
const BITS_PER_SECOND = 1_000_000;
const START_TIMEOUT_MS = 10_000;
const FINISH_TIMEOUT_MS = 10_000;

export interface RecorderInput {
  readonly sourceId: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly bitsPerSecond: number;
}

export interface RecordingOptions {
  /** The picture fits into this size and keeps the shape of the page. */
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly maxDurationSeconds: number;
  readonly filePath: string;
}

/** Why a recording ended before its Agent stopped it. */
export type RecordingCut = "time_limit" | "size_limit" | "user_control" | "released" | "tab_closed" | "page_crashed" | "recorder_failed";

export interface FinishedRecording {
  readonly filePath: string;
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
  readonly cut?: RecordingCut;
}

interface Recording {
  readonly tabId: string;
  readonly controllerId: string;
  readonly finished: Promise<FinishedRecording>;
  readonly end: (cut?: RecordingCut) => void;
  active: boolean;
}

export class TabRecordings {
  /** The last recording by each Agent of each tab, until the Agent has fetched it. */
  private readonly recordings = new Set<Recording>();

  /** Starts to film the page. `released` runs once the recording needs the page no more. */
  async start(
    tabId: string,
    controllerId: string,
    page: { readonly contents: WebContents; readonly width: number; readonly height: number; readonly deviceScale: number },
    options: RecordingOptions,
    released: () => void,
    signal: AbortSignal,
  ): Promise<{ readonly width: number; readonly height: number }> {
    const active = [...this.recordings].filter((recording) => recording.active);
    if (this.isActive(tabId) || active.length >= MAX_ACTIVE_RECORDINGS) {
      released();
      throw new BrowserRpcError("BROWSER_RECORDING_ALREADY_ACTIVE", this.isActive(tabId)
        ? "This tab is already being recorded. Stop that recording first."
        : `${MAX_ACTIVE_RECORDINGS} tabs are already being recorded. Stop one of those recordings first.`, { details: { tab_id: tabId } });
    }

    const picture = recordingSize(page, options, page.deviceScale);
    const window = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: fileURLToPath(recorderPreloadUrl),
        partition: "dokod-browser-recorder",
        backgroundThrottling: false,
      },
    });
    const { ipc } = window.webContents;
    const pieces: Uint8Array[] = [];
    let size = 0;
    let startedAt = 0;
    let endedAt = 0;
    let cut: RecordingCut | undefined;
    let failure: string | undefined;
    const started = Promise.withResolvers<void>();
    const ended = Promise.withResolvers<void>();
    let limit: NodeJS.Timeout | undefined;

    const end = (reason?: RecordingCut) => {
      if (endedAt) return;
      endedAt = Date.now();
      cut = reason;
      clearTimeout(limit);
      if (!window.isDestroyed()) window.webContents.send("browser-recorder:stop");
      setTimeout(ended.resolve, startedAt ? FINISH_TIMEOUT_MS : 0).unref();
    };
    ipc.on("browser-recorder:data", (_event, piece: Uint8Array) => {
      pieces.push(piece);
      size += piece.length;
      // The encoder still holds back a few seconds.
      if (size > MAX_BYTES * 0.9) end("size_limit");
    });
    ipc.once("browser-recorder:started", (_event, sinceFirstPicture: number) => {
      startedAt = Date.now() - sinceFirstPicture;
      limit = setTimeout(() => end("time_limit"), options.maxDurationSeconds * 1000);
      started.resolve();
    });
    ipc.once("browser-recorder:ended", (_event, error?: string) => {
      failure = error;
      // Without a reason from the host, the tab or its page is gone.
      end(error ? "recorder_failed" : "tab_closed");
      ended.resolve();
    });
    window.webContents.once("render-process-gone", () => {
      end("recorder_failed");
      ended.resolve();
    });

    const finish = async (): Promise<FinishedRecording> => {
      await ended.promise;
      recording.active = false;
      released();
      if (!window.isDestroyed()) window.destroy();
      if (!startedAt || pieces.length === 0) throw new BrowserRpcError("BROWSER_RECORDING_FAILED", `The recording has no picture${failure ? `: ${failure}` : "."}`);
      const filePath = await atomicWriteArtifact(options.filePath, Buffer.concat(pieces));
      pieces.length = 0;
      return { filePath, ...picture, durationMs: Math.round(endedAt - startedAt), ...(cut ? { cut } : {}) };
    };
    const recording: Recording = { tabId, controllerId, end, active: true, finished: Promise.resolve().then(finish) };
    recording.finished.catch(() => {});
    const previous = this.find(tabId, controllerId);
    if (previous) this.recordings.delete(previous);
    this.recordings.add(recording);

    try {
      await window.loadFile(fileURLToPath(recorderPageUrl));
      window.webContents.send("browser-recorder:start", {
        sourceId: page.contents.getMediaSourceId(window.webContents),
        ...picture,
        fps: options.fps,
        bitsPerSecond: BITS_PER_SECOND,
      } satisfies RecorderInput);
      await Promise.race([
        started.promise,
        recording.finished,
        delay(START_TIMEOUT_MS, undefined, { signal, ref: false }).then(() => { throw new Error("The recording did not start."); }),
      ]);
      return picture;
    } catch (error) {
      end();
      ended.resolve();
      this.recordings.delete(recording);
      throw error;
    }
  }

  isActive(tabId: string): boolean {
    return [...this.recordings].some((recording) => recording.tabId === tabId && recording.active);
  }

  private find(tabId: string, controllerId: string): Recording | undefined {
    return [...this.recordings].find((recording) => recording.tabId === tabId && recording.controllerId === controllerId);
  }

  /** Ends the recordings for which `reasonOf` gives a reason, and keeps what they have. */
  cut(reasonOf: (tabId: string, controllerId: string) => RecordingCut | null): void {
    for (const recording of this.recordings) {
      if (!recording.active) continue;
      const reason = reasonOf(recording.tabId, recording.controllerId);
      if (reason) recording.end(reason);
    }
  }

  /** Ends the recording of the tab, or gives the one that has already ended. Null when this Agent has none. */
  async stop(tabId: string, controllerId: string): Promise<FinishedRecording | null> {
    const recording = this.find(tabId, controllerId);
    if (!recording) return null;
    recording.end();
    try {
      return await recording.finished;
    } finally {
      this.recordings.delete(recording);
    }
  }

  async shutdown(): Promise<void> {
    this.cut(() => "released");
    await Promise.allSettled([...this.recordings].map((recording) => recording.finished));
  }
}
