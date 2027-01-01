import assert from "node:assert/strict";
import { test } from "node:test";
import { createDokodClient, decodeImagePreview } from "@dokod/sdk";

const signal = new AbortController().signal;

test("decodeImagePreview accepts valid URLs and silently ignores malformed ones", () => {
  const valid = decodeImagePreview({
    url: "https://media.dokod.ai/eyJ0ZXN0IjoxfQ==?Expires=1796860800&Signature=abc&Key-Pair-Id=K1",
    expiresAt: "2026-12-09T00:00:00Z",
    format: "IMAGE_FORMAT_WEBP",
    width: 1600,
    height: 1600,
    fit: "IMAGE_FIT_MODE_INSIDE",
  });
  assert.deepEqual(valid, {
    url: "https://media.dokod.ai/eyJ0ZXN0IjoxfQ==?Expires=1796860800&Signature=abc&Key-Pair-Id=K1",
    expiresAt: "2026-12-09T00:00:00Z",
    format: "webp",
    width: 1600,
    height: 1600,
    fit: "inside",
  });

  const loopback = decodeImagePreview({
    url: "http://127.0.0.1:8080/preview",
    format: "avif",
    width: 800,
    height: 600,
    fit: "cover",
    top: { url: "https://media.dokod.ai/top", fit: "IMAGE_FIT_MODE_COVER" },
  });
  assert.equal(loopback?.top?.url, "https://media.dokod.ai/top");
  assert.equal(loopback?.top?.fit, "cover");
  assert.equal(loopback?.url, "http://127.0.0.1:8080/preview");
  assert.equal(loopback?.format, "avif");
  assert.equal(loopback?.fit, "cover");

  for (const bad of [
    null,
    undefined,
    "https://media.dokod.ai/a",
    [],
    {},
    { url: "" },
    { url: "not-a-url" },
    { url: "javascript:alert(1)" },
    { url: "http://media.dokod.ai/insecure" },
    { url: "https://user:pass@media.dokod.ai/creds" },
  ]) {
    assert.equal(decodeImagePreview(bad), undefined);
  }
});

test("Drive preview and content decode optional ImagePreview and degrade safely on malformed preview", async () => {
  const validPreview = {
    url: "https://media.dokod.ai/eyJrZXkiOiJkcml2ZS9hLnBuZyJ9?Expires=1&Signature=s&Key-Pair-Id=K1",
    expiresAt: "2026-12-09T00:00:00Z",
    format: "IMAGE_FORMAT_WEBP",
    width: 1600,
    height: 1600,
    fit: "IMAGE_FIT_MODE_INSIDE",
  };
  let callIndex = 0;
  const responses = [
    {
      itemId: "item-1", driveId: "me", revisionId: "r1", contextVersion: "cv1",
      version: "1", name: "photo.png", path: "/photo.png", contentType: "image/png",
      sizeBytes: "1024", contentUrl: "https://objects.example/origin.png", accessMode: "read",
      preview: validPreview,
    },
    {
      url: "https://objects.example/origin.png",
      expiresAt: "2026-12-08T13:00:00Z",
      preview: { url: "javascript:alert(1)", format: "IMAGE_FORMAT_WEBP" },
    },
  ];
  const drive = createDokodClient({
    fetch: async () => Response.json({ code: "OK", data: responses[callIndex++], errmsg: "" }),
  }).drive;

  const previewSource = await drive.preview("item-1", signal);
  assert.equal(previewSource.url, "https://objects.example/origin.png");
  assert.equal(previewSource.preview?.url, validPreview.url);
  assert.equal(previewSource.preview?.format, "webp");

  const content = await drive.content(
    {
      id: "item-1", parentId: "", name: "photo.png", size: "1024",
      contentType: "image/png", previewable: true, version: "1",
      state: "active", trashedRootId: "", modifiedAt: "", createdAt: "",
      path: "/photo.png", kind: "file", contentSourceType: "resource",
    },
    true,
    signal,
  );
  assert.equal(content.url, "https://objects.example/origin.png");
  assert.equal(content.preview, undefined);
});

test("Thread attachment and Inbox assetContentURL decode valid preview and drop invalid preview", async () => {
  let step = 0;
  const payloads = [
    {
      id: "att-1", threadId: "thread-1", name: "shot.png", mimeType: "image/png", sizeBytes: "2048",
      downloadUrl: "https://objects.example/att-1",
      preview: {
        url: "https://media.dokod.ai/att1",
        expiresAt: "2026-12-09T00:00:00Z",
        format: "IMAGE_FORMAT_WEBP",
        width: 1600,
        height: 1600,
        fit: "IMAGE_FIT_MODE_INSIDE",
      },
    },
    {
      id: "att-2", threadId: "thread-1", name: "shot2.png", mimeType: "image/png", sizeBytes: "2048",
      downloadUrl: "https://objects.example/att-2",
      preview: { url: "http://evil.example/insecure" },
    },
    {
      url: "https://objects.example/inbox-1",
      expiresAt: "2026-12-08T13:00:00Z",
      preview: {
        url: "https://media.dokod.ai/inbox1",
        expiresAt: "2026-12-09T00:00:00Z",
        format: "IMAGE_FORMAT_JPEG",
        width: 1600,
        height: 1600,
        fit: "IMAGE_FIT_MODE_INSIDE",
      },
    },
    {
      url: "https://objects.example/inbox-2",
      expiresAt: "2026-12-08T13:00:00Z",
      preview: { url: "https://user:secret@media.dokod.ai/bad" },
    },
  ];
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async () => Response.json({ code: "OK", data: payloads[step++], errmsg: "" }),
  });

  const att1 = await client.thread.attachment("att-1", signal);
  assert.equal(att1.downloadUrl, "https://objects.example/att-1");
  assert.equal(att1.preview?.url, "https://media.dokod.ai/att1");
  assert.equal(att1.preview?.format, "webp");

  const att2 = await client.thread.attachment("att-2", signal);
  assert.equal(att2.downloadUrl, "https://objects.example/att-2");
  assert.equal(att2.preview, undefined);

  const inbox1 = await client.inbox.assetContentURL("item-1", "asset-1", "inline", signal);
  assert.equal(inbox1.url, "https://objects.example/inbox-1");
  assert.equal(inbox1.preview?.url, "https://media.dokod.ai/inbox1");
  assert.equal(inbox1.preview?.format, "jpeg");

  const inbox2 = await client.inbox.assetContentURL("item-1", "asset-2", "inline", signal);
  assert.equal(inbox2.url, "https://objects.example/inbox-2");
  assert.equal(inbox2.preview, undefined);
});
