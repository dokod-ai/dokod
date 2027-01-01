import { execFile } from "node:child_process";
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { signedBy, teamId } from "../../../daemon/src/computer/app.ts";
import { defaultEndpoints } from "../../../daemon/src/config.ts";
import { appBundleId, logDirectory } from "../../../daemon/src/paths.ts";
import { withUpdateStaging } from "./update-staging.ts";
import type { DesktopDaemon } from "../../computer/daemon.ts";
import electronUpdater from "electron-updater";
import type { AppUpdater } from "electron-updater";

// electron-updater is CommonJS and reads electron's app the first time its
// autoUpdater property is read, so the updater is resolved lazily: importing
// this module must not require an Electron runtime.
function autoUpdater(): AppUpdater {
  return (electronUpdater as unknown as { autoUpdater: AppUpdater }).autoUpdater;
}

export const defaultFeedUrl = defaultEndpoints.updateFeedUrl;

const firstCheckDelayMs = 30_000;
const checkIntervalMs = 60 * 60 * 1000;
// Focus and wake-up checks share this limit; the network needs a moment after waking.
const refreshIntervalMs = 5 * 60 * 1000;
const wakeCheckDelayMs = 30_000;

const run = promisify(execFile);

export type UpdateState =
  | { status: "idle"; version?: never }
  | { status: "downloading"; version: string; percent: number }
  | { status: "available" | "preparing" | "ready" | "installing" | "error"; version: string };

/** What the menu's manual check tells the user; scheduled checks stay silent. */
export type ManualCheckResult =
  | { kind: "up-to-date" | "failed" | "installing"; version?: never }
  | { kind: "available" | "downloading" | "ready"; version: string };

export interface UpdaterOptions {
  readonly onChange: (state: UpdateState) => void;
  readonly feedUrl: string;
  readonly daemon: DesktopDaemon;
  /** Asks to restart into exactly this version. */
  readonly confirm: (version: string) => Promise<boolean>;
  readonly log?: typeof logUpdateError;
}

// Native errors may contain full command lines or private URLs. Record the
// stage, error domain and code, never the arguments from the failed command.
export async function logUpdateError(stage: string, error: unknown, root = logDirectory()) {
  const code = error instanceof Error ? (error as NodeJS.ErrnoException).code ?? error.name : "unknown";
  // Native codes are only unique within their domain: Squirrel's 8 is a read-only volume.
  const domain = error instanceof Error && "domain" in error && typeof error.domain === "string" ? error.domain + " " : "";
  const line = `${new Date().toISOString()} ${stage} failed (${domain}${code})\n`;
  try {
    await mkdir(root, { recursive: true, mode: 0o700 });
    await appendFile(join(root, "update.log"), line, { mode: 0o600 });
  } catch { console.warn(line); }
}

// Use the incoming app's installer and signature requirements. A layout
// change in the next release must not depend on the old component code.
export async function unpackUpdate(archive: string, directory: string, home = process.env.HOME) {
  if (!teamId) throw new Error("Automatic updates require DOKOD_APPLE_TEAM_ID");
  await run("/usr/bin/ditto", ["-x", "-k", archive, directory]);
  const bundle = join(directory, "dokod.app");
  const helper = join(bundle, "Contents/Helpers/dokod-daemon");
  await run("/usr/bin/codesign", ["--verify", "--strict", "-R=" + signedBy(appBundleId), bundle]);
  await run("/usr/bin/codesign", ["--verify", "--strict", "-R=" + signedBy("ai.dokod.mac.daemon"), helper]);
  return async () => {
    await run(helper, ["--prepare-update"], { env: { HOME: home, PATH: process.env.PATH } });
  };
}

