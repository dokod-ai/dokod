import { execFile } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import semver from "semver";

import type { Messages } from "./i18n/messages.ts";

const run = promisify(execFile);

/** What the module needs from Electron, so its decisions run without a window. */
export interface RelocationHost {
  /** The running app bundle and its version. */
  readonly bundle: string;
  readonly version: string;
  readonly applications?: string;
  /** Read for each dialog: the language can change between two of them. */
  text(): Messages;
  /** Shows a dialog and resolves with the index of the pressed button. */
  ask(options: { message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number }): Promise<number>;
  /** Copies the bundle into Applications and restarts there; throws on failure. */
  move(): boolean;
  /** Quits, then opens another copy of the app. */
  open(bundle: string): void;
  log(error: unknown): Promise<void>;
}

/**
 * A disk image, or the randomized path macOS gives a quarantined download.
 * Neither can be updated in place, and a login item must not point at either
 * because the path is gone after an eject or a restart. A bundle the user
 * merely lacks permission to change reports another code and stays put.
 */
export async function onReadOnlyVolume(bundle: string): Promise<boolean> {
  return access(bundle, constants.W_OK).then(() => false, error => error.code === "EROFS");
}

/** The version of the copy that a move would replace, if it is as new as this one. */
async function installedVersion(bundle: string, version: string): Promise<string | undefined> {
  const plist = join(bundle, "Contents/Info.plist");
  const installed = await run("/usr/bin/plutil", ["-extract", "CFBundleShortVersionString", "raw", plist])
    .then(({ stdout }) => semver.valid(stdout.trim()), () => null);
  return installed && semver.gte(installed, version) ? installed : undefined;
}

/**
 * Offers to continue from the Applications folder. `offer` resolves true when
 * this copy is about to quit in favour of the one there.
 */
export function createRelocation(host: RelocationHost) {
  const target = join(host.applications ?? "/Applications", basename(host.bundle));
  let pending: Promise<boolean> | undefined;

  async function ask(): Promise<boolean> {
    // Electron's own conflict handler is skipped when the move needs an
    // administrator, so an older disk image is stopped here instead.
    const installed = await installedVersion(target, host.version);
    const { ok, relocation: text } = host.text();
    const response = await host.ask({
      message: installed ? text.installed(installed) : text.move,
      detail: installed ? text.installedDetail : text.moveDetail,
      buttons: [text.notNow, installed ? text.installedButton : text.moveButton],
      defaultId: 1,
      cancelId: 0,
    });
    if (response !== 1) return false;
    if (installed) {
      host.open(target);
      return true;
    }
    try {
      if (host.move()) return true;
    } catch (error) {
      // Declining the administrator prompt also ends up here.
      await host.log(error);
    }
    await host.ask({
      message: text.failed,
      detail: text.failedDetail,
      buttons: [ok],
      defaultId: 0,
      cancelId: 0,
    });
    return false;
  }

  return {
    /** A second request while the dialog is open waits for the same answer. */
    offer: () => pending ??= ask().finally(() => { pending = undefined; }),
  };
}

export type Relocation = ReturnType<typeof createRelocation>;
