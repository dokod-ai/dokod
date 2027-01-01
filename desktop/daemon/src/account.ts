import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { AuthOptions, Session } from "@dokod/auth";
import { defaultEndpoints, OFFICIAL_APP_ORIGIN } from "./config.ts";
import { supportDirectory } from "./paths.ts";
import { isMissing, writePrivate } from "./private-files.ts";

export const productionOrigin = defaultEndpoints.appOrigin;

export function authOptions(origin = productionOrigin, root = supportDirectory()): AuthOptions {
  const stateDir = origin === OFFICIAL_APP_ORIGIN
    ? root
    : join(root, "desktop-dev", createHash("sha256").update(origin).digest("hex"));
  return { dokodOrigin: origin, accountOrigin: origin, appId: "dokod", stateDir };
}

export type Account = Pick<Session, "dokodOrigin" | "accountId">;

function directoryForKey(root: string, key: string) {
  const id = createHash("sha256").update(key).digest("hex");
  return join(root, "owners", id, "computer");
}

export function computerDirectory(root: string, account: Pick<Account, "accountId">) {
  return directoryForKey(root, account.accountId);
}

// The pre-0.0.7 and 0.0.7 layouts included the workbench origin. Prefer the
// newer directory as a whole, even when its switch has been turned off.
export async function migrateComputerDirectory(root: string, account: Account, beforeMove?: () => Promise<void>) {
  const target = computerDirectory(root, account);
  if (productionOrigin !== OFFICIAL_APP_ORIGIN || account.dokodOrigin !== OFFICIAL_APP_ORIGIN || existsSync(target)) return;
  for (const origin of ["https://app.dokod.ai", "https://dokod.ai"]) {
    const source = directoryForKey(root, origin + "\0" + account.accountId);
    if (!existsSync(source)) continue;
    await beforeMove?.();
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    try {
      await rename(source, target);
    } catch (error) {
      // Desktop and the login agent can both start at macOS login.
      if (!isMissing(error) || !existsSync(target)) throw error;
    }
    return;
  }
}

export async function connectionPreference(root: string) {
  return readFile(join(root, "enabled"), "utf8").then(value => value === "pending" ? "pending" as const : value === "1", error => {
    if (isMissing(error)) return undefined;
    throw error;
  });
}

export async function enabled(root: string) {
  return await connectionPreference(root) === true;
}

export async function setEnabled(root: string, value: boolean | "pending") {
  const path = join(root, "enabled");
  // Explicit stop or revocation must survive removal of the registration.
  await mkdir(root, { recursive: true, mode: 0o700 });
  await writePrivate(path, value === "pending" ? value : value ? "1" : "0");
}
