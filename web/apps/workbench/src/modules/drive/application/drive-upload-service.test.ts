import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { subscribe } from "valtio/vanilla";
import type { UploadGrant } from "@dokod/sdk";
import type { TransferPort, UploadApi, UploadRecord } from "../ports/upload";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');}";
const TOAST_STUB_URL =
  "data:text/javascript,export const toast={success(){},error(){},info(){},warning(){}};";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: TOAST_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const { DokodServerError } = await import("@dokod/sdk");
const { DriveUploadService } = await import("./drive-upload-service.ts");
const { DriveViewError } = await import("../domain/models.ts");

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeFile(partCount: number, partSize: number, name = "large.bin"): File {
  const bytes = new Uint8Array(partCount * partSize);
  for (let p = 0; p < partCount; p++) {
    bytes.fill((p + 1) & 0xff, p * partSize, (p + 1) * partSize);
  }
  return new File([bytes], name, { type: "application/octet-stream" });
}

function makeUploadRecord(partCount: number, partSize: number, overrides: Partial<UploadRecord> = {}): UploadRecord {
  return {
    id: "up-1",
    status: "pending",
    mode: "multipart",
    partSize,
    partCount,
    grant: null,
    resourceId: "",
    ...overrides,
  };
}

function makeGrant(partNumber: number): UploadGrant {
  return {
    partNumber,
    method: "PUT",
    url: `https://storage.example/parts/${partNumber}`,
    headers: {},
  };
}

function createOrderTrackingHasher() {
  const hashedParts: number[] = [];
  return {
    hashedParts,
    createHasher: async () => {
      const chunks: number[] = [];
      return {
        async hashPart(blob: Blob, signal: AbortSignal) {
          signal.throwIfAborted();
          const buf = new Uint8Array(await blob.arrayBuffer());
          const marker = buf[0] ?? 0;
          chunks.push(marker);
          hashedParts.push(marker);
          return `sha-${marker}`;
        },
        digest() {
          return `whole:${chunks.join(",")}`;
        },
      };
    },
  };
}

async function waitForTaskPhase(
  service: InstanceType<typeof DriveUploadService>,
  targetPhases: readonly string[],
) {
  const check = () => {
    const task = service.store.tasks[0];
    return task && targetPhases.includes(task.phase) ? task : null;
  };
  const immediate = check();
  if (immediate) return immediate;
  return new Promise<NonNullable<ReturnType<typeof check>>>((resolve) => {
    const unsub = subscribe(
      service.store,
      () => {
        const task = check();
        if (task) {
          unsub();
          resolve(task);
        }
      },
      true,
    );
  });
}

function createStubDrive(name = "large.bin") {
  return {
    create: async () => ({
      id: "item-1",
      kind: "file" as const,
      name,
      path: `/${name}`,
      parentId: "root",
      state: "active" as const,
      contentSourceType: "resource" as const,
      contentType: "application/octet-stream",
      size: 0,
      version: "1",
      createdAt: "2026-12-16T00:00:00Z",
      modifiedAt: "2026-12-16T00:00:00Z",
    }),
  };
}

