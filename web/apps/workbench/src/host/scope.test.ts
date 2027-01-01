import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createDecorator,
  InstantiationService,
  ServiceOwnership,
} from "@dokod/infra/di";
import { RetainedScope } from "./retainedScope.ts";

const IDemoService = createDecorator<{ readonly _serviceBrand: undefined; id: number; dispose(): void }>(
  "test-demo-service",
);

describe("RetainedScope", () => {
  it("clears in-flight opening state on rejection and allows clean retry without reusing rejected promise", async () => {
    const parent = new InstantiationService();
    let attempts = 0;
    let disposedCount = 0;

    const scope = new RetainedScope(parent, async (registry) => {
      attempts += 1;
      registry.registerInstance(
        IDemoService,
        {
          _serviceBrand: undefined,
          id: attempts,
          dispose() {
            disposedCount += 1;
          },
        },
        { ownership: ServiceOwnership.Owned },
      );
      if (attempts === 1) {
        throw new Error("chunk load failed");
      }
    });

    const first = scope.open();
    // Concurrent callers during the same in-flight attempt share the promise.
    assert.equal(scope.open(), first);
    await assert.rejects(() => first, /chunk load failed/);
    assert.equal(disposedCount, 1);
    assert.equal(scope.openSync(), null);

    // Next foreground open() must start a fresh attempt and succeed.
    const second = scope.open();
    assert.notEqual(second, first);
    const container = await second;
    assert.ok(container);
    assert.equal(attempts, 2);
    assert.equal(
      container.invokeFunction((accessor) => accessor.get(IDemoService).id),
      2,
    );
    assert.equal(scope.openSync(), container);

    scope.dispose();
    assert.equal(disposedCount, 2);
    parent.dispose();
  });

  it("handles synchronous register errors and permits retry", async () => {
    const parent = new InstantiationService();
    let fail = true;

    const scope = new RetainedScope(parent, (registry) => {
      if (fail) throw new Error("sync registration failure");
      registry.registerInstance(
        IDemoService,
        { _serviceBrand: undefined, id: 7, dispose() {} },
        { ownership: ServiceOwnership.Owned },
      );
    });

    await assert.rejects(() => scope.open(), /sync registration failure/);
    assert.equal(scope.openSync(), null);

    fail = false;
    const container = await scope.open();
    assert.ok(container);
    assert.equal(
      container.invokeFunction((accessor) => accessor.get(IDemoService).id),
      7,
    );
    scope.dispose();
    parent.dispose();
  });

  it("disposes owned instances if disposed while async open() is in flight", async () => {
    const parent = new InstantiationService();
    let resolveRegister!: () => void;
    let disposed = 0;

    const scope = new RetainedScope(
      parent,
      (registry) =>
        new Promise<void>((resolve) => {
          registry.registerInstance(
            IDemoService,
            {
              _serviceBrand: undefined,
              id: 1,
              dispose() {
                disposed += 1;
              },
            },
            { ownership: ServiceOwnership.Owned },
          );
          resolveRegister = resolve;
        }),
    );

    const pending = scope.open();
    scope.dispose();
    resolveRegister();
    const result = await pending;
    assert.equal(result, null);
    assert.equal(disposed, 1);
    parent.dispose();
  });
});

it("disposes a late registration after the account and parent have retired", async () => {
  const parent = new InstantiationService();
  const lifetime = new AbortController();
  const chunk = Promise.withResolvers<void>();
  let disposed = 0;
  const page = new RetainedScope(parent, async registry => {
    await chunk.promise;
    registry.registerInstance(IDemoService, {
      _serviceBrand: undefined, id: 9, dispose() { disposed++; },
    }, { ownership: ServiceOwnership.Owned });
  }, lifetime.signal);
  const opening = page.open();
  lifetime.abort();
  parent.dispose();
  chunk.resolve();
  assert.equal(await opening, null);
  assert.equal(disposed, 1);
  assert.equal(await page.open(), null);
  page.dispose();
  assert.equal(disposed, 1);
});
