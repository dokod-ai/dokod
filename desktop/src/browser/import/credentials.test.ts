import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import {
  credentialForOrigin,
  loadCredentials,
  mergeCredentials,
  serializeCredentials,
  storeCredentials,
  type CredentialCipher,
  type StoredCredential,
} from "./credentials.ts";

/** Stands in for the system keychain: reversible, and obviously not encryption. */
function fakeCipher(): CredentialCipher & { readonly calls: number[] } {
  const calls: number[] = [];
  const prefix = Buffer.from("enc:");
  return {
    calls,
    encryptString: (plainText: string) => {
      calls.push(plainText.length);
      return Buffer.concat([prefix, Buffer.from(plainText, "utf8")]);
    },
    decryptString: (encrypted: Buffer) => {
      if (!encrypted.subarray(0, 4).equals(prefix)) throw new Error("cannot decrypt");
      return encrypted.subarray(4).toString("utf8");
    },
  };
}

test("round-trips credentials through the encrypted file format", () => {
  const cipher = fakeCipher();
  const credentials: StoredCredential[] = [
    { origin: "https://github.com", username: "me", password: "secret" },
  ];
  const text = serializeCredentials(credentials, cipher);
  assert.ok(!text.includes("secret"), "the payload never holds the password in clear text");
  assert.deepEqual(loadCredentials(text, cipher), credentials);
});

test("a missing, corrupt or wrongly encrypted file reads as empty", () => {
  const cipher = fakeCipher();
  assert.deepEqual(loadCredentials(null, cipher), []);
  assert.deepEqual(loadCredentials("", cipher), []);
  assert.deepEqual(loadCredentials("{", cipher), []);
  assert.deepEqual(loadCredentials('{"version":2,"data":"ZW5jOltd"}', cipher), []);
  assert.deepEqual(loadCredentials('{"version":1,"data":"AAAA"}', cipher), []);
});

test("entries with invalid origins, empty usernames or passwords are dropped", () => {
  const cipher = fakeCipher();
  const text = serializeCredentials(
    [
      { origin: "https://github.com", username: "me", password: "ok" },
      { origin: "https://github.com/login", username: "me", password: "not-an-origin" },
      { origin: "file:///etc/passwd", username: "me", password: "x" },
      { origin: "https://github.com", username: "", password: "x" },
      { origin: "https://github.com", username: "me", password: "" },
    ],
    cipher,
  );
  assert.deepEqual(loadCredentials(text, cipher), [
    { origin: "https://github.com", username: "me", password: "ok" },
  ]);
});

test("merging keeps other accounts and lets the newest import win", () => {
  const existing: StoredCredential[] = [
    { origin: "https://github.com", username: "me", password: "old" },
    { origin: "https://example.com", username: "me", password: "keep" },
  ];
  const { credentials, added, updated } = mergeCredentials(existing, [
    { origin: "https://github.com", username: "me", password: "new" },
    { origin: "https://github.com", username: "other", password: "pw" },
  ]);
  assert.equal(added, 1);
  assert.equal(updated, 1);
  assert.deepEqual(credentials, [
    { origin: "https://github.com", username: "me", password: "new" },
    { origin: "https://example.com", username: "me", password: "keep" },
    { origin: "https://github.com", username: "other", password: "pw" },
  ]);
});

test("autofill only matches the exact page origin", () => {
  const credentials: StoredCredential[] = [
    { origin: "https://github.com", username: "me", password: "pw" },
  ];
  assert.deepEqual(credentialForOrigin(credentials, "https://github.com"), credentials[0]);
  assert.equal(credentialForOrigin(credentials, "https://evil.example"), null);
  assert.equal(credentialForOrigin(credentials, "http://github.com"), null);
  assert.equal(credentialForOrigin(credentials, "https://gist.github.com"), null);
});

const saved: StoredCredential[] = [
  { origin: "https://github.com", username: "me", password: "old" },
  { origin: "https://example.com", username: "me", password: "keep" },
];
const imported: StoredCredential[] = [{ origin: "https://github.com", username: "me", password: "new" }];

function storeDir(t: TestContext): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), "dokod-credentials-test-"));
  t.after(() => {
    chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, file: join(dir, "browser-credentials.json") };
}

