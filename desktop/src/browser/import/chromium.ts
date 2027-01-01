import { createDecipheriv, createHash, pbkdf2Sync } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Reading another browser's sign-in state. Chromium browsers keep cookies and
 * saved passwords in SQLite files encrypted with a key held in the system
 * keychain; the formats below are stable across Chrome, Edge, Brave and
 * Chromium, which is why one reader serves all of them.
 */
export interface ChromiumBrowserSource {
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  /** The browser's user-data directory (`.../Google/Chrome`). */
  readonly dataDir: string;
  readonly keychainService: string;
  readonly keychainAccount: string;
}

export interface ImportedCookie {
  readonly hostKey: string;
  readonly name: string;
  readonly value: string;
  readonly path: string;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  /** Unix seconds; null for a cookie that lasts only for the session. */
  readonly expiresAt: number | null;
  readonly sameSite: "unspecified" | "no_restriction" | "lax" | "strict";
}

export interface ImportedLogin {
  readonly origin: string;
  readonly username: string;
  readonly password: string;
}

const SALT = "saltysalt";
const ITERATIONS = 1003;
const KEY_LENGTH = 16;
/** Chromium encrypts with AES-128-CBC and sixteen spaces as the IV. */
const IV = Buffer.alloc(16, 0x20);
/** Seconds between 1601-01-01 (Chromium's epoch) and 1970-01-01. */
const CHROMIUM_EPOCH_OFFSET_SECONDS = 11_644_473_600;

export function chromiumBrowserSources(home: string): ChromiumBrowserSource[] {
  const support = join(home, "Library", "Application Support");
  return [
    {
      id: "chrome",
      name: "Google Chrome",
      shortName: "Chrome",
      dataDir: join(support, "Google", "Chrome"),
      keychainService: "Chrome Safe Storage",
      keychainAccount: "Chrome",
    },
    {
      id: "edge",
      name: "Microsoft Edge",
      shortName: "Edge",
      dataDir: join(support, "Microsoft Edge"),
      keychainService: "Microsoft Edge Safe Storage",
      keychainAccount: "Microsoft Edge",
    },
    {
      id: "brave",
      name: "Brave",
      shortName: "Brave",
      dataDir: join(support, "BraveSoftware", "Brave-Browser"),
      keychainService: "Brave Safe Storage",
      keychainAccount: "Brave",
    },
    {
      id: "chromium",
      name: "Chromium",
      shortName: "Chromium",
      dataDir: join(support, "Chromium"),
      keychainService: "Chromium Safe Storage",
      keychainAccount: "Chromium",
    },
  ];
}

/** Profile folders (`Default`, `Profile 1`, ...) that hold browser data. */
export function profileDirectories(dataDir: string): string[] {
  if (!existsSync(dataDir)) return [];
  let names: string[];
  try {
    names = readdirSync(dataDir);
  } catch {
    return [];
  }
  return names
    .map((name) => join(dataDir, name))
    .filter(
      (dir) =>
        existsSync(join(dir, "Cookies")) ||
        existsSync(join(dir, "Login Data")) ||
        existsSync(join(dir, "Network", "Cookies")),
    )
    .sort((left, right) => {
      const a = basename(left) === "Default" ? 0 : 1;
      const b = basename(right) === "Default" ? 0 : 1;
      return a - b || left.localeCompare(right);
    });
}

/** One profile of a browser: its own accounts, cookies and passwords. */
export interface BrowserProfile {
  readonly id: string;
  readonly browser: ChromiumBrowserSource;
  readonly dir: string;
  /** What the person called it, or the name of its folder. */
  readonly name: string;
}

/** Every profile on this machine, the one used last first within its browser. */
export function browserProfiles(home: string): BrowserProfile[] {
  return chromiumBrowserSources(home).flatMap((browser) => {
    const { names, lastUsed } = profileNames(browser.dataDir);
    const profiles = profileDirectories(browser.dataDir).map((dir) => {
      const folder = basename(dir);
      const name = names[folder];
      const shared = Object.values(names).filter((other) => other === name).length > 1;
      return { id: `${browser.id}/${folder}`, browser, dir, name: !name ? folder : shared ? `${name} (${folder})` : name };
    });
    return profiles.toSorted((a, b) => Number(basename(b.dir) === lastUsed) - Number(basename(a.dir) === lastUsed));
  });
}

