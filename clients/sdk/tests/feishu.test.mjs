import assert from "node:assert/strict";
import test from "node:test";
import { createDokodClient, DokodRequestError, DokodClientError } from "@dokod/sdk";

const authorization = { connectionId: "existing-bot", status: "unauthorized", flowStatus: "pending", verificationUri: "https://accounts.feishu.cn/verify?user_code=public", expiresAt: "2026-11-16T10:00:00Z", intervalSeconds: 5, scopes: ["docx:document"], tenantScopes: ["im:message:send_as_bot"], missingScopes: [], actionUrl: "https://open.feishu.cn/page/scope-apply?clientID=cli_existing" };
test("Feishu resources reject untrusted authorization links and branch on business codes", async () => {
  const signal = new AbortController().signal;
  for (const uri of ["javascript:alert(1)", "https://attacker.invalid/oauth", "https://accounts.feishu.cn@attacker.invalid/oauth"]) {
    const client = createDokodClient({ fetch: async () => Response.json({ code: "OK", data: { ...authorization, verificationUri: uri }, errmsg: "" }) });
    await assert.rejects(client.channel.feishu.authorization("existing-bot", signal), error => error instanceof DokodClientError && error.kind === "INVALID_RESPONSE" && error.uncertain === false);
    await assert.rejects(client.channel.feishu.start("existing-bot", signal), error => error instanceof DokodClientError && error.kind === "INVALID_RESPONSE" && error.uncertain === true);
  }
  const client = createDokodClient({ fetch: async () => Response.json({ code: "FEISHU_RESOURCE_AUTHORIZATION_REQUIRED", data: null, errmsg: "approval required" }) });
  await assert.rejects(client.channel.feishu.start("existing-bot", signal), error => error instanceof DokodRequestError && error.reason === "FEISHU_RESOURCE_AUTHORIZATION_REQUIRED");
});

