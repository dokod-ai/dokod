import assert from "node:assert/strict";
import { createCipheriv } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";

import { browserProfiles, chromiumDerivedKey } from "./chromium.ts";
import { importIntoCloudTab, websiteSources } from "./site.ts";

type Row = readonly [domain: string, name: string, lastUsed: number];

function macWith(t: TestContext, profiles: Record<string, readonly Row[]>): string {
  const home = mkdtempSync(join(tmpdir(), "dokod-site-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  for (const [profile, rows] of Object.entries(profiles)) {
    const dir = join(home, "Library", "Application Support", profile);
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(join(dir, "Cookies"));
    db.exec("CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, last_access_utc INTEGER)");
    const insert = db.prepare("INSERT INTO cookies VALUES (?, ?, '', ?, '/', 0, 1, 1, 1, ?)");
    for (const [domain, name, lastUsed] of rows) {
      const cipher = createCipheriv("aes-128-cbc", chromiumDerivedKey("secret"), Buffer.alloc(16, 0x20));
      insert.run(domain, name, Buffer.concat([Buffer.from("v10"), cipher.update(`value of ${name}`), cipher.final()]), lastUsed);
    }
    db.close();
  }
  return home;
}

test("finds the profiles that used the website, the last one first, and how far the website reaches", (t) => {
  const home = macWith(t, {
    "Google/Chrome/Default": [[".example.com", "old", 1], [".other.com", "other", 9]],
    "Google/Chrome/Profile 1": [["login.example.com", "sso", 5], [".example.com", "new", 3]],
    "Microsoft Edge/Default": [["app.example.com", "edge", 4], ["me.shared.co.uk", "mine", 1], ["you.shared.co.uk", "yours", 1]],
  });
  const found = websiteSources("https://app.example.com/inbox?id=1", home);
  assert.deepEqual(found.map(({ profile }) => profile.id), ["chrome/Profile 1", "edge/Default", "chrome/Default"]);
  assert.deepEqual(found.map(({ site }) => site), ["example.com", "app.example.com", "example.com"]);
  assert.equal(websiteSources("https://me.shared.co.uk/", home)[0]?.site, "me.shared.co.uk", "without a cookie for all subdomains it is only this host");
  for (const url of ["https://notexample.com/", "https://nothing.test/", "http://localhost:5173/", "about:blank", ""]) {
    assert.deepEqual(websiteSources(url, home), [], url);
  }
});

test("lists profiles by the names people gave them, the last used first", (t) => {
  const home = macWith(t, { "Google/Chrome/Default": [], "Google/Chrome/Profile 1": [], "Google/Chrome/Profile 2": [], "Google/Chrome/Profile 3": [], "Microsoft Edge/Default": [] });
  const localState = (browser: string, text: string) => writeFileSync(join(home, "Library", "Application Support", browser, "Local State"), text);
  localState("Google/Chrome", JSON.stringify({
    profile: { last_used: "Profile 1", info_cache: { Default: { name: "Work" }, "Profile 1": { name: "Private" }, "Profile 2": { name: "Work" }, "Profile 3": { name: " " }, "Profile 9": { name: "Deleted" } } },
  }));
  localState("Microsoft Edge", "not JSON");
  assert.deepEqual(browserProfiles(home).map(({ id, name }) => [id, name]), [
    ["chrome/Profile 1", "Private"], ["chrome/Default", "Work (Default)"], ["chrome/Profile 2", "Work (Profile 2)"], ["chrome/Profile 3", "Profile 3"],
    ["edge/Default", "Default"],
  ]);
});

test("sends the cloud Browser the cookies of the website and no others", async (t) => {
  const home = macWith(t, {
    "Google/Chrome/Default": [[".example.com", "all", 2], ["login.example.com", "sso", 2], [".bank.com", "bank", 9], ["badexample.com", "lookalike", 9]],
  });
  const requests: { url: string; body: { cookies: Record<string, unknown>[] } }[] = [];
  let code = "OK";
  const send = (secret: string | null, url = "https://app.example.com/") => importIntoCloudTab({
    requestId: "ask/1",
    source: websiteSources(url, home)[0],
    readSecret: async (service) => (assert.equal(service, "Chrome Safe Storage"), secret),
    dokod: {
      getSession: async () => ({ dokodOrigin: "https://dokod.test", sessionId: "s" }),
      fetch: (async (input: URL, init: RequestInit) => {
        requests.push({ url: input.href, body: JSON.parse(init.body as string) });
        return Response.json({ code, data: {} });
      }) as typeof fetch,
    },
  });
  assert.deepEqual(await send("secret"), { ok: true, cookies: 2 });
  assert.equal(requests[0]!.url, "https://dokod.test/v1/browser/sign-in-requests/ask%2F1/cookies");
  assert.deepEqual(requests[0]!.body.cookies, [
    { name: "all", value: "value of all", domain: ".example.com", path: "/", expiresUnix: 0, secure: true, httpOnly: true, sameSite: "Lax" },
    { name: "sso", value: "value of sso", domain: "login.example.com", path: "/", expiresUnix: 0, secure: true, httpOnly: true, sameSite: "Lax" },
  ]);
  assert.deepEqual(await send(null), { ok: false, code: "keychain-unavailable" });
  assert.deepEqual(await send("secret", "https://nothing.test/"), { ok: false, code: "source-missing" });
  assert.equal(requests.length, 1, "nothing leaves this Mac without cookies to send");
  code = "BROWSER_NOT_RUNNING";
  assert.deepEqual(await send("secret"), { ok: false, code: "upload-failed" });
});
