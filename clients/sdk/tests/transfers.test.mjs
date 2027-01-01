import assert from "node:assert/strict";
import test from "node:test";
import { downloadFileContent, transferUploadParts, uploadSignedPart } from "@dokod/sdk/transfers";

test("signed transfers use only grant headers and stream downloads to the caller", async () => {
  const url = "https://storage.example/file?signature=test";
  const blob = new Blob(["file bytes"]);
  const signal = new AbortController().signal;
  const calls = [];
  const fetch = async (input, init) => {
    assert.equal(input, url);
    assert.equal(init.credentials, "omit");
    assert.equal(init.signal, signal);
    calls.push(init);
    return new Response(blob);
  };
  await uploadSignedPart({ method: "PUT", url, headers: { "X-Part": "1" } }, blob, signal, { fetch });
  assert.deepEqual(calls[0].headers, { "X-Part": "1" });
  assert.equal(calls[0].redirect, "error");
  assert.equal(calls[0].body, blob);
  const response = await downloadFileContent(url, { signal, redirect: "error", fetch });
  assert.equal(calls[1].headers, undefined);
  assert.equal(calls[1].referrerPolicy, "no-referrer");
  assert.equal(await response.text(), "file bytes");
});

test("invalid grants and canceled uploads do not send the body", async () => {
  const blob = new Blob();
  const controller = new AbortController();
  const options = { fetch: () => assert.fail("unexpected upload") };
  for (const grant of [undefined, { url: "invalid", method: "PUT" }, { url: "file:/tmp/input", method: "PUT" }]) {
    await assert.rejects(uploadSignedPart(grant, blob, controller.signal, options), { kind: "INVALID_RESPONSE" });
  }
  controller.abort();
  await assert.rejects(uploadSignedPart(undefined, blob, controller.signal, options), { name: "AbortError" });
});

test("browser upload reports bytes and cancels the active transfer", async (t) => {
  let xhr;
  class UploadRequest {
    upload = {};
    constructor() { xhr = this; }
    open(method, url) { assert.equal(method, "PUT"); assert.equal(url, grant.url); }
    setRequestHeader() {}
    send() {}
    abort() { this.onabort(); this.onloadend(); }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, "XMLHttpRequest");
  Object.defineProperty(globalThis, "XMLHttpRequest", { configurable: true, value: UploadRequest });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "XMLHttpRequest", original);
    else delete globalThis.XMLHttpRequest;
  });
  const grant = { url: "https://storage.example/input", method: "PUT", headers: {} };
  const controller = new AbortController();
  const progress = [];
  const result = uploadSignedPart(grant, new Blob(["bytes"]), controller.signal, {
    onProgress: bytes => progress.push(bytes),
  });
  xhr.upload.onprogress({ loaded: 3 });
  assert.deepEqual(progress, [3]);
  assert.equal(xhr.withCredentials, false);
  const reason = new Error("user canceled");
  controller.abort(reason);
  await assert.rejects(result, error => error === reason);
});

test("downloadFileContent retries once on transient network or 503 failure", async () => {
  const url = "https://cdn.example/sessions/files/abc";
  let networkAttempts = 0;
  const netResp = await downloadFileContent(url, {
    retryDelayMs: 0,
    fetch: async () => {
      networkAttempts++;
      if (networkAttempts === 1) throw new TypeError("ERR_CONNECTION_CLOSED");
      return new Response("recovered");
    },
  });
  assert.equal(networkAttempts, 2);
  assert.equal(await netResp.text(), "recovered");

  for (const status of [502, 503, 504]) {
    let statusAttempts = 0;
    let bodyCanceled = false;
    const statusResp = await downloadFileContent(url, {
      retryDelayMs: 0,
      fetch: async () => {
        statusAttempts++;
        if (statusAttempts === 1) {
          return {
            status,
            type: "basic",
            body: {
              cancel: async () => {
                bodyCanceled = true;
              },
            },
          };
        }
        return new Response(`ok-after-${status}`, { status: 200 });
      },
    });
    assert.equal(statusAttempts, 2);
    assert.equal(bodyCanceled, true);
    assert.equal(await statusResp.text(), `ok-after-${status}`);
  }
});

