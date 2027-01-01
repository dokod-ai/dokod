import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { test, mock } from "node:test";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export const t = String; export const formatLocaleDateTime = String;", shortCircuit: true };
    }
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const url = new URL(`${specifier}.ts`, context.parentURL).href;
      if (existsSync(fileURLToPath(url))) return { url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { citeSidebarAttachment } = await import("./citeSidebarAttachment.ts");

type Dependencies = Parameters<typeof citeSidebarAttachment>[1];
type ResourceAttachment = Parameters<Dependencies["composer"]["addResourceAttachment"]>[0];

const target = {
  kind: "attachment",
  attachmentId: "attachment-1",
  name: "  cited.png  ",
  mimeType: "image/png",
} as const;

const content = {
  url: "https://files.example.test/cited",
  fileName: "original.png",
  mimeType: "",
};

function dependencies(overrides: Partial<Dependencies> = {}): Dependencies {
  return {
    attachments: {
      peekContent: () => null,
      resolveContent: () => assert.fail("Unexpected attachment resolution"),
      copyLocalUrl: () => assert.fail("Unexpected local copy"),
    },
    composer: {
      addResourceAttachment: () => assert.fail("Unexpected resource attachment"),
      addFiles: () => assert.fail("Unexpected file attachment"),
    },
    fallbackFileName: () => "Untitled file",
    download: () => assert.fail("Unexpected download"),
    ...overrides,
  };
}

test("adds a cached resource synchronously without resolving or downloading it", () => {
  const deps = dependencies();
  const added: ResourceAttachment[] = [];
  const cached = {
    ...content,
    resourceId: "resource-cached",
    previewUrl: "https://files.example.test/thumbnail",
    sizeBytes: "256",
  };
  const result = citeSidebarAttachment(target, {
    ...deps,
    attachments: {
      ...deps.attachments,
      peekContent: (id) => {
        assert.equal(id, target.attachmentId);
        return cached;
      },
    },
    composer: {
      ...deps.composer,
      addResourceAttachment: (resource) => {
        added.push(resource);
        return true;
      },
    },
  });

  assert.deepEqual(result, { ok: true });
  assert.deepEqual(added, [{
    name: "cited.png",
    resourceId: "resource-cached",
    mimeType: "image/png",
    sizeBytes: 256,
    previewUrl: cached.previewUrl,
    previewFallbackUrl: content.url,
  }]);
});

test("adds a resolved resource without downloading it", async () => {
  const deps = dependencies();
  const added: ResourceAttachment[] = [];
  const result = await citeSidebarAttachment({ ...target, name: " " }, {
    ...deps,
    attachments: {
      ...deps.attachments,
      resolveContent: async (id) => {
        assert.equal(id, target.attachmentId);
        return { ...content, resourceId: "resource-resolved", mimeType: "image/jpeg", sizeBytes: "NaN" };
      },
    },
    composer: {
      ...deps.composer,
      addResourceAttachment: (resource) => {
        added.push(resource);
        return true;
      },
    },
  });

  assert.deepEqual(result, { ok: true });
  assert.deepEqual(added, [{
    name: content.fileName,
    resourceId: "resource-resolved",
    mimeType: "image/jpeg",
    previewUrl: content.url,
    previewFallbackUrl: undefined,
  }]);
});

test("cites the upload behind this Mac's copy with a preview the draft may revoke", () => {
  for (const [mimeType, previewUrl] of [
    ["image/png", "blob:draft"],
    ["video/mp4", "blob:draft"],
    ["image/gif", undefined],
    ["application/pdf", undefined],
  ] as const) {
    const deps = dependencies();
    const added: ResourceAttachment[] = [];
    const result = citeSidebarAttachment(target, {
      ...deps,
      attachments: {
        ...deps.attachments,
        peekContent: () => ({ ...content, url: "blob:card", mimeType, resourceId: "resource-local" }),
        copyLocalUrl: (id) => {
          assert.equal(id, target.attachmentId);
          return "blob:draft";
        },
      },
      composer: {
        ...deps.composer,
        addResourceAttachment: (resource) => {
          added.push(resource);
          return true;
        },
      },
    });

    assert.deepEqual(result, { ok: true });
    assert.deepEqual(added.map((item) => [item.resourceId, item.previewUrl]), [["resource-local", previewUrl]]);
  }
});

test("gives up the preview of a refused citation", () => {
  const revoke = mock.method(URL, "revokeObjectURL", () => {});
  try {
    const deps = dependencies();
    const result = citeSidebarAttachment(target, {
      ...deps,
      attachments: {
        ...deps.attachments,
        peekContent: () => ({ ...content, url: "blob:card", mimeType: "image/png", resourceId: "resource-local" }),
        copyLocalUrl: () => "blob:draft",
      },
      composer: { ...deps.composer, addResourceAttachment: () => false },
    });

    assert.deepEqual(result, { ok: false, reason: "not_accepting_input" });
    assert.deepEqual(revoke.mock.calls.map((call) => call.arguments), [["blob:draft"]]);
  } finally {
    revoke.mock.restore();
  }
});

test("downloads an attachment without a resource ID and stages its binary data as a File", async () => {
  const deps = dependencies();
  const added: File[] = [];
  const bytes = new Uint8Array([0, 255, 19]);
  let resolutionSignal: AbortSignal | undefined;
  const result = await citeSidebarAttachment(target, {
    ...deps,
    attachments: {
      ...deps.attachments,
      resolveContent: async (id, signal) => {
        assert.equal(id, target.attachmentId);
        resolutionSignal = signal;
        return { ...content, mimeType: "image/png" };
      },
    },
    composer: {
      ...deps.composer,
      addFiles: (files) => added.push(...files),
    },
    download: async (url, options) => {
      assert.equal(url, content.url);
      assert.ok(resolutionSignal instanceof AbortSignal);
      assert.equal(options?.signal, resolutionSignal);
      return new Response(bytes);
    },
  });

  assert.deepEqual(result, { ok: true });
  assert.equal(added.length, 1);
  const [file] = added;
  assert.ok(file instanceof File);
  assert.equal(file.name, "cited.png");
  assert.equal(file.type, "image/png");
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
});

