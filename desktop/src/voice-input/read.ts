import { open, type FileHandle } from "node:fs/promises";

import type { VoiceInputInstaller } from "./install.ts";

/**
 * The most one read returns. Chromium refuses an IPC message over 128 MiB and
 * one model file is larger than that, so the page reads each file in slices.
 */
export const voiceInputReadChunkBytes = 8 * 1024 * 1024;

export type VoiceInputReadReply =
  | { readonly code: "OK"; readonly data: { readonly size: number; readonly bytes: Uint8Array } }
  | { readonly code: "INVALID_ARGUMENT" | "FAILED_PRECONDITION" | "UNAVAILABLE"; readonly errmsg: string };

const invalid: VoiceInputReadReply = { code: "INVALID_ARGUMENT", errmsg: "Invalid voice input read" };
const unavailable: VoiceInputReadReply = { code: "UNAVAILABLE", errmsg: "Cannot read the voice input file" };

/**
 * One slice of an installed runtime or package file, starting at `offset`,
 * with the file's whole size so the page knows when it has all of it. `path`
 * names the file the way the release lays it out (`runtime/<name>` or
 * `packages/<id>/<name>`); anything the release does not list, or that is not
 * fully on disk, is refused. Replies never carry a filesystem path.
 */
export async function readVoiceInputFile(
  installer: Pick<VoiceInputInstaller, "file">,
  path: unknown,
  offset: unknown,
  chunkBytes = voiceInputReadChunkBytes,
): Promise<VoiceInputReadReply> {
  if (typeof path !== "string" || typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) {
    return invalid;
  }
  const file = installer.file(path);
  if (!file) return { code: "FAILED_PRECONDITION", errmsg: "The voice input file is not installed" };
  let handle: FileHandle | undefined;
  try {
    handle = await open(file, "r");
    const { size } = await handle.stat();
    if (offset > size) return invalid;
    const bytes = new Uint8Array(Math.min(chunkBytes, size - offset));
    let filled = 0;
    while (filled < bytes.byteLength) {
      const { bytesRead } = await handle.read(bytes, filled, bytes.byteLength - filled, offset + filled);
      // The file shrank under the read; the page starts over rather than load a torn model.
      if (bytesRead === 0) return unavailable;
      filled += bytesRead;
    }
    return { code: "OK", data: { size, bytes } };
  } catch {
    return unavailable;
  } finally {
    await handle?.close().catch(() => {});
  }
}
