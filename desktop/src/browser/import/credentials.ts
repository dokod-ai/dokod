import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, parse } from "node:path";

/**
 * Logins imported from another browser, kept for autofill inside the built-in
 * browser. Only this module knows the file format; the shell encrypts the
 * whole payload with the system keychain before it touches disk.
 */
export interface StoredCredential {
  readonly origin: string;
  readonly username: string;
  readonly password: string;
}

export interface CredentialCipher {
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

const FORMAT_VERSION = 1;

/** The newest import wins for the same account; other accounts stay. */
export function mergeCredentials(
  existing: readonly StoredCredential[],
  imported: readonly StoredCredential[],
): { credentials: StoredCredential[]; added: number; updated: number } {
  const byKey = new Map<string, StoredCredential>();
  for (const entry of existing) {
    byKey.set(credentialKey(entry), entry);
  }
  let added = 0;
  let updated = 0;
  for (const entry of imported) {
    const key = credentialKey(entry);
    const previous = byKey.get(key);
    if (!previous) added += 1;
    else if (previous.password !== entry.password) updated += 1;
    byKey.set(key, entry);
  }
  return { credentials: [...byKey.values()], added, updated };
}

function credentialKey(entry: StoredCredential): string {
  return `${entry.origin}\0${entry.username}`;
}

/** The credential autofill should offer for a page origin, if any. */
export function credentialForOrigin(
  credentials: readonly StoredCredential[],
  origin: string,
): StoredCredential | null {
  return credentials.find((entry) => entry.origin === origin) ?? null;
}

function validEntry(value: unknown): StoredCredential | null {
  if (!value || typeof value !== "object") return null;
  const { origin, username, password } = value as Record<string, unknown>;
  if (typeof origin !== "string" || typeof username !== "string" || typeof password !== "string") {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return null;
  }
  if (parsed.origin !== origin || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
    return null;
  }
  if (username === "" || password === "") return null;
  return { origin, username, password };
}

/** The stored credentials, or null when the text holds something this build cannot decode. */
function parseCredentials(text: string, cipher: CredentialCipher): StoredCredential[] | null {
  if (text === "") return [];
  try {
    const outer = JSON.parse(text) as { version?: unknown; data?: unknown };
    if (outer.version !== FORMAT_VERSION || typeof outer.data !== "string") return null;
    const inner = JSON.parse(cipher.decryptString(Buffer.from(outer.data, "base64"))) as unknown;
    if (!Array.isArray(inner)) return null;
    return inner.map(validEntry).filter((entry): entry is StoredCredential => entry !== null);
  } catch {
    return null;
  }
}

/**
 * Reads the credential file for autofill. A missing or unreadable file is an
 * empty store: the built-in browser still works, it simply has nothing to fill.
 * Never write back what this returns; `storeCredentials` tells the cases apart.
 */
export function loadCredentials(text: string | null, cipher: CredentialCipher): StoredCredential[] {
  return text === null ? [] : parseCredentials(text, cipher) ?? [];
}

export function serializeCredentials(
  credentials: readonly StoredCredential[],
  cipher: CredentialCipher,
): string {
  const encrypted = cipher.encryptString(JSON.stringify(credentials));
  return JSON.stringify({ version: FORMAT_VERSION, data: encrypted.toString("base64") });
}

export type StoreCredentialsOutcome =
  | "saved"
  /** The old file could not be decoded: it was kept as a backup and a new store started. */
  | "saved-with-backup"
  /** The old file exists but could not be read; nothing was written. */
  | "store-unreadable"
  /** The backup or the new file could not be written; the old file is untouched. */
  | "write-failed";

/**
 * Adds imported logins to the credential file without ever dropping what is
 * already there: only a missing or empty file counts as an empty store.
 *
 * Synchronous on purpose. Two dialogs can import at once, and an await between
 * the read and the rename would let one import undo the other.
 */
export function storeCredentials(
  file: string,
  imported: readonly StoredCredential[],
  cipher: CredentialCipher,
): StoreCredentialsOutcome {
  let previous: Buffer | null = null;
  try {
    previous = readFileSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return "store-unreadable";
  }
  const existing = previous ? parseCredentials(previous.toString("utf8"), cipher) : [];

  const temporary = join(dirname(file), `.write-${randomUUID()}`);
  let backup: string | null = null;
  try {
    const { credentials } = mergeCredentials(existing ?? [], imported);
    writeFileSync(temporary, serializeCredentials(credentials, cipher), { mode: 0o600, flag: "wx", flush: true });
    if (previous && existing === null) {
      const path = backupPath(file);
      writeFileSync(path, previous, { mode: 0o600, flag: "wx", flush: true });
      backup = path;
    }
    renameSync(temporary, file);
    return backup ? "saved-with-backup" : "saved";
  } catch {
    // The old file is still in place, so a backup of it would only pile up.
    if (backup) rmSync(backup, { force: true });
    return "write-failed";
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** Still encrypted, so it opens again if the key that wrote it comes back. */
function backupPath(file: string): string {
  const { dir, name, ext } = parse(file);
  return join(dir, `${name}.unreadable-${new Date().toISOString().replace(/[:.]/gu, "-")}${ext}`);
}
