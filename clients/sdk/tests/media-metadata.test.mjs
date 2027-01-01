import assert from "node:assert/strict";
import { test } from "node:test";
import { createDokodClient, decodeMediaMetadata } from "@dokod/sdk";

const signal = new AbortController().signal;

test("decodeMediaMetadata normalizes positive dimensions and string/number durationMs", () => {
  assert.deepEqual(
    decodeMediaMetadata({ width: 1920, height: 1080, durationMs: "12450" }),
    { width: 1920, height: 1080, durationMs: 12450 },
  );
  assert.deepEqual(
    decodeMediaMetadata({ width: 800, height: 600, durationMs: 0 }),
    { width: 800, height: 600 },
  );
  assert.deepEqual(
    decodeMediaMetadata({ width: 0, height: -10, durationMs: "0" }),
    {},
  );
  assert.deepEqual(
    decodeMediaMetadata({ width: "bad", height: NaN, durationMs: "12.5" }),
    {},
  );
});

test("Attachment, Drive, Inbox, and Upload preserve physical media dimensions separately from ImagePreview", async () => {
  const preview = {
    url: "https://media.dokod.ai/eyJrZXkiOiJhLnBuZyJ9?Expires=1&Signature=s&Key-Pair-Id=K1",
    expiresAt: "2026-12-09T00:00:00Z",
    format: "IMAGE_FORMAT_WEBP",
    width: 1600,
    height: 1600,
    fit: "IMAGE_FIT_MODE_INSIDE",
  };
  let step = 0;
  const responses = [
    // 1. Thread getAttachment (photo with physical 3024x4032 and 1600x1600 preview box)
    {
      id: "att-photo",
      threadId: "thread-1",
      name: "portrait.jpg",
      mimeType: "image/jpeg",
      sizeBytes: "4096",
      downloadUrl: "https://objects.example/portrait.jpg",
      expiresAt: "2026-12-16T00:00:00Z",
      width: 3024,
      height: 4032,
      durationMs: "0",
      preview,
    },
    // 2. Thread getAttachment (video with physical 1080x1920 + durationMs)
    {
      id: "att-video",
      threadId: "thread-1",
      name: "clip.mp4",
      mimeType: "video/mp4",
      sizeBytes: "102400",
      downloadUrl: "https://objects.example/clip.mp4",
      expiresAt: "",
      width: 1080,
      height: 1920,
      durationMs: "15250",
    },
    // 3. Drive preview
    {
      itemId: "item-1",
      driveId: "me",
      revisionId: "r1",
      contextVersion: "cv1",
      version: "1",
      name: "portrait.jpg",
      path: "/portrait.jpg",
      contentType: "image/jpeg",
      sizeBytes: "4096",
      contentUrl: "https://objects.example/portrait.jpg",
      expiresAt: "2026-12-09T00:00:00Z",
      accessMode: "read",
      width: 3024,
      height: 4032,
      preview,
    },
    // 4. Drive content URL (video)
    {
      url: "https://objects.example/clip.mp4",
      expiresAt: "2026-12-09T00:00:00Z",
      width: 1280,
      height: 720,
      durationMs: "8500",
    },
    // 5. Inbox assetContentURL (video)
    {
      url: "https://objects.example/inbox-clip.webm",
      expiresAt: "2026-12-09T00:00:00Z",
      width: 640,
      height: 360,
      durationMs: "4200",
    },
    // 6. Upload complete (resource with dimensions)
    {
      id: "up-1",
      consumer: "sessions",
      status: "completed",
      sizeBytes: "4096",
      contentType: "image/jpeg",
      sha256: "a".repeat(64),
      expiresAt: "2026-12-09T00:00:00Z",
      transfer: { mode: "single", partSizeBytes: "0", partCount: 1 },
      resource: {
        id: "up-1",
        sizeBytes: "4096",
        contentType: "image/jpeg",
        sha256: "a".repeat(64),
        width: 3024,
        height: 4032,
        durationMs: "0",
      },
    },
  ];
  const client = createDokodClient({
    fetch: async () => Response.json({ code: "OK", data: responses[step++], errmsg: "" }),
  });

  const photo = await client.thread.attachment("att-photo", signal);
  assert.equal(photo.expiresAt, "2026-12-16T00:00:00Z");
  assert.equal(photo.width, 3024);
  assert.equal(photo.height, 4032);
  assert.equal(photo.durationMs, undefined);
  assert.equal(photo.preview?.width, 1600);
  assert.equal(photo.preview?.height, 1600);

  const video = await client.thread.attachment("att-video", signal);
  assert.equal(video.expiresAt, undefined);
  assert.equal(video.width, 1080);
  assert.equal(video.height, 1920);
  assert.equal(video.durationMs, 15250);
  assert.equal(video.preview, undefined);

  const drivePreview = await client.drive.preview("item-1", signal);
  assert.equal(drivePreview.width, 3024);
  assert.equal(drivePreview.height, 4032);
  assert.equal(drivePreview.preview?.width, 1600);

  const driveContent = await client.drive.content(
    {
      id: "item-2",
      parentId: "",
      name: "clip.mp4",
      size: "102400",
      contentType: "video/mp4",
      previewable: true,
      version: "1",
      state: "active",
      trashedRootId: "",
      modifiedAt: "",
      createdAt: "",
      path: "/clip.mp4",
      kind: "file",
      contentSourceType: "resource",
    },
    true,
    signal,
  );
  assert.equal(driveContent.width, 1280);
  assert.equal(driveContent.height, 720);
  assert.equal(driveContent.durationMs, 8500);

  const inboxUrl = await client.inbox.assetContentURL("item-1", "asset-1", "inline", signal);
  assert.equal(inboxUrl.width, 640);
  assert.equal(inboxUrl.height, 360);
  assert.equal(inboxUrl.durationMs, 4200);

  const completed = await client.upload.complete("up-1", undefined, signal);
  assert.equal(completed.resource?.width, 3024);
  assert.equal(completed.resource?.height, 4032);
  assert.equal(completed.resource?.durationMs, undefined);
});

