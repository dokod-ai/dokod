// Content-addressed local cache shared across git worktrees for locked build assets
// (tools/voice-input). Every lookup verifies sizeBytes and sha256
// before hydrating a worktree via hardlink (falling back to copy across filesystems).
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, copyFile, link, mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";

const FALLBACK_LINK_ERRORS = new Set(["EXDEV", "EPERM", "EACCES", "EMLINK", "ENOSYS", "ENOTSUP"]);

export function resolveAssetCacheDir(env = process.env) {
  if (env.DOKOD_ASSET_CACHE_DIR !== undefined) {
    const trimmed = env.DOKOD_ASSET_CACHE_DIR.trim();
    return trimmed ? resolve(trimmed) : null;
  }
  if (env.XDG_CACHE_HOME?.trim()) {
    return resolve(env.XDG_CACHE_HOME.trim(), "dokod", "assets");
  }
  if (env.HOME?.trim()) {
    return resolve(env.HOME.trim(), ".cache", "dokod", "assets");
  }
  return null;
}

/**
 * Resolves the primary git checkout root when repoRoot is a linked git worktree
 * (where `.git` is a file pointing to `<common>/.git/worktrees/<name>`).
 */
export async function resolvePrimaryCheckout(repoRoot) {
  try {
    const dotGit = resolve(repoRoot, ".git");
    const info = await stat(dotGit);
    if (!info.isFile()) return null;
    const content = await readFile(dotGit, "utf8");
    const match = content.match(/^gitdir:\s*(.+)$/m);
    if (!match) return null;
    const gitDir = resolve(repoRoot, match[1].trim());
    const commonDirRaw = (await readFile(resolve(gitDir, "commondir"), "utf8")).trim();
    if (!commonDirRaw) return null;
    const commonGitDir = resolve(gitDir, commonDirRaw);
    if (basename(commonGitDir) !== ".git") return null;
    const primary = dirname(commonGitDir);
    return primary === resolve(repoRoot) ? null : primary;
  } catch {
    return null;
  }
}

export async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

export async function matchesExpectedFile(path, expected) {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size !== expected.sizeBytes) return false;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
  return (await sha256File(path)) === expected.sha256;
}

export async function linkOrCopyAtomic(source, destination) {
  await mkdir(dirname(destination), { recursive: true });
  const staged = `${destination}.incoming.${process.pid}.${randomBytes(4).toString("hex")}`;
  try {
    try {
      await link(source, staged);
    } catch (error) {
      if (!FALLBACK_LINK_ERRORS.has(error?.code)) throw error;
      await copyFile(source, staged);
    }
    await rename(staged, destination);
  } catch (error) {
    await rm(staged, { force: true }).catch(() => {});
    throw error;
  }
}

export function cacheBlobPath(cacheDir, sha256) {
  return resolve(cacheDir, "blobs", sha256);
}

export async function storeCachedBlob(cacheDir, source, expected) {
  if (!cacheDir) return null;
  const destination = cacheBlobPath(cacheDir, expected.sha256);
  try {
    if (await matchesExpectedFile(destination, expected)) return destination;
    await mkdir(dirname(destination), { recursive: true });
    const staged = `${destination}.incoming.${process.pid}.${randomBytes(4).toString("hex")}`;
    try {
      await copyFile(source, staged);
      await chmod(staged, 0o444);
      await rename(staged, destination);
      return destination;
    } catch (error) {
      await rm(staged, { force: true }).catch(() => {});
      throw error;
    }
  } catch {
    // Cache writes are best-effort so a read-only cache directory never breaks a build.
    return null;
  }
}

/**
 * Finds a local verified copy of `expected` in the shared blob cache or optional
 * primary-checkout seed path. Returns the verified path or null.
 */
export async function findVerifiedLocalFile(expected, { cacheDir, seedPath } = {}) {
  const candidates = [];
  if (cacheDir) candidates.push({ path: cacheBlobPath(cacheDir, expected.sha256), fromCache: true });
  if (seedPath) candidates.push({ path: seedPath, fromCache: false });
  for (const candidate of candidates) {
    try {
      if (await matchesExpectedFile(candidate.path, expected)) {
        return candidate;
      }
    } catch {
      // Ignore unreadable candidates and try the next source.
    }
  }
  return null;
}

export async function hydrateFromLocalCache(destination, expected, options = {}) {
  const hit = await findVerifiedLocalFile(expected, options);
  if (!hit) return false;
  let source = hit.path;
  if (!hit.fromCache && options.cacheDir) {
    const cached = await storeCachedBlob(options.cacheDir, hit.path, expected);
    if (cached) source = cached;
  }
  await linkOrCopyAtomic(source, destination);
  return true;
}
