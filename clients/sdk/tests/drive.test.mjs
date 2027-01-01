import assert from "node:assert/strict";
import { test } from "node:test";
import { createDokodClient, DokodClientError, DokodServerError } from "@dokod/sdk";

const signal = new AbortController().signal;
test("Drive reads a preview and its relative resources through one response envelope", async () => {
  const calls = [];
  const data = {
    itemId: "file", driveId: "me", revisionId: "r1", contextVersion: "42",
    version: "3", name: "report.html", path: "/report.html", sizeBytes: "90",
    contentUrl: "https://objects.example/report", accessMode: "read",
  };
  const drive = createDokodClient({ fetch: async (url, init) => {
    calls.push(new URL(url, "https://dokod.example"));
    assert.equal(init.redirect, "error");
    return Response.json({ code: "OK", data, errmsg: "" });
  } }).drive;
  const preview = await drive.preview("file/1", signal);
  assert.equal(preview.url, data.contentUrl);
  assert.equal(preview.version, "3");
  const reference = { sourceRevisionId: "r1", sourceContextVersion: "42", baseItemId: "file",
    baseRevisionId: "r1", baseContextVersion: "42", reference: "../a b.css" };
  assert.deepEqual(await drive.previewResource("file/1", reference, signal), preview);
  assert.equal(calls[0].pathname, "/v1/drives/previews/file%2F1");
  assert.equal(calls[1].pathname, calls[0].pathname + "/resources");
  assert.deepEqual(Object.fromEntries(calls[1].searchParams), reference);
});

test("Drive search omits blank query and sort, forwards kind/contentSourceType, and decodes folders and links", async () => {
  const calls = [];
  const drive = createDokodClient({
    fetch: async (url) => {
      calls.push(new URL(url, "https://dokod.example"));
      return Response.json({
        code: "OK",
        errmsg: "",
        data: {
          items: [
            {
              id: "0123456789abcdef0123456789abcde1",
              driveId: "p-alice",
              parentId: "root",
              name: "Docs",
              kind: "folder",
              contentSourceType: "",
              sizeBytes: "0",
              contentType: "",
              previewable: false,
              version: "1",
              state: "active",
              modifiedAt: "2026-11-12T00:00:00Z",
              createdAt: "2026-11-11T00:00:00Z",
              path: "/Docs",
            },
            {
              id: "0123456789abcdef0123456789abcde2",
              driveId: "p-alice",
              parentId: "0123456789abcdef0123456789abcde1",
              name: "Spec",
              kind: "file",
              contentSourceType: "link",
              sizeBytes: "0",
              contentType: "",
              previewable: false,
              version: "1",
              state: "active",
              modifiedAt: "2026-11-12T00:00:00Z",
              createdAt: "2026-11-11T00:00:00Z",
              path: "/Docs/Spec",
            },
          ],
          nextCursor: "",
        },
      });
    },
  }).drive;

  const page = await drive.search(
    { query: "   ", kind: "file", contentSourceType: "link" },
    signal,
  );
  assert.equal(calls[0].pathname, "/v1/drives/me/search");
  assert.deepEqual(Object.fromEntries(calls[0].searchParams), {
    pageSize: "40",
    kind: "file",
    contentSourceType: "link",
  });
  assert.equal(page.nextCursor, "");
  assert.equal(page.items[0].kind, "folder");
  assert.equal(page.items[0].contentSourceType, "");
  assert.equal(page.items[0].path, "/Docs");
  assert.equal(page.items[1].kind, "file");
  assert.equal(page.items[1].contentSourceType, "link");
  assert.equal(page.items[1].path, "/Docs/Spec");
});

test("Drive search surfaces DRIVE_REQUEST_MALFORMED and rejects malformed pages", async () => {
  const malformedErrDrive = createDokodClient({
    fetch: async () =>
      Response.json({
        code: "DRIVE_REQUEST_MALFORMED",
        errmsg: "Invalid query",
        data: {},
      }),
  }).drive;
  await assert.rejects(
    malformedErrDrive.search({ query: "x" }, signal),
    (error) => error instanceof DokodServerError && error.reason === "DRIVE_REQUEST_MALFORMED" && !error.uncertain && error.data && typeof error.data === "object",
  );

  const badPageDrive = createDokodClient({
    fetch: async () =>
      Response.json({
        code: "OK",
        errmsg: "",
        data: { items: "not-an-array" },
      }),
  }).drive;
  await assert.rejects(
    badPageDrive.search({ query: "x" }, signal),
    (error) => error instanceof DokodClientError && error.kind === "INVALID_RESPONSE",
  );
});
