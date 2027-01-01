import assert from "node:assert/strict";
import { test } from "node:test";
import { createDokodClient, DokodRequestError } from "@dokod/sdk";

test("account skills list, detail, and delete without Cloud Computer scope", async () => {
  const calls = [];
  const skill = {
    id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    dir: "review",
    name: "Review",
    description: "Review pull requests",
    sha256: "b".repeat(64),
    sizeBytes: "128",
    enabled: true,
    createdAt: "2026-11-27T00:00:00Z",
    updatedAt: "2026-11-27T00:00:00Z",
  };
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      calls.push({ url, ...init });
      const method = init?.method ?? "GET";
      if (method === "PUT" && url.endsWith(`/v1/skills/${skill.id}/enabled`)) {
        const body = JSON.parse(init?.body ?? "{}");
        return Response.json({
          code: "OK",
          errmsg: "",
          data: { ...skill, enabled: Boolean(body.enabled) },
        });
      }
      if (method === "DELETE") {
        return Response.json({
          code: "OK",
          errmsg: "",
          data: { id: skill.id },
        });
      }
      if (url.endsWith(`/v1/skills/${skill.id}`)) {
        return Response.json({
          code: "OK",
          errmsg: "",
          data: { skill, content: "# Review", files: ["SKILL.md"] },
        });
      }
      return Response.json({
        code: "OK",
        errmsg: "",
        data: {
          skills: [skill],
          builtinSkills: [
            {
              key: "bug-fix",
              name: "bug-fix",
              description: "Investigate and fix bugs",
            },
          ],
        },
      });
    },
  });
  const signal = new AbortController().signal;
  const skills = await client.skill.list(signal);
  assert.equal(skills.length, 1);
  assert.equal(skills[0].dir, "review");
  assert.equal(skills[0].enabled, true);

  const all = await client.skill.listAll(signal);
  assert.equal(all.skills.length, 1);
  assert.equal(all.builtinSkills.length, 1);
  assert.equal(all.builtinSkills[0].key, "bug-fix");

  const detail = await client.skill.detail(skill.id, signal);
  assert.equal(detail.content, "# Review");
  assert.deepEqual(detail.files, ["SKILL.md"]);

  const disabled = await client.skill.setEnabled(skill.id, false, signal);
  assert.equal(disabled.id, skill.id);
  assert.equal(disabled.enabled, false);

  await client.skill.remove(skill.id, signal);

  assert.equal(calls[0].url, "https://dokod.example/v1/skills");
  assert.equal(calls[1].url, "https://dokod.example/v1/skills");
  assert.equal(
    calls[2].url,
    `https://dokod.example/v1/skills/${skill.id}`,
  );
  assert.equal(
    calls[3].url,
    `https://dokod.example/v1/skills/${skill.id}/enabled`,
  );
  assert.equal(calls[3].method, "PUT");
  assert.deepEqual(JSON.parse(calls[3].body), { enabled: false });
  assert.equal(
    calls[4].url,
    `https://dokod.example/v1/skills/${skill.id}`,
  );
  assert.equal(calls[4].method, "DELETE");
  assert(calls.every((call) => !call.url.includes("/computer/")));
});

test("account skills replace uploads archive and preserves skill id", async () => {
  const calls = [];
  const skillId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const newResourceId = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const replacedSkill = {
    id: skillId,
    dir: "review",
    name: "Review v2",
    description: "Updated",
    sha256: "c".repeat(64),
    sizeBytes: "256",
    enabled: true,
    createdAt: "2026-11-27T00:00:00Z",
    updatedAt: "2026-11-27T01:00:00Z",
  };
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    transferFetch: async (url, init) => {
      calls.push({ url: String(url), method: init?.method ?? "GET", body: init?.body });
      if (url === "https://upload.example/put") {
        return new Response(null, { status: 200 });
      }
      throw new Error(`unexpected transfer ${init?.method} ${url}`);
    },
    fetch: async (url, init) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body });
      if (url.endsWith("/v1/uploads") && init?.method === "POST") {
        return Response.json({
          code: "OK",
          errmsg: "",
          data: {
            id: "up-1",
            status: "pending",
            transfer: { mode: "single", partSizeBytes: "4", partCount: 1 },
            grant: { url: "https://upload.example/put", method: "PUT", headers: {} },
          },
        });
      }
      if (url.endsWith("/v1/uploads/up-1/complete")) {
        return Response.json({
          code: "OK",
          errmsg: "",
          data: {
            id: "up-1",
            status: "completed",
            transfer: { mode: "single", partSizeBytes: "4", partCount: 1 },
            resource: { id: newResourceId },
          },
        });
      }
      if (url.endsWith(`/v1/skills/${skillId}`) && init?.method === "PUT") {
        return Response.json({ code: "OK", errmsg: "", data: replacedSkill });
      }
      throw new Error(`unexpected call ${init?.method} ${url}`);
    },
  });
  const updated = await client.skill.replace(
    skillId,
    new Blob([new Uint8Array([80, 75, 5, 6])], { type: "application/zip" }),
    new AbortController().signal,
  );
  assert.equal(updated.id, skillId);
  assert.equal(updated.name, "Review v2");
  const putCall = calls.at(-1);
  assert.equal(putCall.url, `https://dokod.example/v1/skills/${skillId}`);
  assert.equal(putCall.method, "PUT");
  assert.deepEqual(JSON.parse(putCall.body), { resourceId: newResourceId });
  assert(calls.every((call) => !call.url.includes("/computer/")));
});

test("account skills preserve SKILL_ALREADY_EXISTS errors", async () => {
  const client = createDokodClient({
    fetch: async () =>
      Response.json({
        code: "SKILL_ALREADY_EXISTS",
        errmsg: "A skill with this directory name already exists",
        data: null,
      }),
  });
  await assert.rejects(
    client.skill.list(new AbortController().signal),
    (error) =>
      error instanceof DokodRequestError &&
      error.reason === "SKILL_ALREADY_EXISTS",
  );
});

test("the market lists Skills and installs one into the account", async () => {
  const calls = [];
  const listed = { id: "m-1", dir: "review", name: "Review", description: "Review pull requests" };
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      calls.push({ url, method: init?.method ?? "GET" });
      return Response.json({
        code: "OK",
        errmsg: "",
        data: url.endsWith("/install")
          ? { id: "s-1", dir: "review", name: "Review", enabled: true, marketSkillId: "m-1" }
          : { skills: [listed] },
      });
    },
  });
  const signal = new AbortController().signal;
  assert.deepEqual(await client.skill.listMarket(signal), [listed]);
  const installed = await client.skill.installFromMarket("m-1", signal);
  assert.equal(installed.id, "s-1");
  assert.equal(installed.marketSkillId, "m-1");
  assert.deepEqual(calls, [
    { url: "https://dokod.example/v1/skills/market", method: "GET" },
    { url: "https://dokod.example/v1/skills/market/m-1/install", method: "POST" },
  ]);
});
