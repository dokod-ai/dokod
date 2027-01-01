import { randomUUID } from "node:crypto";
import { lstat, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

export async function privateDir(path: string): Promise<void> {
  const info = await lstat(path);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o777) !== 0o700)
    throw new Error(`Expected an owner-private directory (0700) at ${path}`);
}

export async function writePrivate(path: string, value: string | Buffer, mode = 0o600): Promise<void> {
  const temporary = join(dirname(path), `.write-${randomUUID()}`);
  try {
    await writeFile(temporary, value, { mode, flag: "wx" });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