test("downloadFileContent does not retry 4xx, respects retry=false, and aborts during backoff", async () => {
  const url = "https://cdn.example/sessions/files/abc";
  let forbiddenAttempts = 0;
  const forbidden = await downloadFileContent(url, {
    retryDelayMs: 0,
    fetch: async () => {
      forbiddenAttempts++;
      return new Response("forbidden", { status: 403 });
    },
  });
  assert.equal(forbiddenAttempts, 1);
  assert.equal(forbidden.status, 403);

  let redirectAttempts = 0;
  let redirectBodyCanceled = false;
  await assert.rejects(
    downloadFileContent(url, {
      redirect: "error",
      retryDelayMs: 0,
      fetch: async (_input, init) => {
        redirectAttempts++;
        assert.equal(init.redirect, "manual");
        return {
          status: 302,
          type: "basic",
          body: {
            cancel: async () => {
              redirectBodyCanceled = true;
            },
          },
        };
      },
    }),
    { kind: "INVALID_RESPONSE", status: 302 },
  );
  assert.equal(redirectAttempts, 1);
  assert.equal(redirectBodyCanceled, true);

  let opaqueRedirectAttempts = 0;
  await assert.rejects(
    downloadFileContent(url, {
      redirect: "error",
      retryDelayMs: 0,
      fetch: async () => {
        opaqueRedirectAttempts++;
        return { status: 0, type: "opaqueredirect", body: null };
      },
    }),
    { kind: "INVALID_RESPONSE", status: 0 },
  );
  assert.equal(opaqueRedirectAttempts, 1);

  let noRetryAttempts = 0;
  await assert.rejects(
    downloadFileContent(url, {
      retry: false,
      fetch: async () => {
        noRetryAttempts++;
        throw new TypeError("ERR_CONNECTION_CLOSED");
      },
    }),
    { kind: "NETWORK_UNCONFIRMED" },
  );
  assert.equal(noRetryAttempts, 1);

  let persistentAttempts = 0;
  await assert.rejects(
    downloadFileContent(url, {
      retryDelayMs: 0,
      fetch: async () => {
        persistentAttempts++;
        throw new TypeError("ERR_CONNECTION_CLOSED");
      },
    }),
    { kind: "NETWORK_UNCONFIRMED" },
  );
  assert.equal(persistentAttempts, 2);

  const controller = new AbortController();
  let abortedAttempts = 0;
  const pending = downloadFileContent(url, {
    signal: controller.signal,
    retryDelayMs: 5000,
    fetch: async () => {
      abortedAttempts++;
      queueMicrotask(() => controller.abort(new Error("canceled")));
      throw new TypeError("ERR_CONNECTION_CLOSED");
    },
  });
  await assert.rejects(pending, { message: "canceled" });
  assert.equal(abortedAttempts, 1);

  const statusAbortController = new AbortController();
  let statusAbortedAttempts = 0;
  const pendingStatus = downloadFileContent(url, {
    signal: statusAbortController.signal,
    retryDelayMs: 5000,
    fetch: async () => {
      statusAbortedAttempts++;
      queueMicrotask(() => statusAbortController.abort(new Error("status-canceled")));
      return new Response("unavailable", { status: 503 });
    },
  });
  await assert.rejects(pendingStatus, { message: "status-canceled" });
  assert.equal(statusAbortedAttempts, 1);
});

function partFile(partCount, partSize) {
  const bytes = new Uint8Array(partCount * partSize);
  for (let i = 0; i < partCount; i++) {
    bytes.fill((i + 1) & 0xff, i * partSize, (i + 1) * partSize);
  }
  return new Blob([bytes]);
}

