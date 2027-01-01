import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AccountAuthError,
  canUseSameOriginOAuth,
  createAccountAuthClient,
  prepareOAuthAuthorization,
} from "@dokod/sdk/account-login";

describe("account web auth client", () => {
  it("fetches login methods and derives available OAuth & email channels", async () => {
    const calls = [];
    const client = createAccountAuthClient("233749", async (input, init) => {
      calls.push({ url: String(input), method: init?.method });
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            methods: ["email", "google", "github"],
            channelPolicyActive: true,
            turnstileSiteKey: "site-key-123",
            tencentCaptchaAppId: "",
            googleOneTapAvailable: true,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await client.fetchLoginMethods(new AbortController().signal);
    assert.deepEqual(calls, [
      { url: "/api/account/auth/v1/login-methods?appId=233749", method: "GET" },
    ]);
    // Apple is offered only when the channel policy allows it, like Google and GitHub.
    assert.deepEqual(result.oauthProviders, ["google", "github"]);
    assert.equal(result.emailLoginAvailable, true);
    assert.equal(result.turnstileSiteKey, "site-key-123");
  });

  it("defaults to google, github, apple, and email when channel policy is inactive", async () => {
    const client = createAccountAuthClient("233749", async () =>
      new Response(
        JSON.stringify({
          code: 0,
          data: {
            methods: [],
            channelPolicyActive: false,
            turnstileSiteKey: "site-key-456",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const result = await client.fetchLoginMethods(new AbortController().signal);
    assert.deepEqual(result.oauthProviders, ["google", "github", "apple"]);
    assert.equal(result.emailLoginAvailable, true);
  });

  it("surfaces AccountAuthError with reason and status on failure", async () => {
    const client = createAccountAuthClient("233749", async () =>
      new Response(
        JSON.stringify({
          code: 429,
          reason: "ACC_EMAIL_AUTH_CODE_COOLDOWN_ACTIVE",
          errmsg: "Too frequent",
          metadata: { retryAfterSeconds: "45" },
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      ),
    );

    await assert.rejects(
      () =>
        client.sendEmailVerificationCode(
          "user@dokod.ai",
          { kind: "turnstile", token: "tok" },
          new AbortController().signal,
        ),
      (err) => {
        assert.ok(err instanceof AccountAuthError);
        assert.equal(err.reason, "ACC_EMAIL_AUTH_CODE_COOLDOWN_ACTIVE");
        assert.equal(err.retryAfterSeconds, 45);
        return true;
      },
    );
  });

  it("rejects placeholder OAuth client IDs and prepares PKCE state for Google OAuth", async () => {
    const placeholderClient = createAccountAuthClient("233749", async () =>
      new Response(
        JSON.stringify({
          code: 0,
          data: {
            provider: "google",
            appId: "233749",
            clientId: "VALIDATION-PLACEHOLDER",
            authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
            scope: "openid email profile",
          },
        }),
        { status: 200 },
      ),
    );
    await assert.rejects(
      () => placeholderClient.fetchOAuthProviderConfig("google", new AbortController().signal),
      (err) => err instanceof AccountAuthError && err.reason === "OAUTH_UNAVAILABLE",
    );

    const prepared = await prepareOAuthAuthorization(
      {
        provider: "google",
        appId: "233749",
        clientId: "real-client-id",
        authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
        scope: "openid email profile",
        extraAuthorizeParams: { prompt: "select_account" },
      },
      "https://dokod.ai/workbench/",
      "https://dokod.ai",
    );
    const parsed = new URL(prepared.authorizeUrl);
    assert.equal(parsed.origin, "https://accounts.google.com");
    assert.equal(parsed.searchParams.get("client_id"), "real-client-id");
    assert.equal(parsed.searchParams.get("redirect_uri"), "https://dokod.ai/auth/login/callback");
    assert.equal(parsed.searchParams.get("code_challenge_method"), "S256");
    assert.equal(parsed.searchParams.get("prompt"), "select_account");
    assert.ok(prepared.record.codeVerifier && prepared.record.codeVerifier.length > 32);
    assert.equal(prepared.storageKey, `__ZK_NEXTOP_BROWSER_OAUTH__::${prepared.record.state}`);
  });

});