describe("DriveUploadService upload orchestration", () => {
  it("resumes multipart uploads through api.parts, reports resumed progress, and commits the whole digest", async () => {
    const partSize = 20;
    const partCount = 6;
    const file = makeFile(partCount, partSize);
    const hasher = createOrderTrackingHasher();
    const grantBatches: { partNumber: number; sha256: string }[][] = [];
    const putParts: number[] = [];
    const progressBeforeFirstGrant: number[] = [];
    let completedSha = "";
    let taskRef: { progress: number } | undefined;

    const api: UploadApi = {
      create: async () => makeUploadRecord(partCount, partSize),
      get: async () => makeUploadRecord(partCount, partSize),
      parts: async () => [1, 2, 4],
      grants: async (_id, parts) => {
        if (taskRef) progressBeforeFirstGrant.push(taskRef.progress);
        grantBatches.push(parts);
        return parts.map((p) => makeGrant(p.partNumber));
      },
      complete: async (_id, sha256) => {
        completedSha = sha256;
        return makeUploadRecord(partCount, partSize, { status: "completed", resourceId: "res-1" });
      },
      abort: async () => {},
    };
    const transfer: TransferPort = {
      createHasher: hasher.createHasher,
      hash: async () => "single-hash",
      put: async (grant, blob, _signal, progress) => {
        putParts.push(grant.partNumber!);
        progress(blob.size);
      },
      wait: async () => {},
    };

    const service = new DriveUploadService(api, createStubDrive() as never, transfer);
    try {
      service.enqueue([file], "root");
      taskRef = service.store.tasks[0];
      const task = await waitForTaskPhase(service, ["completed", "failed"]);
      assert.equal(task.phase, "completed");
      assert.deepEqual(hasher.hashedParts, [1, 2, 3, 4, 5, 6]);
      assert.equal(completedSha, "whole:1,2,3,4,5,6");
      assert.deepEqual(
        grantBatches.map((b) => b.map((p) => p.partNumber)),
        [[3, 5, 6]],
      );
      assert.deepEqual(putParts.sort((a, b) => a - b), [3, 5, 6]);
      assert.deepEqual(progressBeforeFirstGrant, [50]);
    } finally {
      service.dispose();
    }
  });

  it("maps INVALID_RESPONSE transfer failures to drive.errors.codes.INVALID_RESPONSE", async () => {
    const partSize = 16;
    const partCount = 3;
    const file = makeFile(partCount, partSize);
    const hasher = createOrderTrackingHasher();

    const api: UploadApi = {
      create: async () => makeUploadRecord(partCount, partSize),
      get: async () => makeUploadRecord(partCount, partSize),
      parts: async () => [],
      grants: async (_id, parts) => parts.slice(0, 2).map((p) => makeGrant(p.partNumber)),
      complete: async () => {
        throw new Error("complete should not run");
      },
      abort: async () => {},
    };
    const transfer: TransferPort = {
      createHasher: hasher.createHasher,
      hash: async () => "single-hash",
      put: async () => {
        throw new Error("put should not run");
      },
      wait: async () => {},
    };

    const service = new DriveUploadService(api, createStubDrive() as never, transfer);
    try {
      service.enqueue([file], "root");
      const task = await waitForTaskPhase(service, ["completed", "failed"]);
      assert.equal(task.phase, "failed");
      assert.equal(task.error, "drive.errors.codes.INVALID_RESPONSE");
    } finally {
      service.dispose();
    }
  });

  it("aborts in-flight PUTs and notifies server abort on cancel", async () => {
    const partSize = 16;
    const partCount = 6;
    const file = makeFile(partCount, partSize);
    const hasher = createOrderTrackingHasher();
    const startedParts: number[] = [];
    const abortedParts: number[] = [];
    let serverAbortCalled = false;
    const fourStarted = deferred();

    const api: UploadApi = {
      create: async () => makeUploadRecord(partCount, partSize),
      get: async () => makeUploadRecord(partCount, partSize),
      parts: async () => [],
      grants: async (_id, parts) => parts.map((p) => makeGrant(p.partNumber)),
      complete: async () => {
        throw new Error("complete should not run");
      },
      abort: async () => {
        serverAbortCalled = true;
      },
    };
    const transfer: TransferPort = {
      createHasher: hasher.createHasher,
      hash: async () => "single-hash",
      put: (grant, _blob, signal) =>
        new Promise<void>((_resolve, reject) => {
          const partNumber = grant.partNumber!;
          startedParts.push(partNumber);
          if (startedParts.length === 4) fourStarted.resolve();
          signal.addEventListener(
            "abort",
            () => {
              abortedParts.push(partNumber);
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
          );
        }),
      wait: async () => {},
    };

    const service = new DriveUploadService(api, createStubDrive() as never, transfer);
    try {
      service.enqueue([file], "root");
      await fourStarted.promise;
      service.cancel(service.store.tasks[0]!.id);

      await new Promise((r) => setTimeout(r, 10));
      assert.equal(service.store.tasks[0]!.phase, "canceled");
      assert.deepEqual(startedParts, [1, 2, 3, 4]);
      assert.deepEqual(abortedParts.sort((a, b) => a - b), [1, 2, 3, 4]);
      assert.equal(serverAbortCalled, true);
    } finally {
      service.dispose();
    }
  });

  it("quantizes single-file upload progress and skips redundant store updates for sub-step changes", async () => {
    const partSize = 1000;
    const partCount = 1;
    const file = makeFile(partCount, partSize, "burst.bin");
    const hasher = createOrderTrackingHasher();

    const api: UploadApi = {
      create: async () =>
        makeUploadRecord(partCount, partSize, {
          mode: "single",
          grant: makeGrant(1),
        }),
      get: async () =>
        makeUploadRecord(partCount, partSize, {
          mode: "single",
          grant: makeGrant(1),
        }),
      parts: async () => [],
      grants: async (_id, parts) => parts.map((p) => makeGrant(p.partNumber)),
      complete: async () =>
        makeUploadRecord(partCount, partSize, {
          mode: "single",
          status: "completed",
          resourceId: "res-burst",
        }),
      abort: async () => {},
    };

    const transfer: TransferPort = {
      createHasher: hasher.createHasher,
      hash: async () => "single-hash",
      put: async (_grant, _blob, _signal, progress) => {
        // Simulate rapid sub-percent progress callbacks plus a 99.8% near-complete callback before 100%.
        for (let bytes = 100; bytes <= 109; bytes += 1) {
          progress(bytes);
        }
        for (let bytes = 110; bytes <= 114; bytes += 1) {
          progress(bytes);
        }
        progress(998);
        assert.equal(
          service.store.tasks[0]?.progress,
          99.5,
          "in-flight progress at 99.8% must cap at 99.5% instead of rounding prematurely to 100%",
        );
        progress(partSize);
      },
      wait: async () => {},
    };

    const service = new DriveUploadService(api, createStubDrive("burst.bin") as never, transfer);
    const observedProgressValues: number[] = [];
    let progressMutationCount = 0;
    let lastProgress = -1;
    const unsub = subscribe(
      service.store,
      () => {
        const task = service.store.tasks[0];
        if (!task) return;
        if (task.progress !== lastProgress) {
          lastProgress = task.progress;
          observedProgressValues.push(task.progress);
          progressMutationCount += 1;
        }
      },
      true,
    );

    try {
      service.enqueue([file], "root");
      const task = await waitForTaskPhase(service, ["completed", "failed"]);
      assert.equal(task.phase, "completed");
      assert.equal(task.progress, 100);
      assert.ok(observedProgressValues.includes(99.5));
      // 15 raw byte callbacks spanning 10.0%..11.4% collapse into quantized 0.5% steps (10, 10.5, 11, 11.5) instead of 15 mutations.
      for (const value of observedProgressValues) {
        assert.equal(value * 2, Math.round(value * 2), `expected 0.5% quantized step, got ${value}`);
      }
      assert.ok(
        progressMutationCount <= 8,
        `expected quantized progress updates to coalesce sub-step bursts, got ${progressMutationCount} updates (${observedProgressValues.join(",")})`,
      );
    } finally {
      unsub();
      service.dispose();
    }
  });

  it("maps direct complete UPLOAD_IMAGE_SIGNATURE_MISMATCH to image format error and resets upload state on retry", async () => {
    const file = new File([new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e])], "fake.avif", {
      type: "image/avif",
    });
    let createCalls = 0;
    let getCalls = 0;

    const api: UploadApi = {
      create: async () => {
        createCalls += 1;
        return makeUploadRecord(1, file.size, {
          id: `up-${createCalls}`,
          mode: "single",
          grant: makeGrant(1),
        });
      },
      get: async () => {
        getCalls += 1;
        return makeUploadRecord(1, file.size, { status: "failed", failureCode: "UPLOAD_IMAGE_SIGNATURE_MISMATCH" });
      },
      parts: async () => [],
      grants: async (_id, parts) => parts.map((p) => makeGrant(p.partNumber)),
      complete: async () => {
        if (createCalls === 1) {
          throw new DokodServerError(
            "File content is not the declared image type",
            200,
            "UPLOAD_IMAGE_SIGNATURE_MISMATCH",
          );
        }
        return makeUploadRecord(1, file.size, {
          id: `up-${createCalls}`,
          mode: "single",
          status: "completed",
          resourceId: "res-ok",
        });
      },
      abort: async () => {},
    };
    const transfer: TransferPort = {
      createHasher: createOrderTrackingHasher().createHasher,
      hash: async () => "single-hash",
      put: async (_grant, blob, _signal, progress) => progress(blob.size),
      wait: async () => {},
    };

    const service = new DriveUploadService(api, createStubDrive("fake.avif") as never, transfer);
    try {
      service.enqueue([file], "root");
      const failed = await waitForTaskPhase(service, ["completed", "failed"]);
      assert.equal(failed.phase, "failed");
      assert.equal(failed.error, "drive.errors.codes.UPLOAD_IMAGE_SIGNATURE_MISMATCH");

      // Retrying after signature mismatch must allocate a fresh upload instead of polling the failed one.
      service.retry(failed.id);
      const retried = await waitForTaskPhase(service, ["completed", "failed"]);
      assert.equal(retried.phase, "completed");
      assert.equal(createCalls, 2);
      assert.equal(getCalls, 0);
    } finally {
      service.dispose();
    }
  });

  it("maps polled failed upload with UPLOAD_IMAGE_SIGNATURE_MISMATCH to image format error while keeping generic failures on DRIVE_UPLOAD_FAILED", async () => {
    for (const tc of [
      {
        failureCode: "UPLOAD_IMAGE_SIGNATURE_MISMATCH",
        expectedError: "drive.errors.codes.UPLOAD_IMAGE_SIGNATURE_MISMATCH",
      },
      {
        failureCode: "UPLOAD_CHECKSUM_MISMATCH",
        expectedError: "drive.errors.codes.DRIVE_UPLOAD_FAILED",
      },
    ]) {
      const file = new File([new Uint8Array(16)], "sample.heic", { type: "image/heic" });
      const api: UploadApi = {
        create: async () =>
          makeUploadRecord(1, file.size, {
            mode: "single",
            grant: makeGrant(1),
          }),
        get: async () =>
          makeUploadRecord(1, file.size, {
            mode: "single",
            status: "failed",
            failureCode: tc.failureCode,
          }),
        parts: async () => [],
        grants: async (_id, parts) => parts.map((p) => makeGrant(p.partNumber)),
        complete: async () =>
          makeUploadRecord(1, file.size, {
            mode: "single",
            status: "completing",
          }),
        abort: async () => {},
      };
      const transfer: TransferPort = {
        createHasher: createOrderTrackingHasher().createHasher,
        hash: async () => "single-hash",
        put: async (_grant, blob, _signal, progress) => progress(blob.size),
        wait: async () => {},
      };

      const service = new DriveUploadService(api, createStubDrive("sample.heic") as never, transfer);
      try {
        service.enqueue([file], "root");
        const task = await waitForTaskPhase(service, ["completed", "failed"]);
        assert.equal(task.phase, "failed");
        assert.equal(task.error, tc.expectedError);
      } finally {
        service.dispose();
      }
    }
  });

  it("cancels the upload of a failed direct save before a retry asks for quota", async () => {
    const file = new File([new Uint8Array(6)], "photo.png", { type: "image/png" });
    const held = new Set<string>();
    let created = 0;
    let offline = true;
    const api: UploadApi = {
      create: async () => {
        if (held.size) throw new Error("quota");
        const id = `up-${++created}`;
        held.add(id);
        return makeUploadRecord(1, file.size, { id, mode: "single", grant: makeGrant(1) });
      },
      get: async () => { throw new Error("unused"); },
      parts: async () => [],
      grants: async (_id, parts) => parts.map((p) => makeGrant(p.partNumber)),
      complete: async (id) => {
        held.delete(id);
        return makeUploadRecord(1, file.size, { id, mode: "single", status: "completed", resourceId: "res-1" });
      },
      abort: async (id) => {
        if (offline) throw new Error("offline");
        held.delete(id);
      },
    };
    const transfer: TransferPort = {
      createHasher: createOrderTrackingHasher().createHasher,
      hash: async () => "single-hash",
      put: async () => { if (offline) throw new Error("offline"); },
      wait: async () => {},
    };
    const service = new DriveUploadService(api, createStubDrive("photo.png") as never, transfer);
    const { signal } = new AbortController();
    try {
      await assert.rejects(service.saveFile(file, signal), /offline/);
      assert.deepEqual([...held], ["up-1"]);
      offline = false;
      assert.equal((await service.saveFile(file, signal)).id, "item-1");
      assert.equal(created, 2);
    } finally {
      service.dispose();
    }
  });

  it("uses an upload that arrived without its response only for the same file", async () => {
    const image = (byte: number) => new File([new Uint8Array(6).fill(byte)], "photo.png", { type: "image/png" });
    let created = 0;
    let lost = true;
    const record = (id: string) => makeUploadRecord(1, 6, { id, mode: "single", status: "completed", resourceId: `res-${id}` });
    const api: UploadApi = {
      create: async () => makeUploadRecord(1, 6, { id: `up-${++created}`, mode: "single", grant: makeGrant(1) }),
      get: async (id) => record(id),
      parts: async () => [],
      grants: async (_id, parts) => parts.map((p) => makeGrant(p.partNumber)),
      complete: async (id) => {
        if (lost) throw new Error("response lost");
        return record(id);
      },
      abort: async () => { throw new DriveViewError("UPLOAD_STATE_CONFLICT"); },
    };
    const transfer: TransferPort = {
      createHasher: createOrderTrackingHasher().createHasher,
      hash: async (blob) => new Uint8Array(await blob.arrayBuffer()).join(),
      put: async () => {},
      wait: async () => {},
    };
    const resources: string[] = [];
    const drive = {
      ...createStubDrive("photo.png"),
      create: async (input: { resourceId: string }) => {
        resources.push(input.resourceId);
        return { id: `item-${input.resourceId}`, name: "photo.png" };
      },
    };
    const service = new DriveUploadService(api, drive as never, transfer);
    const { signal } = new AbortController();
    try {
      await assert.rejects(service.saveFile(image(1), signal), /response lost/);
      lost = false;
      await service.saveFile(image(2), signal);
      await service.saveFile(image(1), signal);
      assert.deepEqual(resources, ["res-up-2", "res-up-1"]);
      assert.equal(created, 2);
    } finally {
      service.dispose();
    }
  });

  for (const [name, inUse, item, expected, uploads] of [
    ["returns the file an earlier save created without its response", { item_id: "item-1", is_current_revision: true }, "active", "item-1", 1],
    ["saves anew when that file is in the trash", { item_id: "item-1", is_current_revision: true, trashed_root_id: "item-1" }, "trashed", "item-2", 2],
    ["saves anew when that file has a newer version", { item_id: "item-1", is_current_revision: false }, "active", "item-2", 2],
  ] as const) {
    it(name, async () => {
      const file = new File([new Uint8Array(6)], "photo.png", { type: "image/png" });
      let created = 0;
      const record = (id: string) => makeUploadRecord(1, 6, { id, mode: "single", status: "completed", resourceId: `res-${id}` });
      const api: UploadApi = {
        create: async () => makeUploadRecord(1, 6, { id: `up-${++created}`, mode: "single", grant: makeGrant(1) }),
        get: async (id) => record(id),
        parts: async () => [],
        grants: async (_id, parts) => parts.map((p) => makeGrant(p.partNumber)),
        complete: async (id) => record(id),
        abort: async () => { throw new DriveViewError("UPLOAD_STATE_CONFLICT"); },
      };
      const transfer: TransferPort = {
        createHasher: createOrderTrackingHasher().createHasher,
        hash: async () => "hash",
        put: async () => {},
        wait: async () => {},
      };
      const items = new Map<string, string>();
      const drive = {
        ...createStubDrive("photo.png"),
        create: async ({ resourceId }: { resourceId: string }) => {
          if (items.has(resourceId)) throw new DokodServerError("in use", 200, "DRIVE_RESOURCE_IN_USE", false, inUse);
          items.set(resourceId, `item-${items.size + 1}`);
          if (items.size === 1) throw new Error("response lost");
          return { id: items.get(resourceId), state: "active" };
        },
        item: async (id: string) => ({ id, state: item }),
      };
      const service = new DriveUploadService(api, drive as never, transfer);
      const { signal } = new AbortController();
      try {
        await assert.rejects(service.saveFile(file, signal), /response lost/);
        assert.equal((await service.saveFile(file, signal)).id, expected);
        assert.equal(created, uploads);
      } finally {
        service.dispose();
      }
    });
  }
});
