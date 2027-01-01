import assert from "node:assert/strict";
import { createCipheriv, createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import {
  browserProfiles,
  chromiumDerivedKey,
  chromiumExpiry,
  chromiumSameSite,
  credentialOrigin,
  decryptChromiumValue,
  profileDirectories,
  readChromiumCookies,
  readChromiumLogins,
} from "./chromium.ts";

const IV = Buffer.alloc(16, 0x20);

function encrypt(plain: Buffer, key: Buffer, prefix = "v10"): Buffer {
  const cipher = createCipheriv("aes-128-cbc", key, IV);
  return Buffer.concat([Buffer.from(prefix, "latin1"), cipher.update(plain), cipher.final()]);
}

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "dokod-browser-import-test-"));
}

test("decrypts a v10 cookie value and strips the SHA-256 host prefix", () => {
  const key = chromiumDerivedKey("secret");
  const host = ".example.com";
  const plain = Buffer.concat([createHash("sha256").update(host).digest(), Buffer.from("value-1")]);
  assert.equal(decryptChromiumValue(encrypt(plain, key), key, host), "value-1");
});

test("decrypts values without the host prefix and rejects other keys or prefixes", () => {
  const key = chromiumDerivedKey("secret");
  assert.equal(decryptChromiumValue(encrypt(Buffer.from("plain"), key), key, ".a.com"), "plain");
  assert.equal(decryptChromiumValue(encrypt(Buffer.from("plain"), chromiumDerivedKey("other")), key, ".a.com"), null);
  assert.equal(decryptChromiumValue(Buffer.from("v12abcdef"), key, ".a.com"), null);
  assert.equal(decryptChromiumValue(Buffer.from("v10"), key, ".a.com"), null);
});

test("converts Chromium expiry to unix seconds and keeps session cookies", () => {
  // 2026-01-01T00:00:00Z as Chromium microseconds since 1601.
  assert.equal(chromiumExpiry((1_767_225_600 + 11_644_473_600) * 1_000_000), 1_767_225_600);
  assert.equal(chromiumExpiry(0), null);
  assert.equal(chromiumExpiry(1), null);
  assert.equal(chromiumExpiry(Number.NaN), null);
});

test("maps Chromium same-site numbers to Electron values", () => {
  assert.equal(chromiumSameSite(-1), "unspecified");
  assert.equal(chromiumSameSite(0), "no_restriction");
  assert.equal(chromiumSameSite(1), "lax");
  assert.equal(chromiumSameSite(2), "strict");
  assert.equal(chromiumSameSite(9), "unspecified");
});

test("normalises a saved login URL to its origin", () => {
  assert.equal(credentialOrigin("https://github.com/login"), "https://github.com");
  assert.equal(credentialOrigin("https://accounts.google.com:443/signin"), "https://accounts.google.com");
  assert.equal(credentialOrigin("javascript:alert(1)"), null);
  assert.equal(credentialOrigin(""), null);
  assert.equal(credentialOrigin(42), null);
});

test("finds only browsers that have profiles on disk", () => {
  const home = tempDir();
  try {
    assert.deepEqual(browserProfiles(home), []);
    const chrome = join(home, "Library", "Application Support", "Google", "Chrome");
    mkdirSync(join(chrome, "Default"), { recursive: true });
    writeFileSync(join(chrome, "Default", "Cookies"), "");
    mkdirSync(join(chrome, "Profile 1"), { recursive: true });
    writeFileSync(join(chrome, "Profile 1", "Login Data"), "");
    assert.deepEqual(profileDirectories(chrome).map((dir) => dir.split("/").pop()), ["Default", "Profile 1"]);
    assert.deepEqual(
      browserProfiles(home).map(({ id, name }) => [id, name]),
      [["chrome/Default", "Default"], ["chrome/Profile 1", "Profile 1"]],
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

function cookieDb(path: string, key: Buffer, now: () => number): void {
  const db = new DatabaseSync(path);
  db.exec(
    "CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER)",
  );
  const insert = db.prepare("INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const host = ".example.com";
  const encrypted = encrypt(
    Buffer.concat([createHash("sha256").update(host).digest(), Buffer.from("cached-secret")]),
    key,
  );
  insert.run(host, "sid", "", encrypted, "/", 0n, 1, 1, 1);
  insert.run("plain.example.com", "plain", "unencrypted", Buffer.alloc(0), "/a", 0n, 0, 0, -1);
  // 2020-01-01 in Chromium microseconds: already expired.
  insert.run(host, "expired", "", encrypted, "/", BigInt((1_577_836_800 + 11_644_473_600) * 1_000_000), 1, 0, 0);
  insert.run(host, "broken", "", Buffer.from("v10garbage"), "/", 0n, 1, 0, 0);
  insert.run(host, "", "nameless", Buffer.alloc(0), "/", 0n, 1, 0, 0);
  db.close();
  assert.ok(now() > 0);
}

test("reads cookies from a copied database and counts what it cannot use", () => {
  const dir = tempDir();
  try {
    const dbPath = join(dir, "Cookies");
    const key = chromiumDerivedKey("secret");
    cookieDb(dbPath, key, Date.now);
    const { cookies, skipped } = readChromiumCookies(dbPath, key);
    assert.deepEqual(
      cookies.map((cookie) => [cookie.hostKey, cookie.name, cookie.value, cookie.path, cookie.secure, cookie.httpOnly, cookie.expiresAt, cookie.sameSite]),
      [
        [".example.com", "sid", "cached-secret", "/", true, true, null, "lax"],
        ["plain.example.com", "plain", "unencrypted", "/a", false, false, null, "unspecified"],
      ],
    );
    assert.equal(skipped, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a missing or unreadable database reads as empty instead of throwing", () => {
  const dir = tempDir();
  try {
    const missing = join(dir, "nope");
    assert.deepEqual(readChromiumCookies(missing, chromiumDerivedKey("s")), { cookies: [], skipped: 0 });
    const broken = join(dir, "broken");
    writeFileSync(broken, "not a database");
    assert.deepEqual(readChromiumCookies(broken, chromiumDerivedKey("s")), { cookies: [], skipped: 0 });
    assert.deepEqual(readChromiumLogins(broken, chromiumDerivedKey("s")), { logins: [], skipped: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reads saved logins, normalising their origin", () => {
  const dir = tempDir();
  try {
    const dbPath = join(dir, "Login Data");
    const key = chromiumDerivedKey("secret");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE logins (origin_url TEXT, username_value TEXT, password_value BLOB)");
    const insert = db.prepare("INSERT INTO logins VALUES (?, ?, ?)");
    insert.run(
      "https://github.com/login",
      "me@example.com",
      encrypt(Buffer.from("hunter2"), key),
    );
    insert.run(
      "https://github.com/session",
      "other@example.com",
      encrypt(
        Buffer.concat([createHash("sha256").update("https://github.com/session").digest(), Buffer.from("pw2")]),
        key,
      ),
    );
    insert.run("https://github.com/", "", encrypt(Buffer.from("x"), key));
    insert.run("chrome://settings", "nobody", encrypt(Buffer.from("x"), key));
    db.close();
    const { logins, skipped } = readChromiumLogins(dbPath, key);
    assert.deepEqual(logins, [
      { origin: "https://github.com", username: "me@example.com", password: "hunter2" },
      { origin: "https://github.com", username: "other@example.com", password: "pw2" },
    ]);
    assert.equal(skipped, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
