import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Electron's patched rm sees app.asar as a directory and can leave it behind.
const remove: typeof rm = process.versions.electron
  ? createRequire(import.meta.url)("original-fs").promises.rm
  : rm;

export async function withUpdateStaging<T>(work: (directory: string) => Promise<T>) {
  const staging = await mkdtemp(join(tmpdir(), "dokod-update-"));
  try {
    return await work(staging);
  } finally {
    await remove(staging, { recursive: true, force: true });
  }
}
