import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy, snapshot } from "valtio/vanilla";
import type { AgentDraftService } from "../../agent/contract.ts";
import type { AssistantDraftPort } from "../ports/draft.ts";

const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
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

const { AssistantDraftService } = await import("./draft-service.ts");
const { ComposerDraftStore, ROUTER_SETUP_DRAFT_KEY } = await import("../../../shared/chat/composerDraftStore.ts");

function createRealInputAgentDraft(
  computerId = "computer-1",
  agentKey = "codex",
  sharedInput?: InstanceType<typeof ComposerDraftStore>,
): {
  agent: AgentDraftService;
  input: InstanceType<typeof ComposerDraftStore>;
} {
  const input = sharedInput ?? new ComposerDraftStore(ROUTER_SETUP_DRAFT_KEY, { lifetimeSignal: new AbortController().signal });
  let pendingSubmission: {
    readonly text: string;
    readonly files: File[];
    readonly selection: { readonly computerId: string; readonly agentKey: string; readonly modelSourceId: string; readonly model: string };
  } | null = null;
  const store = proxy({
    draft: {
      computerId,
      agentKey,
      modelSourceId: "src-1",
      model: "gpt-5",
      reasoningEffort: "medium",
    },
    input: input.store,
    models: [],
    modelGroups: [
      {
        modelSourceId: "src-1",
        name: "Default",
        kind: "api",
        models: [{ id: "gpt-5", name: "GPT-5" }],
        loading: false,
        error: "",
      },
    ],
    modelsLoading: false,
    modelsError: "",
  });

  const agent = {
    target: { computerId, agentKey },
    store,
    managed: {
      ref: { computerId, agentKey },
      store: proxy({ availability: { status: "available" } }),
      sources: { store: proxy({ error: "" }) },
    },
    get draftSubmission() {
      return pendingSubmission?.selection.computerId === computerId && pendingSubmission.selection.agentKey === agentKey
        ? pendingSubmission
        : null;
    },
    changeDraftText(text: string) {
      input.setText(text);
    },
    addFiles(files: File[]) {
      input.addFiles(files);
    },
    removeAttachment(id: string) {
      input.removeAttachment(id);
    },
    beginDraftSubmission(text: string) {
      if (pendingSubmission) return this.draftSubmission;
      input.setText(text);
      if (!input.hasContent()) return null;
      const err = input.budgetError(input.store.text);
      if (err) {
        input.setError(err);
        return null;
      }
      const captured = input.capture({ clearPersisted: false });
      pendingSubmission = {
        text: captured.text,
        files: [...captured.files.values()],
        selection: {
          computerId: store.draft.computerId,
          agentKey: store.draft.agentKey,
          modelSourceId: store.draft.modelSourceId,
          model: store.draft.model,
        },
      };
      return pendingSubmission;
    },
    confirmDraftSubmission() {
      pendingSubmission = null;
      input.clearError();
    },
    rejectDraftSubmission(message: string) {
      pendingSubmission = null;
      input.setError(message);
    },
    selectModel(modelSourceId: string, model: string) {
      store.draft.modelSourceId = modelSourceId;
      store.draft.model = model;
    },
    ensureDraftDefaults: async () => {},
    openModelMenu: async () => {},
    refreshModelMenu: async () => {},
  } as unknown as AgentDraftService;

  return { agent, input };
}

function withMockObjectUrls<T>(
  fn: (tracker: { created: string[]; revoked: string[] }) => Promise<T> | T,
): Promise<T> {
  const created: string[] = [];
  const revoked: string[] = [];
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  let seq = 0;
  URL.createObjectURL = () => {
    const url = `blob:draft-test-${++seq}`;
    created.push(url);
    return url;
  };
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url);
  };
  return Promise.resolve()
    .then(() => fn({ created, revoked }))
    .finally(() => {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    });
}

