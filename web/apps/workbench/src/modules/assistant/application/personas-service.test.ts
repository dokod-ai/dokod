import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DokodServerError } from "@dokod/sdk";
import type { AssistantPersonasPort, AssistantPersonasState } from "../ports/personas";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleNumber(n){return String(n);}";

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

const { validateCustomPersonaDraft } = await import("../domain/personas.ts");
const { AssistantPersonasService } = await import("./personas-service.ts");

function makeState(overrides: Partial<AssistantPersonasState> = {}): AssistantPersonasState {
  return {
    activePersonaId: "preset:balanced",
    presets: [
      {
        id: "preset:balanced",
        name: "Balanced",
        description: "Natural partner",
        prompt: "Long-term partner.",
      },
      {
        id: "preset:concise",
        name: "Concise",
        description: "Brief replies",
        prompt: "Be brief.",
      },
    ],
    customPersonas: [],
    ...overrides,
  };
}

describe("validateCustomPersonaDraft", () => {
});

const unexpected = async (): Promise<never> => {
  throw new Error("unexpected request");
};
const unusedPort: AssistantPersonasPort = {
  get: unexpected,
  select: unexpected,
  saveCustom: unexpected,
  deleteCustom: unexpected,
};

describe("AssistantPersonasService", () => {

  it("shows the official personas in the account's new language and leaves the user's own state alone", async () => {
    const names = (svc: InstanceType<typeof AssistantPersonasService>) => svc.store.data.presets.map(({ name }) => name);
    const inChinese = makeState({
      presets: [{ id: "preset:balanced", name: "均衡", description: "自然的搭档", prompt: "长期搭档。" }],
    });
    let reads = 0;
    let answer: Promise<AssistantPersonasState> = Promise.resolve(makeState());
    const unexpected = async () => { throw new Error("unexpected write"); };
    const svc = new AssistantPersonasService({
      get: () => { reads++; return answer; },
      select: async (personaId) => makeState({ activePersonaId: personaId }),
      saveCustom: unexpected,
      deleteCustom: unexpected,
    });

    await svc.localeChanged();
    assert.equal(reads, 0, "nothing on screen to read again");

    // The first read is still out, and answers in the old language.
    let finish = (_: AssistantPersonasState) => {};
    answer = new Promise((resolve) => { finish = resolve; });
    const loading = svc.refresh();
    const changed = svc.localeChanged();
    let finishAgain = (_: AssistantPersonasState) => {};
    answer = new Promise((resolve) => { finishAgain = resolve; });
    finish(makeState());
    await loading;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(reads, 2);
    // Chosen while the texts are read again: the answer still says the old one.
    await svc.select("preset:concise");
    finishAgain(inChinese);
    await changed;
    assert.deepEqual(names(svc), ["均衡"]);
    assert.equal(svc.store.data.activePersonaId, "preset:concise");

    answer = Promise.reject(new Error("offline"));
    await svc.localeChanged();
    assert.deepEqual(names(svc), ["均衡"]);
    assert.equal(svc.store.error, "");
    svc.dispose();
  });

  for (const outcome of ["succeeds", "fails"] as const) {
    it(`keeps a switch made during a save that ${outcome}`, async () => {
      let serverState = makeState();
      const calls: string[] = [];
      let finishSave = () => {};
      const api: AssistantPersonasPort = {
        async get() {
          return serverState;
        },
        async select(personaId) {
          calls.push(`select ${personaId}`);
          serverState = { ...serverState, activePersonaId: personaId };
          return serverState;
        },
        async saveCustom(input) {
          await new Promise<void>((resolve) => {
            finishSave = resolve;
          });
          calls.push("save");
          if (outcome === "fails") throw new Error("network down");
          serverState = {
            ...serverState,
            customPersonas: [{ id: "custom:p1", ...input, updatedAt: "2026-12-22T09:00:00Z" }],
          };
          return serverState;
        },
        async deleteCustom() {
          throw new Error("unexpected delete");
        },
      };
      const svc = new AssistantPersonasService(api);
      await svc.refresh();

      const saving = svc.saveCustom({ name: "Reviewer", prompt: "Point out risks." });
      const selecting = svc.select("preset:concise");
      assert.equal(svc.store.data.activePersonaId, "preset:balanced");
      assert.equal(svc.store.selectingId, "preset:concise");
      finishSave();
      const [saved, selected] = await Promise.all([saving, selecting]);

      assert.deepEqual(calls, ["save", "select preset:concise"]);
      assert.equal(selected.ok, true);
      assert.equal(saved.ok, outcome === "succeeds");
      assert.equal(Boolean(saved.error), outcome === "fails");
      assert.equal(svc.store.saving, false);
      assert.equal(svc.store.data.activePersonaId, "preset:concise");
      assert.equal(svc.store.data.customPersonas.length, outcome === "succeeds" ? 1 : 0);
      svc.dispose();
    });
  }

  it("changes the active persona only when the server confirms the switch", async () => {
    let confirm = (_state: AssistantPersonasState) => {};
    const svc = new AssistantPersonasService({
      ...unusedPort,
      get: async () => makeState(),
      select: () => new Promise((resolve) => (confirm = resolve)),
    });
    await svc.refresh();
    const selecting = svc.select("preset:concise");
    // A read that started before the reply must not undo it.
    const reading = svc.refresh({ silent: true });
    assert.equal(svc.store.data.activePersonaId, "preset:balanced");
    assert.equal(svc.store.selectingId, "preset:concise");
    confirm(makeState({ activePersonaId: "preset:concise" }));
    assert.deepEqual(await selecting, { ok: true });
    await reading;
    assert.equal(svc.store.data.activePersonaId, "preset:concise");
    assert.equal(svc.store.selectingId, "");
    svc.dispose();
  });

  for (const landed of [true, false]) {
    it(`rereads once when a switch reply is lost and the switch ${landed ? "was" : "was not"} saved`, async () => {
      let reads = 0;
      let saved = "preset:balanced";
      const svc = new AssistantPersonasService({
        ...unusedPort,
        get: async () => {
          reads++;
          return makeState({ activePersonaId: saved });
        },
        select: async (personaId) => {
          if (landed) saved = personaId;
          throw new DokodServerError("connection lost", 503, "UNAVAILABLE", true);
        },
      });
      await svc.refresh();
      const result = await svc.select("preset:concise");
      assert.equal(reads, 2);
      assert.equal(result.ok, landed);
      assert.equal(Boolean(result.error), !landed);
      assert.equal(svc.store.data.activePersonaId, saved);
      assert.equal(svc.store.selectingId, "");
      svc.dispose();
    });
  }

  it("marks a lost reply as unconfirmed when the readback also fails", async () => {
    const original = makeState();
    let reads = 0;
    const svc = new AssistantPersonasService({
      get: async () => {
        if (++reads > 1) throw new Error("readback failed");
        return original;
      },
      select: async () => {
        throw new DokodServerError("reply lost", 503, "UNAVAILABLE", true);
      },
      saveCustom: async () => original,
      deleteCustom: async () => original,
    });

    await svc.refresh();
    const result = await svc.select("preset:concise");

    assert.equal(result.ok, false);
    assert.equal(result.uncertain, true);
    assert.equal(svc.store.data.activePersonaId, original.activePersonaId);
    assert.equal(reads, 2);
  });

  it("sends only the newest of several waiting switches", async () => {
    const calls: string[] = [];
    const confirms: (() => void)[] = [];
    const svc = new AssistantPersonasService({
      ...unusedPort,
      get: async () => makeState(),
      select: (personaId) => {
        calls.push(personaId);
        return new Promise((resolve) => {
          confirms.push(() => resolve(makeState({ activePersonaId: personaId })));
        });
      },
    });
    await svc.refresh();
    const first = svc.select("preset:concise");
    const second = svc.select("preset:warm");
    const third = svc.select("preset:candid");
    confirms[0]?.();
    await Promise.all([first, second]);
    assert.equal(svc.store.data.activePersonaId, "preset:concise");
    assert.equal(svc.store.selectingId, "preset:candid");
    confirms[1]?.();
    assert.equal((await third).ok, true);
    assert.deepEqual(calls, ["preset:concise", "preset:candid"]);
    assert.equal(svc.store.data.activePersonaId, "preset:candid");
    svc.dispose();
  });
});
