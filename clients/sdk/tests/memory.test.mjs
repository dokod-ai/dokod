import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createDokodClient,
  DokodRequestError,
  DokodClientError,
  MEMORY_USER_PROFILE_PATH,
  MEMORY_USER_GENERAL_PATH,
  MEMORY_USER_DENOISE_PATH,
  MEMORY_USER_FILES,
} from "@dokod/sdk";

const signal = () => new AbortController().signal;

test("memory client covers listFiles, readFiles, writeFiles, and deleteFile", async () => {
  assert.equal(MEMORY_USER_PROFILE_PATH, "user/profile.md");
  assert.equal(MEMORY_USER_GENERAL_PATH, "user/general.md");
  assert.equal(MEMORY_USER_DENOISE_PATH, "user/denoise.md");
  assert.deepEqual(MEMORY_USER_FILES, [
    "user/profile.md",
    "user/general.md",
    "user/denoise.md",
  ]);

  const calls = [];
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body });
      if (url.includes("/v1/memories/files") && method === "GET") {
        return Response.json({
          code: "OK",
          errmsg: "",
          data: {
            revision: "3",
            files: [
              { path: "user/profile.md", sha256: "abc123", size: 22 },
            ],
            updatedAt: "2026-12-07T10:00:00Z",
          },
        });
      }
      if (url.includes("/v1/memories/file?") && method === "GET") {
        return Response.json({
          code: "OK",
          errmsg: "",
          data: {
            revision: "3",
            files: [
              { path: "user/profile.md", content: "Prefer concise replies.\n", size: 24, sha256: "abc123" },
            ],
            updatedAt: "2026-12-07T10:00:00Z",
          },
        });
      }
      if (url.endsWith("/v1/memories/file") && method === "PUT") {
        return Response.json({
          code: "OK",
          errmsg: "",
          data: {
            revision: "4",
            changedPaths: ["user/profile.md"],
            updatedAt: "2026-12-07T10:05:00Z",
            files: [{ path: "user/profile.md", sha256: "def456", size: 15 }],
          },
        });
      }
      if (url.includes("/v1/memories/file?") && method === "DELETE") {
        return Response.json({
          code: "OK",
          errmsg: "",
          data: {
            revision: "5",
            changedPaths: ["services/gmail.md"],
            updatedAt: "2026-12-07T10:06:00Z",
          },
        });
      }
      throw new Error(`unexpected request ${method} ${url}`);
    },
  });

  const listed = await client.memory.listFiles({ prefix: "user/" }, signal());
  assert.equal(listed.revision, 3);
  assert.equal(listed.files.length, 1);
  assert.equal(listed.files[0].path, "user/profile.md");
  assert(calls.at(-1).url.endsWith("/v1/memories/files?prefix=user%2F"));

  const read = await client.memory.readFiles(["user/profile.md", "user/persona.md"], signal());
  assert.equal(read.revision, 3);
  assert.equal(read.files[0].content, "Prefer concise replies.\n");
  assert.equal(read.files[0].sha256, "abc123");
  assert(calls.at(-1).url.includes("/v1/memories/file?"));
  assert(calls.at(-1).url.includes("paths=user%2Fprofile.md"));
  assert(calls.at(-1).url.includes("paths=user%2Fpersona.md"));

  const written = await client.memory.writeFiles(
    {
      files: [{ path: "user/profile.md", content: "Updated profile", expectedSha256: "abc123" }],
    },
    signal(),
  );
  assert.equal(written.revision, 4);
  assert.deepEqual(written.changedPaths, ["user/profile.md"]);
  assert.deepEqual(written.files, [{ path: "user/profile.md", sha256: "def456", size: 15 }]);
  assert.deepEqual(JSON.parse(calls.at(-1).body), {
    files: [{ path: "user/profile.md", content: "Updated profile", expectedSha256: "abc123" }],
  });

  const deleted = await client.memory.deleteFile(
    { path: "services/gmail.md", expectedSha256: "fff000", purgeHistory: true },
    signal(),
  );
  assert.equal(deleted.revision, 5);
  assert.deepEqual(deleted.changedPaths, ["services/gmail.md"]);
  assert.deepEqual(deleted.files, []);
  assert(calls.at(-1).url.includes("path=services%2Fgmail.md"));
  assert(calls.at(-1).url.includes("expectedSha256=fff000"));
  assert(calls.at(-1).url.includes("purgeHistory=true"));

  // Never hits sandbox or Cloud Computer paths
  assert(calls.every((c) => !c.url.includes("/computer/")));
});

test("memory client preserves error codes and rejects malformed responses", async () => {
  const conflictClient = createDokodClient({
    fetch: async () =>
      Response.json({
        code: "MEMORY_VERSION_CONFLICT",
        errmsg: "version conflict",
        data: null,
      }),
  });
  await assert.rejects(
    conflictClient.memory.writeFiles(
      {
        files: [{ path: "user/profile.md", content: "hi", expectedSha256: "" }],
      },
      signal(),
    ),
    (err) => err instanceof DokodRequestError && err.reason === "MEMORY_VERSION_CONFLICT",
  );

  const malformedClient = createDokodClient({
    fetch: async () =>
      Response.json({
        code: "OK",
        errmsg: "",
        data: { revision: "not-a-number", files: [] },
      }),
  });
  await assert.rejects(
    malformedClient.memory.readFiles(["user/profile.md"], signal()),
    (err) => err instanceof DokodClientError && err.kind === "INVALID_RESPONSE",
  );
});

test("memory client readFiles passes includeManifest and parses manifestFiles", async () => {
  const urls = [];
  let replyData = {
    revision: "7",
    files: [{ path: "user/profile.md", content: "hello", size: 5, sha256: "aaa" }],
    manifestFiles: [
      { path: "services/github.md", sha256: "bbb", size: 12 },
      { path: "user/profile.md", sha256: "aaa", size: 5 },
    ],
    updatedAt: "2026-12-16T00:00:00Z",
  };
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url) => {
      urls.push(url);
      return Response.json({ code: "OK", errmsg: "", data: replyData });
    },
  });

  const snap = await client.memory.readFiles(
    ["user/profile.md", "user/persona.md"],
    signal(),
    { includeManifest: true },
  );
  assert(urls[0].includes("includeManifest=true"));
  assert.equal(snap.files.length, 1);
  assert.deepEqual(snap.manifestFiles, [
    { path: "services/github.md", sha256: "bbb", size: 12 },
    { path: "user/profile.md", sha256: "aaa", size: 5 },
  ]);

  // Empty brand-new account omits manifestFiles on wire; SDK still returns [] when requested.
  replyData = { revision: "0", files: [], updatedAt: "" };
  const empty = await client.memory.readFiles(
    ["user/profile.md"],
    signal(),
    { includeManifest: true },
  );
  assert.deepEqual(empty.manifestFiles, []);
});
