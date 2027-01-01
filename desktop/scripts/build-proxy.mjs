import { execFile } from "node:child_process";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const proxySourcePaths = [
  "native/network-monitor.m",
  "agent-host/proxy_darwin.m",
  "native/proxy.m",
];

/**
 * Compiles the macOS `dokod-proxy` helper from its Objective-C sources into `out`.
 * Skips compilation when sources are absent (such as isolated JS-only build tests),
 * on non-macOS hosts, or when `out` is already newer than every source unless `force` is set.
 * Returns `true` when the helper was compiled.
 */
export async function buildProxy({
  root,
  out = join(root, "dist/computer/dokod-proxy"),
  force = false,
  platform = process.platform,
  compile = compileProxy,
}) {
  if (platform !== "darwin") return false;
  const sources = proxySourcePaths.map((relative) => join(root, relative));
  const sourceStats = await Promise.all(sources.map((file) => stat(file).catch(() => null)));
  if (sourceStats.some((entry) => entry === null)) return false;

  if (!force) {
    const existing = await stat(out).catch(() => null);
    const newestSource = Math.max(...sourceStats.map((entry) => entry.mtimeMs));
    if (existing && existing.mtimeMs >= newestSource) return false;
  }

  await mkdir(dirname(out), { recursive: true });
  const temp = join(dirname(out), `.dokod-proxy-${process.pid}-${Date.now()}`);
  try {
    await compile(sources, temp);
    await rename(temp, out);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
  return true;
}

async function compileProxy(sources, output) {
  await execFileAsync("xcrun", [
    "clang",
    "-arch",
    "arm64",
    "-mmacosx-version-min=14.0",
    "-framework",
    "Foundation",
    "-framework",
    "CFNetwork",
    "-framework",
    "AppKit",
    "-framework",
    "SystemConfiguration",
    ...sources,
    "-o",
    output,
  ]);
}