function trackingHasher() {
  const hashed = [];
  return {
    hashed,
    createHasher: async () => {
      const seen = [];
      return {
        async hashPart(blob, signal) {
          signal.throwIfAborted();
          const marker = new Uint8Array(await blob.arrayBuffer())[0] ?? 0;
          seen.push(marker);
          hashed.push(marker);
          return `sha-${marker}`;
        },
        digest: () => `whole:${seen.join(",")}`,
      };
    },
  };
}

const partGrant = (partNumber) => ({
  partNumber,
  method: "PUT",
  url: `https://storage.example/part/${partNumber}`,
  headers: {},
});

test("transferUploadParts batches up to 32 grants, hashes in order, and respects existing parts", async () => {
  const batches = [];
  const hasher = trackingHasher();
  const digest = await transferUploadParts({
    file: partFile(70, 8),
    mode: "multipart",
    partSize: 8,
    partCount: 70,
    getGrants: async (parts) => {
      batches.push(parts.map((p) => p.partNumber));
      return parts.map((p) => partGrant(p.partNumber));
    },
    putPart: async (_grant, blob, _signal, onProgress) => onProgress(blob.size),
    createHasher: hasher.createHasher,
    signal: new AbortController().signal,
  });
  assert.deepEqual(batches.map((b) => b.length), [32, 32, 6]);
  assert.deepEqual(batches.flat(), Array.from({ length: 70 }, (_, i) => i + 1));
  assert.equal(digest, `whole:${Array.from({ length: 70 }, (_, i) => i + 1).join(",")}`);

  // Resume skips existing parts in grants/PUT while still hashing every part in order.
  const resumeHasher = trackingHasher();
  const resumeGrants = [];
  const resumePuts = [];
  const progress = [];
  const resumeDigest = await transferUploadParts({
    file: partFile(4, 10),
    mode: "multipart",
    partSize: 10,
    partCount: 4,
    getExistingParts: async () => [1, 3],
    getGrants: async (parts) => {
      resumeGrants.push(parts.map((p) => p.partNumber));
      return parts.map((p) => partGrant(p.partNumber));
    },
    putPart: async (grant, blob, _signal, onProgress) => {
      resumePuts.push(grant.partNumber);
      onProgress(blob.size);
    },
    createHasher: resumeHasher.createHasher,
    signal: new AbortController().signal,
    onProgress: (p) => progress.push(p),
  });
  assert.deepEqual(resumeHasher.hashed, [1, 2, 3, 4]);
  assert.equal(resumeDigest, "whole:1,2,3,4");
  assert.deepEqual(resumeGrants, [[2, 4]]);
  assert.deepEqual(resumePuts.sort((a, b) => a - b), [2, 4]);
  assert.deepEqual(progress, [25, 50, 75, 100]);

  // All parts already uploaded: 0 grants and 0 PUTs while still computing whole digest.
  const allDoneHasher = trackingHasher();
  const allDoneDigest = await transferUploadParts({
    file: partFile(3, 10),
    mode: "multipart",
    partSize: 10,
    partCount: 3,
    getExistingParts: async () => [1, 2, 3],
    getGrants: async () => assert.fail("grants should be skipped when all parts exist"),
    putPart: async () => assert.fail("putPart should be skipped when all parts exist"),
    createHasher: allDoneHasher.createHasher,
    signal: new AbortController().signal,
  });
  assert.equal(allDoneDigest, "whole:1,2,3");
});

