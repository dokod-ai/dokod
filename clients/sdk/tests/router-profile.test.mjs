import assert from "node:assert/strict";
import { test } from "node:test";
import { createDokodClient, DokodServerError } from "@dokod/sdk";

test("account router profile reads and saves unified execution profile", async () => {
  const calls = [];
  const signal = new AbortController().signal;
  let nextReply = {
    code: "OK",
    errmsg: "",
    data: {
      profile: {
        computerId: "computer-1",
        agentKey: "antigravity",
        modelSourceId: "src-1",
        model: "gemini-4-hydrogen",
        reasoningEffort: "medium",
        speed: "",
        compactThreshold: "200000",
      },
    },
  };
  const client = createDokodClient({
    fetch: async (url, init) => {
      calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return Response.json(nextReply);
    },
  });

  const got = await client.assistant.routerProfile.get(signal);
  assert.deepEqual(got, {
    profile: {
      computerId: "computer-1",
      agentKey: "antigravity",
      modelSourceId: "src-1",
      model: "gemini-4-hydrogen",
      reasoningEffort: "medium",
      speed: "",
      compactThreshold: "200000",
      backup: null,
    },
    profileState: "configured",
  });

  nextReply = {
    code: "OK",
    errmsg: "",
    data: {
      profile: {
        computerId: "computer-2",
        agentKey: "antigravity",
        modelSourceId: "src-2",
        model: "gemini-4-hydrogen",
        reasoningEffort: "medium",
      },
    },
  };
  const saved = await client.assistant.routerProfile.save(
    {
      computerId: "computer-2",
      agentKey: "antigravity",
      modelSourceId: "src-2",
      model: "gemini-4-hydrogen",
      reasoningEffort: "medium",
    },
    signal,
  );
  assert.equal(saved.profile?.compactThreshold, "0");
  assert.deepEqual(calls[0], { url: "/v1/assistant/router-profile", method: "GET", body: undefined });
  assert.deepEqual(calls[1], {
    url: "/v1/assistant/router-profile",
    method: "PUT",
    body: {
      computerId: "computer-2",
      agentKey: "antigravity",
      modelSourceId: "src-2",
      model: "gemini-4-hydrogen",
      reasoningEffort: "medium",
      speed: "",
      compactThreshold: "0",
    },
  });

  nextReply = { code: "INVALID_ARGUMENT", errmsg: "invalid", data: null };
  await assert.rejects(
    client.assistant.routerProfile.save(
      { computerId: "computer-2", agentKey: "antigravity", modelSourceId: "src-2", model: "gemini-4-hydrogen" },
      signal,
    ),
    (err) => err instanceof DokodServerError && err.reason === "INVALID_ARGUMENT",
  );
});

test("account router profile normalizes backup execution and forwards or omits it on save", async () => {
  const calls = [];
  const signal = new AbortController().signal;
  let nextReply = {
    code: "OK",
    errmsg: "",
    data: {
      profile: {
        computerId: "computer-1",
        agentKey: "codex",
        modelSourceId: "src-primary",
        model: "gpt-5.4",
        backup: {
          agentKey: "claude-code",
          modelSourceId: "src-backup",
          model: "claude-sonnet-4-6",
        },
      },
    },
  };
  const client = createDokodClient({
    fetch: async (url, init) => {
      calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return Response.json(nextReply);
    },
  });

  const got = await client.assistant.routerProfile.get(signal);
  // A backup saved without a computer stays distinguishable from one with its own.
  assert.deepEqual(got.profile?.backup, {
    computerId: "",
    agentKey: "claude-code",
    modelSourceId: "src-backup",
    model: "claude-sonnet-4-6",
    reasoningEffort: "",
    speed: "",
  });

  const backup = {
    computerId: "computer-2",
    agentKey: "claude-code",
    modelSourceId: "src-backup",
    model: "claude-sonnet-4-6",
    reasoningEffort: "high",
    speed: "fast",
  };
  nextReply = {
    code: "OK",
    errmsg: "",
    data: {
      profile: {
        computerId: "computer-1",
        agentKey: "codex",
        modelSourceId: "src-primary",
        model: "gpt-5.4",
        backup,
      },
    },
  };
  const savedWithBackup = await client.assistant.routerProfile.save(
    {
      computerId: "computer-1",
      agentKey: "codex",
      modelSourceId: "src-primary",
      model: "gpt-5.4",
      backup,
    },
    signal,
  );
  assert.deepEqual(savedWithBackup.profile?.backup, backup);
  assert.deepEqual(calls[1].body.backup, backup);

  nextReply = {
    code: "OK",
    errmsg: "",
    data: {
      profile: {
        computerId: "computer-1",
        agentKey: "codex",
        modelSourceId: "src-primary",
        model: "gpt-5.4",
        backup: { agentKey: "claude-code", modelSourceId: "", model: "claude-sonnet-4-6" },
      },
    },
  };
  const cleared = await client.assistant.routerProfile.save(
    {
      computerId: "computer-1",
      agentKey: "codex",
      modelSourceId: "src-primary",
      model: "gpt-5.4",
      backup: null,
    },
    signal,
  );
  assert.equal(cleared.profile?.backup, null);
  assert.equal("backup" in calls[2].body, false);
});

