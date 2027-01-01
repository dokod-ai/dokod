import assert from "node:assert/strict";
import test from "node:test";
import { createDokodClient } from "@dokod/sdk";

test("telegram managed bot config, start, and poll validate wire payloads", async () => {
  const calls = [];
  const pairingId = "pair-019b7a2c-record-id";
  // Real backend start token is 24 random bytes encoded as Base64URL (mixed case, '-' and '_').
  const startToken = "AbCdEf0123456789-_ZyXwVuTsRqPoNm";
  const client = createDokodClient({
    baseUrl: "https://dokod.test",
    fetch: async (url, init) => {
      calls.push({ url: String(url), method: init.method });
      if (String(url).endsWith("/v1/channels/telegram/managed")) {
        return Response.json({ code: "OK", data: { enabled: true }, errmsg: "" });
      }
      if (String(url).endsWith("/v1/channels/telegram/managed/pairings")) {
        return Response.json({
          code: "OK",
          data: {
            pairingId,
            startUrl: `https://t.me/DokodSetupBot?start=${startToken}`,
            status: "waiting",
            expiresAt: "2026-12-15T17:00:00Z",
            connectionId: "",
            botUsername: "",
            lastError: "",
          },
          errmsg: "",
        });
      }
      return Response.json({
        code: "OK",
        data: {
          pairingId,
          startUrl: "",
          status: "connected",
          expiresAt: "2026-12-15T17:00:00Z",
          connectionId: "conn-managed-1",
          botUsername: "alex_custom_bot",
          lastError: "",
        },
        errmsg: "",
      });
    },
  });
  const signal = new AbortController().signal;
  const cfg = await client.channel.telegram.managedConfig(signal);
  const started = await client.channel.telegram.startManaged(signal);
  const polled = await client.channel.telegram.getManaged(pairingId, signal);

  assert.deepEqual(calls, [
    { url: "https://dokod.test/v1/channels/telegram/managed", method: "GET" },
    { url: "https://dokod.test/v1/channels/telegram/managed/pairings", method: "POST" },
    { url: `https://dokod.test/v1/channels/telegram/managed/pairings/${pairingId}`, method: "GET" },
  ]);
  assert.equal(cfg.enabled, true);
  assert.equal(started.status, "waiting");
  assert.equal(started.startUrl, `https://t.me/DokodSetupBot?start=${startToken}`);
  assert.equal(polled.status, "connected");
  assert.equal(polled.connectionId, "conn-managed-1");
  assert.equal(polled.botUsername, "alex_custom_bot");
});

test("telegram managed bot rejects untrusted startUrl", async () => {
  const client = createDokodClient({
    baseUrl: "https://dokod.test",
    fetch: async () =>
      Response.json({
        code: "OK",
        data: {
          pairingId: "0123456789abcdef0123456789abcdef",
          startUrl: "https://evil.example/phish",
          status: "waiting",
          expiresAt: "2026-12-15T17:00:00Z",
        },
        errmsg: "",
      }),
  });
  await assert.rejects(
    () => client.channel.telegram.startManaged(new AbortController().signal),
    (err) => err?.kind === "INVALID_RESPONSE",
  );
});
