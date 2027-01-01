import "../../../../scripts/transformTestTypes.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DokodClientError, DokodServerError, type ProactiveSuggestionsSettings } from "@dokod/sdk";
import {
  DEFAULT_PROACTIVE_SETTINGS,
  formatHourMinute,
  formatProactiveTimestamp,
  hasSelectedProactiveChannel,
  isProactiveSettingsDirty,
  isProactiveSuggestionReply,
  normalizeProactiveCategoryKey,
  proactiveCategoryTone,
  toProactiveSaveInput,
} from "./proactiveSuggestions.ts";
import { resolveAssistantSettingsSection } from "./settingsModal.ts";
import { AssistantProactiveSuggestionsService } from "../application/proactive-suggestions-service.ts";

describe("proactiveSuggestions domain", () => {

});

describe("AssistantProactiveSuggestionsService", () => {
  it("converges uncertain write failures by re-reading server truth", async () => {
    const persisted: ProactiveSuggestionsSettings = {
      ...DEFAULT_PROACTIVE_SETTINGS,
      enabled: true,
      frequencyPreset: "weekdays",
      hour: 10,
      minute: 30,
      deliverWeb: true,
      imConnectionIds: ["conn-1"],
    };
    let readCalls = 0;
    const svc = new AssistantProactiveSuggestionsService({
      async proactiveSuggestions() {
        readCalls += 1;
        return persisted;
      },
      async saveProactiveSuggestions() {
        throw new DokodClientError("Network unconfirmed", 0, "NETWORK_UNCONFIRMED", true);
      },
      async runProactiveSuggestionsNow() {},
    });
    const ok = await svc.save(toProactiveSaveInput(persisted));
    assert.equal(ok, true);
    assert.equal(readCalls, 1);
    assert.equal(svc.store.settings.enabled, true);
    assert.equal(svc.store.error, "");
  });

  it("exposes server errorCode on runNow and save without extra re-read on confirmed errors", async () => {
    let readCalls = 0;
    const svc = new AssistantProactiveSuggestionsService({
      async proactiveSuggestions() {
        readCalls += 1;
        return { ...DEFAULT_PROACTIVE_SETTINGS, enabled: true };
      },
      async saveProactiveSuggestions() {
        throw new DokodServerError("Computer not found", 200, "EXECUTION_PROFILE_COMPUTER_NOT_FOUND", false);
      },
      async runProactiveSuggestionsNow() {
        throw new DokodServerError("Assistant not ready", 200, "ASSISTANT_NOT_READY", false);
      },
    });
    await svc.refresh();
    assert.equal(readCalls, 1);

    const runOk = await svc.runNow();
    assert.equal(runOk, false);
    assert.equal(svc.store.errorCode, "ASSISTANT_NOT_READY");

    const toggleRes = await svc.setEnabled(false);
    assert.equal(toggleRes?.ok, false);
    assert.equal(toggleRes?.errorCode, "EXECUTION_PROFILE_COMPUTER_NOT_FOUND");
    assert.equal(svc.store.errorCode, "EXECUTION_PROFILE_COMPUTER_NOT_FOUND");
    // Confirmed business errors must not trigger an extra GET re-read.
    assert.equal(readCalls, 1);
  });
});