export function installUpdater(options: UpdaterOptions, updater = autoUpdater(), unpack = unpackUpdate) {
  const { daemon, log = logUpdateError } = options;
  updater.setFeedURL({ provider: "generic", url: options.feedUrl });
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;

  let state: UpdateState = { status: "idle" };
  let archive: string | undefined;
  let busy = false;
  let installing = false;

  function publish(next: UpdateState) {
    state = next;
    options.onChange(next);
  }

  let checking: Promise<boolean> | undefined;
  let checkedAt = Date.now();

  /** Resolves whether the feed answered. */
  function query() {
    checkedAt = Date.now();
    // A check also changes which archive downloadUpdate() will fetch.
    checking ??= updater.checkForUpdates().then(result => {
      if (!result) return false;
      found(result.isUpdateAvailable ? result.updateInfo.version : undefined);
      return true;
    }).catch(async error => {
      // Let the next focus or wake-up try again.
      checkedAt = 0;
      await log("check", error);
      return false;
    }).finally(() => { checking = undefined; });
    return checking;
  }

  function found(version: string | undefined) {
    // A restart installs the version its button showed, whatever a late check finds.
    if (state.status === "installing" || (state.status === "ready" && busy)) return;
    if (!version) {
      if (state.status !== "ready") publish({ status: "idle" });
    } else if (version !== state.version) {
      // A newer release replaces the one already downloaded.
      archive = undefined;
      publish({ status: "available", version });
    }
  }

  /** Skipped while an update is under way. */
  function check() {
    if (busy || state.status === "installing") return;
    return query();
  }

  /** Keeps the version on the button current when the user returns to the app. */
  function refresh() {
    if (Date.now() - checkedAt >= refreshIntervalMs) void check();
  }

  // An update already in progress is reported as it stands instead of being
  // checked again, so the menu never restarts a download the page started.
  async function checkManually(): Promise<ManualCheckResult> {
    // A downloaded update can still be installed offline.
    if (await check() === false && state.status !== "ready") return { kind: "failed" };
    switch (state.status) {
      case "idle": return { kind: "up-to-date" };
      case "available":
      case "error": return { kind: busy ? "downloading" : "available", version: state.version };
      case "downloading":
      case "preparing": return { kind: "downloading", version: state.version };
      case "ready": return { kind: "ready", version: state.version };
      case "installing": return { kind: "installing" };
    }
  }

  function progress({ percent }: { percent: number }) {
    if (state.status === "downloading" && Number.isFinite(percent))
      publish({ ...state, percent: Math.max(0, Math.min(100, percent)) });
  }

  async function failed(stage: string, error: unknown, version: string) {
    installing = false;
    archive = undefined;
    await log(stage, error);
    if (daemon.updating) {
      daemon.allowStarts();
      try { await daemon.resume(); }
      catch (reason) { await log("resume", reason); }
    }
    publish({ status: "error", version });
  }

  // Check and download failures reject their own promise. Native installation
  // can still report an error after quitAndInstall has returned.
  function nativeError(error: Error) {
    if (installing && state.status === "installing")
      void failed("install", error, state.version);
  }
  updater.on("error", nativeError);
  updater.on("download-progress", progress);

  async function act(action: "download" | "restart") {
    if (busy || state.status === "idle") return;
    if (action === "restart" && state.status !== "ready") return;
    if (action === "download" && state.status !== "available" && state.status !== "error") return;
    let version = state.version;
    busy = true;
    let stage = action === "download" ? "download" : "confirm";
    try {
      if (action === "download") {
        // The button may show an older release than the feed has by now.
        if (!await query()) {
          publish({ status: "error", version });
          return;
        }
        // Idle when the release was withdrawn in the meantime.
        const latest = controller.getState();
        if (latest.status === "idle") return;
        version = latest.version;
        publish({ status: "downloading", version, percent: 0 });
        [archive] = await updater.downloadUpdate();
        publish({ status: "preparing", version });
      } else {
        if (!await options.confirm(version)) return;
        publish({ status: "installing", version });
        // A check failing later would look like a native installation error.
        await checking;
      }

      stage = "prepare";
      if (!archive) throw new Error("Missing update archive");
      const zip = archive;
      const confirmed = await withUpdateStaging(async staging => {
        const prepare = await unpack(zip, staging);
        if (action === "download") {
          await daemon.installing?.catch(() => {});
          await prepare();
          stage = "confirm";
          const restart = await options.confirm(version);
          stage = "cleanup";
          if (!restart) return false;
          publish({ status: "installing", version });
        }
        stage = "pause";
        await daemon.pauseStarts();
        // A component may have been installed while waiting for confirmation.
        stage = "recheck";
        await prepare();
        stage = "cleanup";
        return true;
      });
      if (!confirmed) {
        publish({ status: "ready", version });
        return;
      }
      stage = "exit";
      await daemon.exit();
      stage = "install";
      installing = true;
      updater.quitAndInstall();
    } catch (error) {
      await failed(stage, error, version);
    } finally {
      busy = false;
    }
  }

  const first = setTimeout(check, firstCheckDelayMs);
  const interval = setInterval(check, checkIntervalMs);
  let wake: ReturnType<typeof setTimeout> | undefined;
  const controller = {
    getState: (): UpdateState => state,
    check,
    refresh,
    refreshAfterWake() {
      clearTimeout(wake);
      wake = setTimeout(refresh, wakeCheckDelayMs);
    },
    checkManually,
    download: () => act("download"),
    restart: () => act("restart"),
    close() {
      clearTimeout(first);
      clearTimeout(wake);
      clearInterval(interval);
      updater.off("error", nativeError);
      updater.off("download-progress", progress);
    },
  };
  return controller;
}
