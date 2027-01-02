import type { BrowserViewCommand, BrowserViewEvent } from "@dokod/sdk";
import { BrowserViewError } from "@dokod/sdk/browser-live";
import { describeFailure, type TabOperation } from "./tab-operation.ts";

/** The most of a file in one message. */
const partBytes = 128 << 10;
/** Messages on their way at once, so that the distance to the Browser does not slow a file down. */
const partsUnderWay = 4;
/** The largest file that the Browser takes. */
const maxFileBytes = 50 << 20;

type Send = (command: BrowserViewCommand) => Promise<void>;
type Download = Extract<BrowserViewEvent, { type: "download" }>;
type FilePart = Extract<BrowserViewEvent, { type: "file_part" }>;

/**
 * Why a download failed. `stopped`: the Browser gave it up without a reason, which may be its
 * size, the user or the connection. `unfinished`: it did not arrive whole or was not saved.
 */
export type DownloadFailure = "too_large" | "stopped" | "unfinished";

/** How a download of the user goes. */
export interface RemoteTabDownload {
  readonly completed?: { readonly key: string; readonly blob: Blob };
  readonly name: string;
  /** `elsewhere`: another window of the user saves it, or can. */
  readonly state: "saving" | "saved" | "failed" | "elsewhere";
  /** Only with `failed`. */
  readonly failure?: DownloadFailure;
}

/** Sends commands in order, without waiting for each answer before the next one. */
async function sendAll(commands: AsyncIterable<BrowserViewCommand>, send: Send): Promise<void> {
  const underWay: Promise<void>[] = [];
  for await (const command of commands) {
    const sent = send(command);
    sent.catch(() => {}); // An earlier one may already have failed.
    underWay.push(sent);
    if (underWay.length >= partsUnderWay) await underWay.shift();
  }
  await Promise.all(underWay);
}

function encode(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

/** Gives the files that the user chose to the page that asked for them. `sent` tells that they have all arrived. */
export async function giveFiles(chooser: string, files: readonly File[], send: Send, sent?: () => void): Promise<void> {
  if (files.some((file) => file.size > maxFileBytes)) throw new BrowserViewError("file_too_large");
  async function* parts(): AsyncGenerator<BrowserViewCommand> {
    for (const [index, file] of files.entries()) {
      for (let offset = 0; offset === 0 || offset < file.size; offset += partBytes) {
        const data = encode(new Uint8Array(await file.slice(offset, offset + partBytes).arrayBuffer()));
        yield { type: "put_file_part", chooser, index, name: file.name, offset, data };
      }
    }
  }
  await sendAll(parts(), send);
  sent?.();
  await send({ type: "give_files", chooser, accept: true });
}

/** Saves what the user downloads in the cloud on their own device. */
export class TabDownloads {
  readonly #send: Send;
  readonly #report: (download: RemoteTabDownload) => void;
  readonly #save: ((name: string, file: Blob) => void) | undefined;
  readonly #measure: ((size: number) => TabOperation<"transfer" | "save">) | undefined;
  readonly #parts = new Map<string, Uint8Array<ArrayBuffer>[]>();

  /** Without `save` the downloads stay in the Browser. */
  constructor(
    send: Send,
    report: (download: RemoteTabDownload) => void,
    save: ((name: string, file: Blob) => void) | undefined,
    measure?: (size: number) => TabOperation<"transfer" | "save">,
  ) {
    this.#send = send;
    this.#report = report;
    this.#save = save;
    this.#measure = measure;
  }

  /** Parts of an earlier connection do not go on in a new one. */
  drop(): void {
    this.#parts.clear();
  }

  part({ file, offset, data }: FilePart): void {
    const parts = this.#parts.get(file);
    if (parts) parts[offset / partBytes] = Uint8Array.from(atob(data), (byte) => byte.charCodeAt(0));
  }

  async follow({ file, name, size, state }: Download): Promise<void> {
    if (state === "canceled")
      return this.#report({ name, state: "failed", failure: size > maxFileBytes ? "too_large" : "stopped" });
    this.#report({ name, state: "saving" });
    if (state !== "completed") return;
    if (!this.#save) return this.#report({ name, state: "elsewhere" });
    const parts: Uint8Array<ArrayBuffer>[] = [];
    this.#parts.set(file, parts);
    const operation = this.#measure?.(size);
    operation?.enter("transfer");
    async function* wanted(): AsyncGenerator<BrowserViewCommand> {
      for (let offset = 0; offset < size; offset += partBytes) yield { type: "get_file_part", file, offset };
    }
    try {
      await sendAll(wanted(), this.#send);
      const whole = new Blob(parts);
      if (whole.size !== size) throw new BrowserViewError("operation_failed");
      operation?.enter("save");
      this.#save(name, whole);
      operation?.succeed();
      this.#report({ name, state: "saved", completed: { key: crypto.randomUUID(), blob: whole } });
      await this.#send({ type: "forget_file", file });
    } catch (error) {
      const code = error instanceof BrowserViewError ? error.code : "";
      if (code === "disconnected" || code === "denied") operation?.cancel();
      else operation?.fail(describeFailure(error));
      // The next connection starts it again.
      if (code === "denied") this.#report({ name, state: "elsewhere" });
      else if (code !== "disconnected") this.#report({ name, state: "failed", failure: "unfinished" });
    } finally {
      if (this.#parts.get(file) === parts) this.#parts.delete(file);
    }
  }
}
