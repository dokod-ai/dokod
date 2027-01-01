import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) {
        return { url: candidate.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { setLocalReadCacheAccount } = await import("../localReadCache.ts");
const {
  buildRouterModelSwitchPatch,
  carryReasoningEffort,
  pickDefaultAgentModel,
  recallAgentModel,
  rememberAgentModel,
} = await import("./defaultModelSelection.ts");

describe("carryReasoningEffort", () => {

});

describe("buildRouterModelSwitchPatch", () => {
});

describe("rememberAgentModel / recallAgentModel", () => {
});

describe("pickDefaultAgentModel", () => {
  it("never chooses a model the plan does not include, whoever recommends it", () => {
    const official = {
      value: "official",
      kind: "official_subscription",
      defaultModelId: "fable",
      models: [
        { value: "fable", extraUsage: "off" as const },
        { value: "mythos", extraUsage: "on" as const },
        { value: "opus" },
      ],
    };
    const recommended = { modelSourceId: "official", model: "mythos" };
    assert.deepEqual(pickDefaultAgentModel([official], { recommended }), { modelSourceId: "official", model: "opus" });
    assert.equal(pickDefaultAgentModel([{ ...official, models: official.models.slice(0, 2) }], { recommended }), null);
  });
});