/** Chromium keeps the names of its profiles beside their folders. */
function profileNames(dataDir: string): { readonly names: Record<string, string>; readonly lastUsed: unknown } {
  try {
    const { profile } = JSON.parse(readFileSync(join(dataDir, "Local State"), "utf8"));
    const names = Object.entries<{ name?: unknown } | null>(profile.info_cache ?? {}).flatMap(([folder, info]) =>
      typeof info?.name === "string" && info.name.trim() ? [[folder, info.name.trim()] as const] : [],
    );
    return { names: Object.fromEntries(names), lastUsed: profile.last_used };
  } catch {
    return { names: {}, lastUsed: null };
  }
}

/** Chrome keeps newer cookies under `Network/Cookies`, older ones at the root. */
export function profileCookiesPath(profileDir: string): string | null {
  const network = join(profileDir, "Network", "Cookies");
  if (existsSync(network)) return network;
  const root = join(profileDir, "Cookies");
  return existsSync(root) ? root : null;
}

export function profileLoginsPath(profileDir: string): string | null {
  const logins = join(profileDir, "Login Data");
  return existsSync(logins) ? logins : null;
}

export function chromiumDerivedKey(secret: string): Buffer {
  return pbkdf2Sync(secret, SALT, ITERATIONS, KEY_LENGTH, "sha1");
}

/**
 * Decrypts one Chromium secret (`v10`/`v11` prefixed AES-CBC). Newer Chromium
 * prefixes cookies with SHA-256 of the host key and passwords with SHA-256 of
 * the origin URL; that digest is checked and stripped when present.
 */
export function decryptChromiumValue(
  encrypted: Buffer,
  key: Buffer,
  hashSource?: string,
): string | null {
  if (encrypted.length < 3) return null;
  const prefix = encrypted.subarray(0, 3).toString("latin1");
  if (prefix !== "v10" && prefix !== "v11") return null;
  let plain: Buffer;
  try {
    const decipher = createDecipheriv("aes-128-cbc", key, IV);
    plain = Buffer.concat([decipher.update(encrypted.subarray(3)), decipher.final()]);
  } catch {
    return null;
  }
  if (hashSource) {
    const digest = createHash("sha256").update(hashSource).digest();
    if (plain.length >= digest.length && plain.subarray(0, digest.length).equals(digest)) {
      plain = plain.subarray(digest.length);
    }
  }
  return plain.toString("utf8");
}

/** Chromium stores expiry in microseconds since 1601; Electron wants unix seconds. */
export function chromiumExpiry(expiresUtc: number): number | null {
  if (!Number.isFinite(expiresUtc) || expiresUtc <= 0) return null;
  const seconds = Math.floor(expiresUtc / 1_000_000) - CHROMIUM_EPOCH_OFFSET_SECONDS;
  return seconds > 0 ? seconds : null;
}

export function chromiumSameSite(value: number): ImportedCookie["sameSite"] {
  switch (value) {
    case 0:
      return "no_restriction";
    case 1:
      return "lax";
    case 2:
      return "strict";
    default:
      return "unspecified";
  }
}

