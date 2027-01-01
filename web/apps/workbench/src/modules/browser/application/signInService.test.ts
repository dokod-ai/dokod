import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import type { BrowserSignInRequest } from "@dokod/sdk";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "../../../i18n") return { url: "data:text/javascript,export const t = (key) => key;", shortCircuit: true };
    if (specifier === "../../../shared/errors") {
      return { url: "data:text/javascript,export const errorMessage = (error) => error.message;", shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { BrowserSignInService } = await import("./signInService.ts");

const request = (state: BrowserSignInRequest["state"]): BrowserSignInRequest => ({
  id: "ask", local: false, tabId: "tab", contextId: "ctx", url: "https://example.com/", reason: "To read", state, continuation: "",
});

test("a lost answer counts once the Server has it", async () => {
  let known = request("pending");
  let arrives = false;
  const service = new BrowserSignInService({
    signInRequest: async () => known,
    answerSignInRequest: async (_, outcome) => {
      if (arrives) known = request(outcome);
      throw new Error("offline");
    },
  });
  await service.refreshRequest("ask");
  assert.equal(await service.answer("ask", "declined"), false);
  assert.deepEqual([service.store.answerErrors.ask, service.store.answeringIds.ask], ["offline", undefined]);
  arrives = true;
  assert.equal(await service.answer("ask", "declined"), true);
  assert.deepEqual([service.store.answerErrors.ask, service.store.requests.ask!.state], [undefined, "declined"]);
});

test("an older read does not bring an answered request back", async () => {
  let finish: (value: BrowserSignInRequest) => void = () => {};
  const service = new BrowserSignInService({
    signInRequest: () => new Promise((resolve) => (finish = resolve)),
    answerSignInRequest: async (_, outcome) => request(outcome),
  });
  service.ensureRequest("ask");
  const read = service.refreshRequest("ask");
  assert.equal(await service.answer("ask", "imported"), true);
  finish(request("pending"));
  await new Promise((resolve) => setImmediate(resolve));
  finish(request("pending"));
  await read;
  assert.equal(service.store.requests.ask!.state, "imported");
  assert.equal(service.store.loadingIds.ask, undefined);
});
