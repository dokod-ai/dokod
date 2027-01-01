import { randomBytes } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export const SPACE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/u;
export const ARTIFACT_TTL_MS = 24 * 60 * 60 * 1000;
export const ARTIFACT_MAX_BYTES = 512 * 1024 * 1024;
export const ARTIFACT_RECENT_GRACE_MS = 5 * 60 * 1000;

export function ownerHomeDir(): string {
  try {
    const info = userInfo();
    if (info.homedir) return info.homedir;
  } catch {
    // Fall back to os.homedir() if passwd lookup is unavailable.
  }
  return homedir();
}

export function validateSpaceId(spaceId: string): boolean {
  return SPACE_ID_PATTERN.test(spaceId);
}

export function defaultArtifactDir(homeDir: string, spaceId: string): string {
  if (!validateSpaceId(spaceId)) {
    throw new Error(`Invalid space_id: ${spaceId}`);
  }
  return join(homeDir, "Library", "Caches", "ai.dokod.mac", "browser-artifacts", spaceId);
}

export function sanitizeArtifactName(name: string): string {
  const base = basename(name || "file");
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/gu, "_").replace(/^\.+/u, "_");
  return cleaned || "file";
}

export function formatArtifactFilename(
  kind: "shot" | "recording" | "download" | "output",
  extOrName: string,
  nowMs = Date.now(),
  randHex = randomBytes(4).toString("hex"),
): string {
  if (kind === "download" || kind === "output") {
    return `${kind}-${nowMs}-${randHex}-${sanitizeArtifactName(extOrName)}`;
  }
  const ext = extOrName.replace(/^\.+/u, "") || (kind === "shot" ? "png" : "mp4");
  return `${kind}-${nowMs}-${randHex}.${ext}`;
}

/**
 * Resolves symlinks for the deepest existing ancestor (including dangling
 * symlinks up to 40 hops) and re-attaches non-existent trailing segments.
 */
export async function evalSymlinksPrefix(targetPath: string): Promise<string> {
  const maxHops = 40;
  let cur = resolve(targetPath);
  const tail: string[] = [];
  let hops = 0;

  while (true) {
    try {
      const resolved = await realpath(cur);
      return tail.length ? join(resolved, ...tail.reverse()) : resolved;
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code !== "ENOENT") throw error;
      try {
        const info = await lstat(cur);
        if (info.isSymbolicLink()) {
          hops += 1;
          if (hops > maxHops) throw new Error(`Too many symbolic links at ${cur}`);
          const linkTarget = await readlink(cur);
          cur = isAbsolute(linkTarget) ? resolve(linkTarget) : resolve(dirname(cur), linkTarget);
          continue;
        }
      } catch (lerr) {
        if ((lerr as NodeJS.ErrnoException).code !== "ENOENT") throw lerr;
      }
      const parent = dirname(cur);
      if (parent === cur) return resolve(targetPath);
      tail.push(basename(cur));
      cur = parent;
    }
  }
}

/**
 * Canonicalizes a user-home file path (used for custom `output_path` and `upload`)
 * and enforces that it resides strictly inside `homeDir`, does not target any
 * top-level hidden directory (`$HOME/.*`), and does not touch sensitive client
 * directories (`~/Library/Application Support/ai.dokod.mac`, `~/Library/LaunchAgents`).
 */
