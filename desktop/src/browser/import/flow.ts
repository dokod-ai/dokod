import { safeStorage, type Session } from "electron";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";

import {
  loadCredentials,
  storeCredentials,
  type CredentialCipher,
  type StoreCredentialsOutcome,
  type StoredCredential,
} from "./credentials.ts";
import {
  chromiumDerivedKey,
  profileCookiesPath,
  profileLoginsPath,
  readChromiumCookies,
  readChromiumLogins,
  type BrowserProfile,
  type ImportedCookie,
  type ImportedLogin,
} from "./chromium.ts";

const execFileAsync = promisify(execFile);

/** A browser profile the person can import from, as the dialog lists it. */
export interface BrowserImportSource {
  readonly id: string;
  readonly name: string;
  readonly detail: string;
}

export interface BrowserImportSelection {
  readonly cookies: boolean;
  readonly passwords: boolean;
}

export type BrowserImportFailure =
  | "source-missing"
  | "nothing-selected"
  | "keychain-unavailable"
  | "upload-failed";

/** What happened to the passwords; `none` when there were none to save. */
export type PasswordImportStatus = "none" | "encryption-unavailable" | StoreCredentialsOutcome;

export type BrowserImportResult =
  | {
      readonly ok: true;
      readonly browser: string;
      readonly cookies: number;
      readonly skippedCookies: number;
      readonly logins: number;
      readonly skippedLogins: number;
      /** Cookies are imported whatever this says, so a password failure is not a failed import. */
      readonly passwordStatus: PasswordImportStatus;
    }
  | { readonly ok: false; readonly code: BrowserImportFailure };

export interface BrowserImportOptions {
  readonly browserSession: Session;
  readonly credentialsFile: string;
  readonly profile: BrowserProfile | undefined;
  readonly selection: BrowserImportSelection;
  readonly readSecret?: (service: string) => Promise<string | null>;
}

/** macOS keeps Chromium's encryption key in the login keychain under this item. */
export async function keychainSecret(service: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "security",
      ["find-generic-password", "-w", "-s", service],
      { timeout: 60_000 },
    );
    const secret = stdout.trim();
    return secret === "" ? null : secret;
  } catch {
    return null;
  }
}

function credentialCipher(): CredentialCipher {
  return {
    encryptString: (plainText) => safeStorage.encryptString(plainText),
    decryptString: (encrypted) => safeStorage.decryptString(encrypted),
  };
}

/** Credentials available for autofill; an empty list when unavailable. */
export function readStoredCredentials(credentialsFile: string): StoredCredential[] {
  if (!safeStorage.isEncryptionAvailable()) return [];
  let text: string | null = null;
  try {
    text = readFileSync(credentialsFile, "utf8");
  } catch {
    return [];
  }
  return loadCredentials(text, credentialCipher());
}

export function browserImportSource({ id, browser, name }: BrowserProfile): BrowserImportSource {
  return { id, name: browser.name, detail: name };
}

function cookieUrl(cookie: ImportedCookie): { url: string; domain?: string } | null {
  const host = cookie.hostKey.replace(/^\./, "");
  if (host === "") return null;
  const path = cookie.path.startsWith("/") ? cookie.path : `/${cookie.path}`;
  const url = `${cookie.secure ? "https" : "http"}://${host}${path}`;
  return cookie.hostKey.startsWith(".") ? { url, domain: host } : { url };
}

async function applyCookie(browserSession: Session, cookie: ImportedCookie): Promise<boolean> {
  const target = cookieUrl(cookie);
  if (!target) return false;
  const path = cookie.path.startsWith("/") ? cookie.path : `/${cookie.path}`;
  try {
    await browserSession.cookies.set({
      url: target.url,
      name: cookie.name,
      value: cookie.value,
      ...(target.domain ? { domain: target.domain } : {}),
      path,
      secure: cookie.secure,
      httpOnly: cookie.httpOnly,
      ...(cookie.expiresAt !== null ? { expirationDate: cookie.expiresAt } : {}),
      sameSite: cookie.sameSite,
    });
    return true;
  } catch {
    return false;
  }
}

function dedupeCookies(cookies: readonly ImportedCookie[]): ImportedCookie[] {
  const byKey = new Map<string, ImportedCookie>();
  for (const cookie of cookies) byKey.set(`${cookie.hostKey}\0${cookie.name}\0${cookie.path}`, cookie);
  return [...byKey.values()];
}

function dedupeLogins(logins: readonly ImportedLogin[]): ImportedLogin[] {
  const byKey = new Map<string, ImportedLogin>();
  for (const login of logins) byKey.set(`${login.origin}\0${login.username}`, login);
  return [...byKey.values()];
}

function saveLogins(credentialsFile: string, logins: readonly ImportedLogin[]): PasswordImportStatus {
  if (logins.length === 0) return "none";
  if (!safeStorage.isEncryptionAvailable()) return "encryption-unavailable";
  return storeCredentials(credentialsFile, logins, credentialCipher());
}

/**
 * The "导入 Cookie 和密码..." command: reads one browser profile's sign-in
 * state into the built-in browser's own partition and password store. Profiles
 * are not mixed, as each may have another account for the same website. The
 * dialog owns the choices; this side only performs the agreed import.
 */
export async function runBrowserImport(
  options: BrowserImportOptions,
): Promise<BrowserImportResult> {
  const { selection } = options;
  if (!selection.cookies && !selection.passwords) {
    return { ok: false, code: "nothing-selected" };
  }
  const { profile } = options;
  if (!profile) return { ok: false, code: "source-missing" };

  const secret = await (options.readSecret ?? keychainSecret)(profile.browser.keychainService);
  if (!secret) return { ok: false, code: "keychain-unavailable" };
  const key = chromiumDerivedKey(secret);

  const cookiesPath = selection.cookies ? profileCookiesPath(profile.dir) : null;
  const { cookies, skipped: skippedCookies } = cookiesPath ? readChromiumCookies(cookiesPath, key) : { cookies: [], skipped: 0 };
  const loginsPath = selection.passwords ? profileLoginsPath(profile.dir) : null;
  const { logins, skipped: skippedLogins } = loginsPath ? readChromiumLogins(loginsPath, key) : { logins: [], skipped: 0 };

  let importedCookies = 0;
  if (selection.cookies) {
    for (const cookie of dedupeCookies(cookies)) {
      if (await applyCookie(options.browserSession, cookie)) importedCookies += 1;
    }
  }
  const uniqueLogins = dedupeLogins(logins);
  const passwordStatus = saveLogins(options.credentialsFile, uniqueLogins);
  return {
    ok: true,
    browser: profile.browser.name,
    cookies: importedCookies,
    skippedCookies,
    logins: passwordStatus === "saved" || passwordStatus === "saved-with-backup" ? uniqueLogins.length : 0,
    skippedLogins,
    passwordStatus,
  };
}
