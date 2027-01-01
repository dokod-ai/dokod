import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "../../../i18n") {
      return { url: "data:text/javascript,export const t=key=>key", shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { computerUnavailable, nextComputerName } = await import("./computer.ts");
hooks.deregister();

test("nextComputerName supplies a free number when the translation omits its placeholder", () => {
  const names = new Set(["云电脑", "云电脑 1", "云电脑 3"]);
  let calls = 0;
  assert.equal(nextComputerName(names, () => {
    assert.ok(++calls <= names.size + 1, "formatter did not converge");
    return "云电脑";
  }), "云电脑 2");
});

test("computerUnavailable names a suspended Cloud Computer and an offline Mac, and lets a sleeping one take work", () => {
  const deletion = (reason: string) => ({ scheduledDeletion: { reason } });
  assert.equal(computerUnavailable({ kind: "cloud", status: "paused", ...deletion("plan_limit") }), "suspended");
  assert.equal(computerUnavailable({ kind: "cloud", status: "paused", ...deletion("idle") }), null);
  assert.equal(computerUnavailable({ kind: "cloud", status: "paused" }), null);
  assert.equal(computerUnavailable({ kind: "local", status: "offline" }), "offline");
  assert.equal(computerUnavailable({ kind: "local", status: "ready" }), null);
});