export async function validateUserHomeFilePath(
  rawPath: string,
  homeDir: string,
  label = "path",
): Promise<string> {
  const trimmed = rawPath.trim();
  if (!trimmed) throw new Error(`${label} cannot be empty`);
  const expanded =
    trimmed === "~" || trimmed.startsWith("~/")
      ? join(homeDir, trimmed.slice(1))
      : trimmed;
  if (!isAbsolute(expanded)) {
    throw new Error(`${label} must be an absolute path inside home directory`);
  }
  const resolvedHome = await evalSymlinksPrefix(homeDir);
  const resolvedTarget = await evalSymlinksPrefix(expanded);
  const rel = relative(resolvedHome, resolvedTarget);
  if (!rel || rel === "." || rel === ".." || rel.startsWith(`..${sep}`)) {
    throw new Error(`${label} must be inside ${resolvedHome}`);
  }
  const firstSegment = rel.split(sep)[0];
  if (firstSegment.startsWith(".")) {
    throw new Error(`${label} cannot target top-level hidden directory ${firstSegment}`);
  }
  const protectedDirs = [
    join(resolvedHome, "Library", "Application Support", "ai.dokod.mac"),
    join(resolvedHome, "Library", "LaunchAgents"),
  ];
  for (const blocked of protectedDirs) {
    const blockedRel = relative(blocked, resolvedTarget);
    if (blockedRel === "" || (!blockedRel.startsWith(`..${sep}`) && blockedRel !== "..")) {
      throw new Error(`${label} cannot target protected directory ${blocked}`);
    }
  }
  return resolvedTarget;
}

export function validateCustomOutputPath(
  rawPath: string,
  homeDir: string,
): Promise<string> {
  return validateUserHomeFilePath(rawPath, homeDir, "output_path");
}

/**
 * Atomically writes `data` to `targetPath` via a sibling `.tmp` file,
 * `fsync()`, and `rename()` so NFS readers never observe partial files.
 */
export async function atomicWriteArtifact(
  targetPath: string,
  data: Uint8Array,
): Promise<string> {
  const dir = dirname(targetPath);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const tmpName = `.${basename(targetPath)}.${randomBytes(4).toString("hex")}.tmp`;
  const tmpPath = join(dir, tmpName);
  const handle = await open(tmpPath, "w", 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await chmod(tmpPath, 0o600);
    await rename(tmpPath, targetPath);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw error;
  }
  return targetPath;
}

interface ArtifactFileEntry {
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number;
}

async function collectArtifactFiles(dir: string, out: ArtifactFileEntry[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectArtifactFiles(full, out);
    } else if (entry.isFile() && !entry.name.endsWith(".tmp")) {
      const info = await stat(full).catch(() => null);
      if (info) out.push({ path: full, size: info.size, mtimeMs: info.mtimeMs });
    }
  }
}

/**
 * Enforces 24h TTL + 512 MiB LRU capacity on `cacheRoot`, skipping any file
 * created or modified within the last 5 minutes to avoid read/write races.
 */
export async function pruneArtifactsCache(
  cacheRoot: string,
  options: {
    readonly nowMs?: number;
    readonly ttlMs?: number;
    readonly maxBytes?: number;
    readonly recentGraceMs?: number;
  } = {},
): Promise<{ readonly deletedPaths: readonly string[] }> {
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? ARTIFACT_TTL_MS;
  const maxBytes = options.maxBytes ?? ARTIFACT_MAX_BYTES;
  const recentGraceMs = options.recentGraceMs ?? ARTIFACT_RECENT_GRACE_MS;

  const files: ArtifactFileEntry[] = [];
  await collectArtifactFiles(cacheRoot, files);

  const deletedPaths: string[] = [];
  const survivors: ArtifactFileEntry[] = [];

  for (const file of files) {
    const age = nowMs - file.mtimeMs;
    if (age < recentGraceMs) {
      survivors.push(file);
      continue;
    }
    if (age > ttlMs) {
      await rm(file.path, { force: true });
      deletedPaths.push(file.path);
    } else {
      survivors.push(file);
    }
  }

  let totalBytes = survivors.reduce((sum, f) => sum + f.size, 0);
  if (totalBytes <= maxBytes) return { deletedPaths };

  // Evict oldest eligible files first until total size is within maxBytes.
  survivors.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const file of survivors) {
    if (totalBytes <= maxBytes) break;
    if (nowMs - file.mtimeMs < recentGraceMs) continue;
    await rm(file.path, { force: true });
    deletedPaths.push(file.path);
    totalBytes -= file.size;
  }

  return { deletedPaths };
}
