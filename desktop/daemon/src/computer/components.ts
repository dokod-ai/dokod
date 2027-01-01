import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { type ComputerComponent, computerLayout, installedComputer, installedVersions, releasesDirectory } from "./installed.js";
import { signedBy } from "./app.js";
import { ControlError } from "../control-contract.js";
import { type ComponentRelease, readComponentRelease } from "./release.js";
export { readComponentRelease } from "./release.js";
export type { ComputerComponent } from "./installed.js";
export type { ComponentRelease } from "./release.js";

import pins from "../../../workspace-release.json" with { type: "json" };

const run = promisify(execFile);
const image = pins.agentVM;
export const agentImage = (root: string) => join(root, "components", "agent-vm", image.version);

async function prepareImage(source: string, root: string, host: string, signal: AbortSignal, received?: (bytes: number) => void) {
  try {
    const task = run(host, ["prepare", "--image", agentImage(root), "--source", source, "--sha256", image.sha256],
      { timeout: 450_000, signal });
    if (received) {
      createInterface({ input: task.child.stdout! }).on("line", line => received(Number(line)));
    }
    await task;
  } catch {
    signal.throwIfAborted();
    throw new ControlError("FAILED_PRECONDITION", "Could not prepare the Computer image");
  }
}

// Each program of the component and the signature it must carry.
const programs: [path: string, identifier: string, deep?: boolean][] = [
  ["dokod Computer.app", "ai.dokod.mac.computer", true],
  ["dokod Computer.app/Contents/MacOS/dokod-access", "ai.dokod.mac.computer"],
  ["dokod Computer.app/Contents/MacOS/dokod-workspace-service", "ai.dokod.mac.computer"],
  ["dokod Computer.app/Contents/MacOS/dokod-agent-host", "ai.dokod.mac.agent-host"],
  ["tunnel-native", "ai.dokod.mac.tunnel"],
  ["desktop/agent-desktop", "ai.dokod.mac.agent-desktop"],
  ["desktop/agent-desktop-macos-helper", "ai.dokod.mac.agent-desktop-helper"],
  ["desktop/dokod-browser", "ai.dokod.mac.browser"],
];

/** Checks that every program carries dokod's signature for its identifier. */
export async function verifySignatures(directory: string, signal?: AbortSignal) {
  for (const [path, identifier, deep] of programs) {
    try {
      await run("/usr/bin/codesign", ["--verify", "--strict", ...(deep ? ["--deep"] : []), `-R=${signedBy(identifier)}`, join(directory, path)],
        { timeout: 60_000, signal });
    } catch {
      throw new ControlError("FAILED_PRECONDITION", "The local component program is not signed by dokod");
    }
  }
}

/**
 * The Computer component in components/computer/<version>. Only the version
 * dokod.app pins is current. DokodDaemon verifies
 * each program's signature before the directory becomes visible.
 */
export class ComputerComponents {
  // dokod.app carries the archive and the VM image next to the manifest.
  static async forApp(root: string, manifest: string) {
    const release = await readComponentRelease(manifest);
    const resources = dirname(manifest);
    return new ComputerComponents(root, release, join(resources, "computer.tar.xz"), verifySignatures,
      (...args) => prepareImage(join(resources, "agent-vm"), ...args));
  }

  constructor(private readonly root: string, private readonly release: ComponentRelease, private readonly archive: string,
    private readonly verify: (directory: string, signal?: AbortSignal) => Promise<void> = verifySignatures,
    private readonly prepare?: (root: string, host: string, signal: AbortSignal, received?: (bytes: number) => void) => Promise<void>) {}

  private get directory() { return releasesDirectory(this.root); }

  get expected() { return this.release.version; }

  current() {
    return installedComputer(this.root, this.expected);
  }

  // Update preparation never enrolls an account or opts a new Mac in.
  async prepareUpdate(signal: AbortSignal) {
    if (!(await installedVersions(this.root)).length) return;
    await this.ensure(signal);
  }

  // Called by the installed daemon only. Never delete a staged future release.
  async removeOlder() {
    if (this.expected.includes("-preview.") || !await this.current()) return;
    const images = join(this.root, "components", "agent-vm");
    for (const parent of [this.directory, images]) {
      for (const entry of await readdir(parent, { withFileTypes: true }).catch(error => {
        if (error.code === "ENOENT") return [];
        throw error;
      })) {
        if (!entry.isDirectory()) continue;
        const path = join(parent, entry.name);
        if (entry.name.startsWith(parent === images ? ".download-" : ".install-")) {
          // An incoming app may be preparing an update concurrently (max 750 s).
          if (Date.now() - (await stat(path)).mtimeMs > 86_400_000)
            await rm(path, { recursive: true, force: true });
        } else if (parent === images && path !== agentImage(this.root) && /^sha-[a-f0-9]{40}$/.test(entry.name)) {
          const refs = (await readdir(path)).filter(name => name.startsWith(".computer-"));
          if (refs.length && refs.every(name => /^\.computer-\d+\.\d+\.\d+$/.test(name) &&
              name.slice(".computer-".length).localeCompare(this.expected, "en", { numeric: true }) < 0))
            await rm(path, { recursive: true, force: true });
        }
      }
    }
    for (const version of await installedVersions(this.root)) {
      if (version.localeCompare(this.expected, "en", { numeric: true }) < 0)
        await rm(join(this.directory, version), { recursive: true, force: true });
    }
  }

  async ensure(signal: AbortSignal, progress?: (percent: number) => void): Promise<ComputerComponent> {
    const existing = await this.current();
    if (existing) {
      await this.prepare?.(this.root, existing.agent, signal);
      return existing;
    }
    // Release sizes are measured from the same compressed files that ship.
    // A cached image is not unpacked again for a new Computer archive.
    const { archiveBytes, imageBytes } = this.release;
    let report: ((bytes: number) => void) | undefined;
    if (progress && archiveBytes && imageBytes) {
      const cached = await stat(join(agentImage(this.root), "manifest.json")).catch(() => undefined);
      const total = archiveBytes + (cached ? 0 : imageBytes);
      let last = -1;
      report = bytes => {
        const percent = Math.min(100, Math.floor(bytes * 100 / total));
        if (percent <= last) return;
        last = percent;
        progress(percent);
      };
      report(0);
    }
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const staging = await mkdtemp(join(this.directory, ".install-"));
    try {
      const hash = createHash("sha256");
      let size = 0;
      for await (const chunk of createReadStream(this.archive, { signal })) {
        size += (chunk as Buffer).byteLength;
        hash.update(chunk);
        report?.(size);
      }
      if (hash.digest("hex") !== this.release.sha256)
        throw new ControlError("INVALID_ARGUMENT", "The local component archive does not match the version dokod.app pins");
      const contents = join(staging, "contents");
      await mkdir(contents, { mode: 0o700 });
      await run("/usr/bin/tar", ["-xJf", this.archive, "-C", contents], { timeout: 120_000, signal });
      await this.verify(contents, signal);
      // Only run a verified host. Publish the Computer directory last.
      if (this.prepare) {
        await this.prepare(this.root, computerLayout(contents, this.expected).agent, signal,
          report && (bytes => report(size + bytes)));
        // Publish the image reference before a staged release becomes visible
        // to older cleaners. Restoring an installed release needs no rewrite.
        await writeFile(join(agentImage(this.root), ".computer-" + this.expected), "", { mode: 0o600 });
      }
      signal.throwIfAborted();
      await rename(contents, join(this.directory, this.release.version));
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
    return (await this.current())!;
  }
}