test("storing into a missing or empty file starts a private store without a backup", (t) => {
  const cipher = fakeCipher();
  const { dir, file } = storeDir(t);
  assert.equal(storeCredentials(file, imported, cipher), "saved");
  assert.deepEqual(loadCredentials(readFileSync(file, "utf8"), cipher), imported);
  assert.equal(statSync(file).mode & 0o777, 0o600);

  writeFileSync(file, "");
  assert.equal(storeCredentials(file, imported, cipher), "saved");
  assert.deepEqual(readdirSync(dir), ["browser-credentials.json"]);
});

test("storing into a readable file merges with what is there", (t) => {
  const cipher = fakeCipher();
  const { dir, file } = storeDir(t);
  writeFileSync(file, serializeCredentials(saved, cipher), { mode: 0o644 });
  assert.equal(storeCredentials(file, imported, cipher), "saved");
  assert.deepEqual(loadCredentials(readFileSync(file, "utf8"), cipher), [imported[0], saved[1]]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir), ["browser-credentials.json"]);
});

test("a file that cannot be decoded is backed up byte for byte before a new store starts", async (t) => {
  const cipher = fakeCipher();
  const whole = serializeCredentials(saved, cipher);
  const cases: Record<string, string> = {
    "written with another key": JSON.stringify({ version: 1, data: Buffer.from("other-key").toString("base64") }),
    truncated: whole.slice(0, -10),
    "a newer format": whole.replace('"version":1', '"version":2'),
    "not a list": JSON.stringify({ version: 1, data: cipher.encryptString("{}").toString("base64") }),
  };
  for (const [name, content] of Object.entries(cases)) {
    await t.test(name, (t) => {
      const { dir, file } = storeDir(t);
      writeFileSync(file, content);
      assert.equal(storeCredentials(file, imported, cipher), "saved-with-backup");
      assert.deepEqual(loadCredentials(readFileSync(file, "utf8"), cipher), imported);
      const others = readdirSync(dir).filter((entry) => entry !== "browser-credentials.json");
      assert.equal(others.length, 1);
      assert.match(others[0]!, /^browser-credentials\.unreadable-[\dTZ-]+\.json$/u);
      const backup = join(dir, others[0]!);
      assert.equal(readFileSync(backup, "utf8"), content);
      assert.equal(statSync(backup).mode & 0o777, 0o600);
    });
  }
});

test("a file that cannot be read is left alone", (t) => {
  const cipher = fakeCipher();
  const { dir, file } = storeDir(t);
  const content = serializeCredentials(saved, cipher);
  writeFileSync(file, content);
  // Writable but not readable: the case where a plain write would have succeeded.
  chmodSync(file, 0o200);
  assert.equal(storeCredentials(file, imported, cipher), "store-unreadable");
  chmodSync(file, 0o600);
  assert.equal(readFileSync(file, "utf8"), content);
  assert.deepEqual(readdirSync(dir), ["browser-credentials.json"]);
});

test("a failed write leaves the old file and nothing else", async (t) => {
  const cipher = fakeCipher();
  for (const [name, content] of [["decodable", serializeCredentials(saved, cipher)], ["undecodable", "{"]] as const) {
    await t.test(`read-only directory, ${name} file`, (t) => {
      const { dir, file } = storeDir(t);
      writeFileSync(file, content);
      chmodSync(dir, 0o500);
      assert.equal(storeCredentials(file, imported, cipher), "write-failed");
      assert.equal(readFileSync(file, "utf8"), content);
      assert.deepEqual(readdirSync(dir), ["browser-credentials.json"]);
    });
    await t.test(`encryption fails, ${name} file`, (t) => {
      const { dir, file } = storeDir(t);
      writeFileSync(file, content);
      const broken: CredentialCipher = {
        encryptString: () => { throw new Error("cannot encrypt"); },
        decryptString: cipher.decryptString,
      };
      assert.equal(storeCredentials(file, imported, broken), "write-failed");
      assert.equal(readFileSync(file, "utf8"), content);
      assert.deepEqual(readdirSync(dir), ["browser-credentials.json"]);
    });
  }
});