test("AutomationAttachment normalizes zero dimensions to undefined and DrivePreviewResource preserves dimensions", async () => {
  const preview = {
    url: "https://media.dokod.ai/eyJrZXkiOiJyZXMuanBnIn0=?Expires=1&Signature=s&Key-Pair-Id=K1",
    expiresAt: "2026-12-09T00:00:00Z",
    format: "IMAGE_FORMAT_WEBP",
    width: 1600,
    height: 1600,
    fit: "IMAGE_FIT_MODE_INSIDE",
  };
  let step = 0;
  const responses = [
    {
      id: "auto-1",
      title: "Media check",
      state: "active",
      revision: "1",
      prompt: "Check attachments",
      triggers: [{ id: "tr-1", type: "interval", every: 1, unit: "hour" }],
      attachments: [
        { resourceId: "res-img", name: "photo.png", kind: "image", mimeType: "image/png", sizeBytes: "2048", width: 1920, height: 1080 },
        { resourceId: "res-doc", name: "notes.txt", kind: "file", mimeType: "text/plain", sizeBytes: "128", width: 0, height: 0 },
      ],
    },
    {
      itemId: "item-rel",
      driveId: "me",
      name: "diagram.png",
      path: "/assets/diagram.png",
      contentType: "image/png",
      sizeBytes: "8192",
      revisionId: "rev-2",
      version: "2",
      contextVersion: "cv-2",
      sourceRevisionId: "rev-1",
      sourceContextVersion: "cv-1",
      contentUrl: "https://objects.example/diagram.png",
      expiresAt: "2026-12-09T00:00:00Z",
      width: 2400,
      height: 1200,
      durationMs: "0",
      preview,
    },
  ];
  const client = createDokodClient({
    fetch: async () => Response.json({ code: "OK", data: responses[step++], errmsg: "" }),
  });

  const auto = await client.automation.get("auto-1", signal);
  assert.equal(auto.attachments[0].width, 1920);
  assert.equal(auto.attachments[0].height, 1080);
  assert.equal("width" in auto.attachments[1], false);
  assert.equal("height" in auto.attachments[1], false);

  const resolvedRes = await client.drive.previewResource(
    "item-1",
    {
      sourceRevisionId: "rev-1",
      sourceContextVersion: "cv-1",
      baseItemId: "item-1",
      baseRevisionId: "rev-1",
      baseContextVersion: "cv-1",
      reference: "./assets/diagram.png",
    },
    signal,
  );
  assert.equal(resolvedRes.width, 2400);
  assert.equal(resolvedRes.height, 1200);
  assert.equal(resolvedRes.durationMs, undefined);
  assert.equal(resolvedRes.preview?.width, 1600);
});

test("batchResolveAttachments and runOutputs normalize Attachment expiresAt consistently", async () => {
  let step = 0;
  const responses = [
    {
      items: [
        {
          id: "att-1",
          attachment: {
            id: "att-1",
            threadId: "thread-1",
            name: "photo.jpg",
            mimeType: "image/jpeg",
            sizeBytes: "2048",
            downloadUrl: "https://objects.example/photo.jpg",
            expiresAt: "  2026-12-17T08:00:00Z  ",
            width: 800,
            height: 600,
          },
        },
        {
          id: "att-2",
          attachment: {
            id: "att-2",
            threadId: "thread-1",
            name: "blank.jpg",
            mimeType: "image/jpeg",
            sizeBytes: "512",
            downloadUrl: "https://objects.example/blank.jpg",
            expiresAt: "   ",
          },
        },
      ],
    },
    {
      delivered: true,
      files: [
        {
          workspacePath: "/workspace/report.pdf",
          attachment: {
            id: "att-3",
            threadId: "thread-1",
            name: "report.pdf",
            mimeType: "application/pdf",
            sizeBytes: "4096",
            downloadUrl: "",
            expiresAt: "2026-12-17T08:00:00Z",
          },
        },
      ],
    },
  ];
  const client = createDokodClient({
    fetch: async () => Response.json({ code: "OK", data: responses[step++], errmsg: "" }),
  });

  const batch = await client.thread.batchResolveAttachments(["att-1", "att-2"], signal);
  assert.equal(batch.length, 2);
  assert.equal(batch[0].attachment?.expiresAt, "2026-12-17T08:00:00Z");
  assert.equal("expiresAt" in (batch[1].attachment ?? {}), false);
  assert.equal(batch[1].attachment?.expiresAt, undefined);

  const outputs = await client.agentExecute.runOutputs("thread-1", "run-1", signal);
  assert.equal(outputs.files.length, 1);
  assert.equal("expiresAt" in outputs.files[0].attachment, false);
  assert.equal(outputs.files[0].attachment.expiresAt, undefined);
});

test("Thread only requests an attachment disposition on explicit download", async () => {
  const urls = [];
  const client = createDokodClient({
    fetch: async (input) => {
      urls.push(new URL(input, "https://app.example"));
      return Response.json({ code: "OK", errmsg: "", data: {
        id: "clip", name: "clip.mp4", mimeType: "video/mp4", downloadUrl: "https://objects.example/clip",
      } });
    },
  });
  await client.thread.attachment("clip", signal);
  await client.thread.attachment("clip", signal, { download: true });
  assert.equal(urls[0].search, "");
  assert.equal(urls[1].pathname, "/v1/threads/attachments/clip");
  assert.equal(urls[1].searchParams.get("download"), "true");
});
