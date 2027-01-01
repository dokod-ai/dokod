import { execFile } from "node:child_process";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { appBundleId } from "../../daemon/src/paths.ts";
import { isMissing, writePrivate } from "../../daemon/src/private-files.ts";

const daemonLabel = "ai.dokod.mac.daemon";
const plistName = `${daemonLabel}.plist`;
const bundleProgram = "Contents/Helpers/dokod-daemon";
const exec = promisify(execFile);
const xmlEntities: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
};
const escapeXml = (value: string) => value.replace(/[&<>"']/g, character => xmlEntities[character]);

export type LoginItemStatus = "not-registered" | "enabled" | "requires-approval" | "not-found";

// Only used to retire registrations made by Desktop 0.0.28–0.0.30.
// SMAppService.agent(plistName:) requires the original plist inside the bundle.
export type LoginItemService = {
  status(): Promise<LoginItemStatus>;
  unregister(): Promise<void>;
};

function bundledPlist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${daemonLabel}</string>
  <key>BundleProgram</key><string>${bundleProgram}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ProcessType</key><string>Interactive</string>
  <key>ExitTimeOut</key><integer>60</integer>
</dict>
</plist>
`;
}

export function renderLaunchAgentPlist(program: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${daemonLabel}</string>
  <key>AssociatedBundleIdentifiers</key><array><string>${appBundleId}</string></array>
  <key>ProgramArguments</key><array><string>${escapeXml(program)}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ProcessType</key><string>Interactive</string>
  <key>ExitTimeOut</key><integer>60</integer>
</dict>
</plist>
`;
}

export async function installBundledLoginItem(contents: string) {
  const path = join(contents, "Library", "LaunchAgents", plistName);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bundledPlist());
  return path;
}

function ignoreMissing(error: unknown) {
  const { code, stderr = "" } = error as { code?: unknown; stderr?: string };
  if (code === 113 || code === 3 || /Could not find service|No such process/i.test(stderr)) return false;
  throw error;
}

async function exists(path: string) {
  return stat(path).then(() => true, error => {
    if (!isMissing(error)) throw error;
    return false;
  });
}

async function appService(resources: string): Promise<LoginItemService> {
  const { createRequire } = await import("node:module");
  const addon = createRequire(import.meta.url)(join(resources, "login-item.node")) as {
    status(name: string): LoginItemStatus;
    unregister(name: string): void;
  };
  return {
    status: async () => {
      const value = addon.status(plistName);
      if (value === "not-registered" || value === "enabled" || value === "requires-approval" || value === "not-found")
        return value;
      throw new Error(`Unexpected login item status: ${value}`);
    },
    unregister: async () => { addon.unregister(plistName); },
  };
}

export async function launchUserAgent(
  signal: AbortSignal,
  {
    program = resolve(process.resourcesPath, "../Helpers/dokod-daemon"),
    home = homedir(),
    uid = process.getuid!(),
    run = exec,
    previous,
  }: {
    previous?: LoginItemService;
    program?: string;
    home?: string;
    uid?: number;
    run?: (file: string, args: string[], options: { signal: AbortSignal }) => Promise<unknown>;
  } = {},
) {
  const path = join(home, "Library", "LaunchAgents", plistName);
  const domain = `gui/${uid}`;
  const service = `${domain}/${daemonLabel}`;
  const expected = renderLaunchAgentPlist(program);
  const launchctl = (...args: string[]) => run("/bin/launchctl", args, { signal });
  const current = await readFile(path, { encoding: "utf8", signal }).catch(error => {
    if (!isMissing(error)) throw error;
  });

  // Successful app registrations removed the user plist. A version stamp
  // can also survive an interrupted migration where both files are present.
  const stamp = join(home, "Library", "Caches", appBundleId, "login-item-version");
  const stamped = await exists(stamp);
  if (current === expected && !stamped) {
    // No -k. A daemon that has not published its socket yet must keep running.
    if (await launchctl("kickstart", service).then(() => true, ignoreMissing)) return;
  }

  // Only bootstrap needs the upgrade check. A legacy job can itself report
  // "enabled" for this label, so never use that status alone to unregister.
  let unregistered = false;
  const resources = process.resourcesPath;
  if (previous || (resources && await exists(resolve(resources, "../Library/LaunchAgents", plistName)))) {
    const item = previous ?? await appService(resources);
    const status = await item.status();
    if (status === "requires-approval") {
      throw new Error("dokod is turned off in System Settings > General > Login Items");
    }
    if (status === "enabled" && (current === undefined || stamped)) {
      signal.throwIfAborted();
      try {
        await item.unregister();
        unregistered = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "not-found") throw error;
      }
    }
  }

  if (current !== expected || stamped) {
    // Release the old label before loading a new file. unregister() can
    // return while launchd is still tearing down the job.
    if (unregistered || await launchctl("bootout", service).then(() => true, ignoreMissing)) {
      while (await launchctl("print", service).then(() => true, ignoreMissing))
        await delay(100, undefined, { signal });
    }
    await mkdir(dirname(path), { recursive: true });
    await writePrivate(path, expected);
    if (stamped) await rm(stamp, { force: true });
  }
  // Never override the user's launchd disable setting.
  await launchctl("bootstrap", domain, path);
}
