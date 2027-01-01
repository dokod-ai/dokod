import assert from "node:assert/strict";
import test from "node:test";
import { accountSignInUrl, createAccountSessionFetch } from "@dokod/sdk/account-login";

test("device session transport binds credentials to the issuing dokod origin", async () => {
  let sent = 0;
  const send = createAccountSessionFetch("https://dokod.example", "example", async (_, init) => {
    sent++;
    assert.equal(init.headers.get("Cookie"), "session_id=example");
    assert.equal(init.headers.get("Accept"), "text/event-stream");
    assert.equal(init.redirect, "error");
    return new Response();
  });
  await send(new Request("https://dokod.example/test", { headers: { Accept: "text/event-stream" } }));
  assert.throws(() => send(new URL("https://storage.example/download")), /different origin/);
  assert.equal(sent, 1);
});

test("web login uses the dokod Account by default and roundtrips the return URL", () => {
  const destination = "https://dokod.ai/workbench/tasks?filter=mine#latest";
  const login = new URL(accountSignInUrl("https://dokod.ai/auth/login", destination));
  assert.equal(login.searchParams.get("redirect_uri"), destination);
  assert.equal(login.origin, "https://dokod.ai");
  assert.throws(() => accountSignInUrl("https://dokod.example/auth/login", destination));
});

test("web login accepts a deployment's own Account origin only when configured", () => {
  const destination = "https://dokod.example/workbench/";
  const login = new URL(accountSignInUrl("https://account.dokod.example/auth/login", destination, "https://account.dokod.example"));
  assert.equal(login.origin, "https://account.dokod.example");
  assert.equal(login.searchParams.get("redirect_uri"), destination);
  assert.throws(() => accountSignInUrl("https://account.dokod.example/auth/login", destination));
});