/** The origin a saved login belongs to; Chrome stores the login page URL. */
export function credentialOrigin(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string" || rawUrl === "") return null;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Opens a copy of the database: the browser holds the original open and may
 * even be writing to it, and copying also picks up its write-ahead log.
 */
function withCopiedDatabase<T>(dbPath: string, read: (db: DatabaseSync) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "dokod-browser-import-"));
  const copy = join(dir, "data.sqlite");
  try {
    copyFileSync(dbPath, copy);
    for (const suffix of ["-wal", "-shm"]) {
      if (existsSync(`${dbPath}${suffix}`)) copyFileSync(`${dbPath}${suffix}`, `${copy}${suffix}`);
    }
    const db = new DatabaseSync(copy, { readOnly: true });
    try {
      return read(db);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function asBuffer(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  return Buffer.alloc(0);
}

function asNumber(value: unknown): number {
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  return 0;
}

interface CookieRow {
  readonly host_key: unknown;
  readonly name: unknown;
  readonly value: unknown;
  readonly encrypted_value: unknown;
  readonly path: unknown;
  readonly expires_utc: unknown;
  readonly is_secure: unknown;
  readonly is_httponly: unknown;
  readonly samesite: unknown;
}

export function readChromiumCookies(
  dbPath: string,
  key: Buffer,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): { cookies: ImportedCookie[]; skipped: number } {
  let rows: CookieRow[];
  try {
    rows = withCopiedDatabase(dbPath, (db) => {
      const statement = db.prepare(
        "SELECT host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite FROM cookies",
      );
      statement.setReadBigInts(true);
      return statement.all() as unknown as CookieRow[];
    });
  } catch {
    return { cookies: [], skipped: 0 };
  }
  const cookies: ImportedCookie[] = [];
  let skipped = 0;
  for (const row of rows) {
    const hostKey = typeof row.host_key === "string" ? row.host_key : "";
    const name = typeof row.name === "string" ? row.name : "";
    if (!hostKey || !name) {
      skipped += 1;
      continue;
    }
    let value: string | null = null;
    if (typeof row.value === "string" && row.value !== "") {
      value = row.value;
    } else {
      value = decryptChromiumValue(asBuffer(row.encrypted_value), key, hostKey);
    }
    if (value === null) {
      skipped += 1;
      continue;
    }
    const expiresAt = chromiumExpiry(asNumber(row.expires_utc));
    if (expiresAt !== null && expiresAt <= nowSeconds) continue;
    cookies.push({
      hostKey,
      name,
      value,
      path: typeof row.path === "string" && row.path ? row.path : "/",
      secure: asNumber(row.is_secure) !== 0,
      httpOnly: asNumber(row.is_httponly) !== 0,
      expiresAt,
      sameSite: chromiumSameSite(asNumber(row.samesite)),
    });
  }
  return { cookies, skipped };
}

/** Whether a cookie for `domain` belongs to `site` or a subdomain of it. */
export function isCookieOf(site: string, domain: string): boolean {
  const host = domain.replace(/^\./, "");
  return host === site || host.endsWith(`.${site}`);
}

/**
 * What the browser at `dbPath` keeps for the website of `host`, or null when that is nothing. The
 * names of websites are not encrypted, so this needs no key and the system asks the person nothing.
 *
 * The website is the widest domain that covers `host` and has cookies for its subdomains. Browsers
 * refuse those for a suffix that many share, such as `co.uk`, so it never reaches beyond one owner.
 */
export function websiteInCookies(dbPath: string, host: string): { readonly site: string; readonly lastUsed: number } | null {
  let rows: { readonly host_key: unknown; readonly last_used: unknown }[];
  try {
    rows = withCopiedDatabase(dbPath, (db) => {
      const statement = db.prepare("SELECT host_key, MAX(last_access_utc) AS last_used FROM cookies GROUP BY host_key");
      statement.setReadBigInts(true);
      return statement.all() as unknown as typeof rows;
    });
  } catch {
    return null;
  }
  const domains = rows.map(({ host_key: key, last_used: used }) => ({ domain: typeof key === "string" ? key : "", used: asNumber(used) }));
  const site = domains
    .filter(({ domain }) => domain.startsWith(".") && isCookieOf(domain.slice(1), host))
    .reduce((widest, { domain }) => (domain.length - 1 < widest.length ? domain.slice(1) : widest), host);
  const own = domains.filter(({ domain }) => isCookieOf(site, domain));
  return own.length === 0 ? null : { site, lastUsed: Math.max(...own.map(({ used }) => used)) };
}

interface LoginRow {
  readonly origin_url: unknown;
  readonly username_value: unknown;
  readonly password_value: unknown;
}

export function readChromiumLogins(
  dbPath: string,
  key: Buffer,
): { logins: ImportedLogin[]; skipped: number } {
  let rows: LoginRow[];
  try {
    rows = withCopiedDatabase(dbPath, (db) => {
      const statement = db.prepare("SELECT origin_url, username_value, password_value FROM logins");
      statement.setReadBigInts(true);
      return statement.all() as unknown as LoginRow[];
    });
  } catch {
    return { logins: [], skipped: 0 };
  }
  const logins: ImportedLogin[] = [];
  let skipped = 0;
  for (const row of rows) {
    const originUrl = typeof row.origin_url === "string" ? row.origin_url : "";
    const origin = credentialOrigin(originUrl);
    const username = typeof row.username_value === "string" ? row.username_value : "";
    if (!origin || username === "") {
      skipped += 1;
      continue;
    }
    const password = decryptChromiumValue(asBuffer(row.password_value), key, originUrl);
    if (!password) {
      skipped += 1;
      continue;
    }
    logins.push({ origin, username, password });
  }
  return { logins, skipped };
}