test("transferUploadParts caps concurrent PUTs at 4, reports monotonic progress, and aborts siblings on failure", async () => {
  let inFlight = 0;
  let maxConcurrent = 0;
  let startedCount = 0;
  const gates = new Map();
  const fourStarted = Promise.withResolvers();
  const progress = [];

  const upload = transferUploadParts({
    file: partFile(6, 100),
    mode: "multipart",
    partSize: 100,
    partCount: 6,
    getGrants: async (parts) => parts.map((p) => partGrant(p.partNumber)),
    putPart: async (grant, blob, _signal, onProgress) => {
      startedCount++;
      inFlight++;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      const gate = Promise.withResolvers();
      gates.set(grant.partNumber, { onProgress, resolve: gate.resolve });
      if (startedCount === 4) fourStarted.resolve();
      await gate.promise;
      onProgress(blob.size);
      inFlight--;
    },
    createHasher: trackingHasher().createHasher,
    signal: new AbortController().signal,
    onProgress: (p) => progress.push(p),
  });

  await fourStarted.promise;
  await new Promise((r) => setImmediate(r));
  assert.equal(inFlight, 4);
  gates.get(1).onProgress(50);
  gates.get(2).onProgress(150); // clamped to 100
  const part2 = gates.get(2);
  gates.delete(2);
  part2.resolve();
  await new Promise((r) => setImmediate(r));
  while (startedCount < 6 || inFlight > 0) {
    for (const [k, v] of [...gates.entries()]) {
      gates.delete(k);
      v.resolve();
    }
    await new Promise((r) => setImmediate(r));
  }
  await upload;
  assert.equal(maxConcurrent, 4);
  assert.equal(progress.at(-1), 100);
  for (let i = 1; i < progress.length; i++) assert.ok(progress[i] > progress[i - 1]);

  // Failure in one part aborts remaining in-flight siblings in the batch.
  const aborted = [];
  let failPart2;
  const batchReady = Promise.withResolvers();
  const started = [];
  const failing = transferUploadParts({
    file: partFile(5, 10),
    mode: "multipart",
    partSize: 10,
    partCount: 5,
    getGrants: async (parts) => parts.map((p) => partGrant(p.partNumber)),
    putPart: (grant, _blob, signal) => new Promise((_resolve, reject) => {
      started.push(grant.partNumber);
      if (started.length === 4) batchReady.resolve();
      if (grant.partNumber === 2) {
        failPart2 = reject;
        return;
      }
      signal.addEventListener("abort", () => {
        aborted.push(grant.partNumber);
        reject(new DOMException("Aborted", "AbortError"));
      }, { once: true });
    }),
    createHasher: trackingHasher().createHasher,
    signal: new AbortController().signal,
  });
  await batchReady.promise;
  failPart2(new Error("part 2 failed"));
  await assert.rejects(failing, { message: "part 2 failed" });
  assert.deepEqual(started, [1, 2, 3, 4]);
  assert.deepEqual(aborted.sort((a, b) => a - b), [1, 3, 4]);
});

test("transferUploadParts validates transfer plan before RPCs and handles single-part edge cases", async () => {
  let called = false;
  await assert.rejects(
    transferUploadParts({
      file: partFile(2, 10),
      mode: "multipart",
      partSize: 10,
      partCount: 3,
      getExistingParts: async () => { called = true; return []; },
      getGrants: async () => { called = true; return []; },
      signal: new AbortController().signal,
    }),
    { kind: "INVALID_RESPONSE" },
  );
  assert.equal(called, false);

  await assert.rejects(
    transferUploadParts({
      file: partFile(2, 10),
      mode: "multipart",
      partSize: 10,
      partCount: 2,
      getGrants: async () => [partGrant(1)],
      putPart: async () => assert.fail("putPart must not run when grant is missing"),
      createHasher: trackingHasher().createHasher,
      signal: new AbortController().signal,
    }),
    { kind: "INVALID_RESPONSE" },
  );

  // Single-part fallback fetches grant when omitted and reports 100% for empty files.
  const emptyProgress = [];
  let grantCalls = 0;
  const sha = await transferUploadParts({
    file: new Blob([]),
    mode: "single",
    partCount: 1,
    getGrants: async (parts) => {
      grantCalls++;
      assert.deepEqual(parts, []);
      return [partGrant(0)];
    },
    putPart: async () => {},
    signal: new AbortController().signal,
    onProgress: (p) => emptyProgress.push(p),
  });
  assert.equal(sha, "");
  assert.equal(grantCalls, 1);
  assert.deepEqual(emptyProgress, [100]);
});