describe("AssistantDraftService", () => {
  it("defaults to a computer that takes work, over a remembered or newer one that does not", async () => {
    const choice = (value: string, unavailable: boolean) => ({ value, label: value, computerLocation: "cloud" as const, unavailable });
    const defaultOf = async (computers: ReturnType<typeof choice>[]) => {
      const service = new AssistantDraftService({
        computers: async () => computers,
        preferredComputer: () => "remembered",
        agents: () => [],
        agent: (computerId) => {
          asked.push(computerId);
          return null;
        },
        pendingAgent: () => null,
        retainedAgent: () => null,
        openComputers: () => {},
      });
      const asked: string[] = [];
      await service.load();
      service.dispose();
      return asked.at(-1);
    };
    assert.equal(await defaultOf([choice("remembered", false), choice("newest", false)]), "remembered");
    assert.equal(await defaultOf([choice("usable", false), choice("remembered", true), choice("newest", true)]), "usable");
    assert.equal(await defaultOf([choice("remembered", true), choice("newest", true)]), "newest");
  });

  it("stages files locally while computerless, supports preview/removal, and revokes ObjectURLs on remove and dispose", async () => {
    await withMockObjectUrls(async ({ created, revoked }) => {
      const port: AssistantDraftPort = {
        computers: async () => [],
        preferredComputer: () => "",
        agents: () => [],
        agent: () => null,
        pendingAgent: () => null,
        retainedAgent: () => null,
        openComputers: () => {},
      };
      const service = new AssistantDraftService(port);
      await service.load();
      assert.equal(service.store.computerless, true);

      const imageA = new File(["img-a"], "shot-a.png", { type: "image/png" });
      const imageB = new File(["img-b"], "shot-b.webp", { type: "image/webp" });
      const pdf = new File(["pdf"], "spec.pdf", { type: "application/pdf" });
      const tooBig = new File([new Uint8Array(17 * 1024 * 1024)], "huge.png", { type: "image/png" });

      service.addFiles([imageA, imageB, pdf, tooBig]);
      assert.equal(service.hasUnboundAttachments, true);
      assert.equal(service.store.attachments.length, 3);
      assert.equal(service.store.error, "agent.errors.fileSizeLimitExceeded");
      assert.deepEqual(
        service.store.attachments.map((item) => ({
          name: item.name,
          type: item.type,
          mimeType: item.mimeType,
          status: item.status,
          hasPreview: Boolean(item.previewUrl),
        })),
        [
          { name: "shot-a.png", type: "image", mimeType: "image/png", status: "pending", hasPreview: true },
          { name: "shot-b.webp", type: "image", mimeType: "image/webp", status: "pending", hasPreview: true },
          { name: "spec.pdf", type: "file", mimeType: "application/pdf", status: "pending", hasPreview: false },
        ],
      );
      assert.equal(created.length, 2);

      // Removing one staged image revokes only its ObjectURL immediately and bumps draftRevision.
      const revBeforeRemove = service.draftRevision;
      const firstId = service.store.attachments[0]!.id;
      const firstUrl = service.store.attachments[0]!.previewUrl!;
      service.removeAttachment(firstId);
      assert.equal(service.draftRevision, revBeforeRemove + 1);
      assert.equal(service.store.attachments.length, 2);
      assert.deepEqual(revoked, [firstUrl]);

      // Unbound attachments cannot be submitted prematurely.
      assert.equal(service.beginSubmission("hello"), null);

      // Disposing revokes remaining ObjectURLs.
      const secondUrl = service.store.attachments[0]!.previewUrl!;
      service.dispose();
      assert.deepEqual(revoked, [firstUrl, secondUrl]);
    });
  });

  it("binds preferredTarget directly onto the unified router-setup slot with zero-copy blob URL preservation", async () => {
    await withMockObjectUrls(async ({ created, revoked }) => {
      const setupStore = new ComposerDraftStore(ROUTER_SETUP_DRAFT_KEY, { lifetimeSignal: new AbortController().signal });
      const computerOther = createRealInputAgentDraft("computer-other", "claude", setupStore);
      const computerNew = createRealInputAgentDraft("computer-new", "codex", setupStore);

      let computers: { value: string; label: string; computerLocation: "cloud" | "local" }[] = [];
      const port: AssistantDraftPort = {
        computers: async () => computers,
        preferredComputer: () => "computer-other",
        agents: (computerId) => {
          if (computerId === "computer-other") return [{ value: "claude", label: "Claude" }];
          if (computerId === "computer-new") return [{ value: "codex", label: "Codex" }];
          return [];
        },
        agent: (computerId, agentKey) => {
          if (computerId === "computer-other") return computerOther.agent;
          if (computerId === "computer-new" && (!agentKey || agentKey === "codex")) return computerNew.agent;
          return null;
        },
        pendingAgent: () => null,
        retainedAgent: () => null,
        openComputers: () => {},
      };

      const service = new AssistantDraftService(port, setupStore);
      await service.load();

      const img = new File(["img"], "arch.png", { type: "image/png" });
      const doc = new File(["doc"], "notes.md", { type: "text/markdown" });
      service.changeText("请结合附件分析");
      service.addFiles([img, doc]);
      const revisionBeforeBind = service.draftRevision;
      assert.equal(created.length, 1);
      const originalPreviewUrl = created[0]!;

      // Even if computer-other appears first, refresh({ preferredTarget: computer-new }) must NOT bind computer-other.
      computers = [{ value: "computer-other", label: "Other Tab Computer", computerLocation: "cloud" }];
      await service.refresh({ preferredTarget: { computerId: "computer-new", agentKey: "codex" } });
      assert.equal(service.hasUnboundAttachments, true);
      assert.equal(service.store.selection.computerId, "");

      // Once computer-new is available, preferredTarget binds computer-new directly with zero copy
      // and preserves the existing blob: URL without bumping user draftRevision.
      computers = [
        { value: "computer-other", label: "Other Tab Computer", computerLocation: "cloud" },
        { value: "computer-new", label: "My New Computer", computerLocation: "cloud" },
      ];
      await service.refresh({ preferredTarget: { computerId: "computer-new", agentKey: "codex" } });

      assert.equal(service.draftRevision, revisionBeforeBind);
      assert.equal(service.hasUnboundAttachments, false);
      assert.equal(service.store.selection.computerId, "computer-new");
      assert.equal(service.store.selection.agentKey, "codex");
      assert.equal(setupStore.store.text, "请结合附件分析");
      assert.deepEqual(
        setupStore.store.attachments.map((a) => ({ name: a.name, status: a.status, previewUrl: a.previewUrl })),
        [
          { name: "arch.png", status: "pending", previewUrl: originalPreviewUrl },
          { name: "notes.md", status: "pending", previewUrl: undefined },
        ],
      );
      assert.equal(created.length, 1, "zero-copy binding must not recreate blob URLs");
      assert.equal(revoked.length, 0, "live blob URL stays valid until submitted/disposed");

      const submission = service.beginSubmission("请结合附件分析");
      assert.ok(submission);
      assert.equal(submission.text, "请结合附件分析");
      assert.deepEqual(
        submission.files.map((f) => f.name),
        ["arch.png", "notes.md"],
      );
      assert.equal(submission.selection.computerId, "computer-new");
      assert.equal(submission.selection.agentKey, "codex");

      service.dispose();
      setupStore.dispose();
    });
  });

  it("I6: rejects over-budget combined files through AssistantDraftService, re-reports if still over limit, and succeeds once trimmed", async () => {
    await withMockObjectUrls(async () => {
      const bound = createRealInputAgentDraft("computer-1", "codex");
      const port: AssistantDraftPort = {
        computers: async () => [{ value: "computer-1", label: "Cloud 1", computerLocation: "cloud" }],
        preferredComputer: () => "computer-1",
        agents: () => [{ value: "codex", label: "Codex" }],
        agent: () => bound.agent,
        pendingAgent: () => null,
        retainedAgent: () => null,
        openComputers: () => {},
      };
      const service = new AssistantDraftService(port, bound.input);
      await service.load();

      const sizedFile = (name: string, sizeBytes: number) => {
        const file = new File(["x"], name, { type: "application/octet-stream" });
        Object.defineProperty(file, "size", { value: sizeBytes });
        return file;
      };
      const f1 = sizedFile("a.bin", 180 * 1024 * 1024);
      const f2 = sizedFile("b.bin", 180 * 1024 * 1024);
      const f3 = sizedFile("c.bin", 180 * 1024 * 1024);
      const f4 = sizedFile("d.bin", 180 * 1024 * 1024);
      service.addFiles([f1, f2, f3, f4]);
      assert.equal(service.store.attachments.length, 4);

      // 720 MiB exceeds 512 MiB input budget: beginSubmission blocks, preserves draft, and projects store.error.
      assert.equal(service.beginSubmission(""), null);
      assert.ok(service.store.error);
      assert.equal(service.store.attachments.length, 4);

      // Removing one file clears the projected error, but remaining 540 MiB still exceeds budget -> next send still reports error.
      service.removeAttachment(service.store.attachments[0]!.id);
      assert.equal(service.store.error, "");
      assert.equal(service.store.attachments.length, 3);
      assert.equal(service.beginSubmission(""), null);
      assert.ok(service.store.error);

      // Removing one more file drops total to 360 MiB -> error clears and submission succeeds.
      service.removeAttachment(service.store.attachments[0]!.id);
      assert.equal(service.store.error, "");
      const accepted = service.beginSubmission("");
      assert.ok(accepted);
      assert.deepEqual(accepted.files.map((f) => f.name), ["c.bin", "d.bin"]);

      service.dispose();
      bound.input.dispose();
    });
  });

  it("I5: normalizes MIME parameters and matches backend 3-image allowlist (PNG/JPEG/WebP only; GIF treated as file)", async () => {
    const { isRunImageMime, createPendingFileDraft } = await import(
      "../../../shared/chat/attachmentLimits.ts"
    );

    assert.equal(isRunImageMime("image/png"), true);
    assert.equal(isRunImageMime("IMAGE/PNG; charset=binary"), true);
    assert.equal(isRunImageMime("  image/jpeg ; quality=90 "), true);
    assert.equal(isRunImageMime("image/webp; charset=utf-8"), true);
    assert.equal(isRunImageMime("image/gif"), false);
    assert.equal(isRunImageMime("IMAGE/GIF; charset=binary"), false);
    assert.equal(isRunImageMime("image/svg+xml"), false);

    await withMockObjectUrls(async ({ created, revoked }) => {
      const parameterizedPng = new File(["png"], "shot.png", { type: "IMAGE/PNG; charset=binary" });
      const gif17MiB = new File([new Uint8Array(17 * 1024 * 1024)], "anim.gif", { type: "image/gif" });
      const png12MiB = new File([new Uint8Array(12 * 1024 * 1024)], "mid.png", {
        type: "image/png; charset=binary",
      });
      const png17MiB = new File([new Uint8Array(17 * 1024 * 1024)], "big.png", {
        type: "image/png; charset=binary",
      });

      const stagedPng = createPendingFileDraft(parameterizedPng);
      assert.equal(stagedPng.ok, true);
      if (stagedPng.ok) {
        assert.equal(stagedPng.attachment.type, "image");
        assert.ok(stagedPng.attachment.previewUrl);
        URL.revokeObjectURL(stagedPng.attachment.previewUrl);
      }

      // 17 MiB GIF is treated as a regular file (100 MiB limit, no image preview).
      const stagedGif = createPendingFileDraft(gif17MiB);
      assert.equal(stagedGif.ok, true);
      if (stagedGif.ok) {
        assert.equal(stagedGif.attachment.type, "file");
        assert.equal(stagedGif.attachment.previewUrl, undefined);
      }

      // 12 MiB parameterized PNG fits the 16 MiB single-image limit.
      const stagedMidPng = createPendingFileDraft(png12MiB);
      assert.equal(stagedMidPng.ok, true);
      if (stagedMidPng.ok) {
        assert.equal(stagedMidPng.attachment.type, "image");
        assert.ok(stagedMidPng.attachment.previewUrl);
        URL.revokeObjectURL(stagedMidPng.attachment.previewUrl);
      }

      // 17 MiB parameterized PNG exceeds the 16 MiB single-image limit.
      const rejectedPng = createPendingFileDraft(png17MiB);
      assert.deepEqual(rejectedPng, { ok: false, limitMiB: 16 });

      const video150MiB = new File(["mov"], "clip.mov", { type: "video/quicktime" });
      Object.defineProperty(video150MiB, "size", { value: 150 * 1024 * 1024 });
      const stagedVideo = createPendingFileDraft(video150MiB);
      assert.equal(stagedVideo.ok, true);
      if (stagedVideo.ok) {
        assert.equal(stagedVideo.attachment.type, "file");
        assert.equal(stagedVideo.attachment.previewUrl, undefined);
        assert.ok(stagedVideo.attachment.videoPreviewUrl?.startsWith("blob:"));
        URL.revokeObjectURL(stagedVideo.attachment.videoPreviewUrl);
      }

      const video201MiB = new File(["mov"], "huge.mov", { type: "video/quicktime" });
      Object.defineProperty(video201MiB, "size", { value: 201 * 1024 * 1024 });
      assert.deepEqual(createPendingFileDraft(video201MiB), { ok: false, limitMiB: 200 });
      assert.equal(created.length, 3);
      assert.equal(revoked.length, 3);
    });
  });

  it("retain applies a new model on the same Agent and is not dropped when called after refresh already picked an agent", async () => {
    const { agent, input } = createRealInputAgentDraft("computer-1", "codex");
    const defaultsGate = Promise.withResolvers<void>();
    const defaultsStarted = Promise.withResolvers<void>();
    let firstDefaults = true;
    const originalEnsure = agent.ensureDraftDefaults.bind(agent);
    agent.ensureDraftDefaults = async () => {
      if (firstDefaults) {
        firstDefaults = false;
        defaultsStarted.resolve();
        await defaultsGate.promise;
      }
      return originalEnsure();
    };
    let computerCalls = 0;
    const port: AssistantDraftPort = {
      computers: async () => {
        computerCalls += 1;
        return [{ value: "computer-1", label: "Computer 1", computerLocation: "cloud" }];
      },
      preferredComputer: () => "computer-1",
      agents: () => [{ value: "codex", label: "Codex" }],
      agent: () => agent,
      pendingAgent: () => null,
      retainedAgent: () => agent,
      openComputers: () => {},
    };
    const service = new AssistantDraftService(port);
    const initialLoad = service.load();
    // Wait until refresh() has already fetched computers() and bound the default agent.
    await defaultsStarted.promise;
    const retainPromise = service.retain({
      computerId: "computer-1",
      agentKey: "codex",
      modelSourceId: "src-1",
      model: "gpt-5-mini",
    });
    defaultsGate.resolve();
    await Promise.all([initialLoad, retainPromise]);
    assert.equal(service.store.selection.model, "gpt-5-mini");
    assert.equal(computerCalls, 1, "re-applies retained selection without an extra directory fetch");

    // Switching model on the same (computerId, agentKey) must also update selection.
    await service.retain({
      computerId: "computer-1",
      agentKey: "codex",
      modelSourceId: "src-1",
      model: "gpt-5",
    });
    assert.equal(service.store.selection.model, "gpt-5");

    service.dispose();
    input.dispose();
  });
});
