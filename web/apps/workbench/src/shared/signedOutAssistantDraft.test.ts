import "../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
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

const {
  bindSignedOutAssistantDraftAccount,
  clearBoundSignedOutAssistantDraft,
  clearSignedOutAssistantDraft,
  clearSignedOutLightTrialTurns,
  clearMainLightTrialPrelude,
  hasSeenCasualChatOpening,
  markCasualChatOpeningSeen,
  consumeSignedOutAssistantDraft,
  consumeSignedOutLightTrialTurns,
  peekSignedOutAssistantDraft,
  peekSignedOutLightTrialTurns,
  readMainLightTrialPrelude,
  SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY,
  SIGNED_OUT_ASSISTANT_DRAFT_TTL_MS,
  SIGNED_OUT_LIGHT_TRIAL_STORAGE_KEY,
  writeMainLightTrialPrelude,
  writeSignedOutAssistantDraft,
  writeSignedOutLightTrialTurns,
} = await import("./signedOutAssistantDraft.ts");
import type { SignedOutDraftStorage } from "./signedOutAssistantDraft.ts";

function createMemoryStorage(initial: Record<string, string> = {}): SignedOutDraftStorage & {
  dump(): Record<string, string>;
} {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

describe("signedOutAssistantDraft", () => {
  it("stages non-empty text, peeks within TTL, and clears immediately on consume", () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;

    assert.equal(writeSignedOutAssistantDraft("  帮我检查一下这个 PR  ", { storage, now: t0 }), true);
    assert.equal(
      peekSignedOutAssistantDraft({ storage, now: t0 + 60_000 }),
      "  帮我检查一下这个 PR  ",
    );
    // Peek must preserve the entry for OAuth return or signed-out reload.
    assert.ok(storage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY));

    // Bind to authenticated account before consuming.
    assert.equal(
      bindSignedOutAssistantDraftAccount("acc-1", { storage, now: t0 + 90_000 }),
      true,
    );

    // Consume returns the text once and clears storage immediately.
    assert.equal(
      consumeSignedOutAssistantDraft({ storage, now: t0 + 120_000, accountId: "acc-1" }),
      "  帮我检查一下这个 PR  ",
    );
    assert.equal(storage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
    assert.equal(
      consumeSignedOutAssistantDraft({ storage, now: t0 + 120_001, accountId: "acc-1" }),
      null,
    );
  });

  it("clears storage when writing blank text and clears stale draft when setItem fails", () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;

    writeSignedOutAssistantDraft("Keep this", { storage, now: t0 });
    assert.equal(writeSignedOutAssistantDraft("   \n\t  ", { storage, now: t0 + 10 }), false);
    assert.equal(storage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);

    // If updating from A to B throws QuotaExceededError, stale A must be removed and write returns false.
    writeSignedOutAssistantDraft("Old draft A", { storage, now: t0 });
    const failingStorage: SignedOutDraftStorage = {
      getItem: (k) => storage.getItem(k),
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: (k) => storage.removeItem(k),
    };
    assert.equal(writeSignedOutAssistantDraft("New draft B", { storage: failingStorage, now: t0 + 20 }), false);
    assert.equal(storage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
  });

  it("expires and clears entries older than TTL or malformed", () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;

    writeSignedOutAssistantDraft("Stale draft", { storage, now: t0 });
    assert.equal(
      peekSignedOutAssistantDraft({
        storage,
        now: t0 + SIGNED_OUT_ASSISTANT_DRAFT_TTL_MS + 1,
      }),
      null,
    );
    assert.equal(storage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);

    storage.setItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY, "{not-json");
    assert.equal(peekSignedOutAssistantDraft({ storage, now: t0 }), null);
    assert.equal(storage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);

    // Extreme future timestamp is rejected and cleaned up.
    storage.setItem(
      SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY,
      JSON.stringify({ text: "Future", savedAt: t0 + 5 * 60_000 }),
    );
    assert.equal(peekSignedOutAssistantDraft({ storage, now: t0 }), null);
    assert.equal(storage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
  });

  it("binds draft to the first authenticated account and clears on account switch or signed-out peek", () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;

    // 1. User A signs in -> binds draft to acc-A; same account keeps access until consumed.
    writeSignedOutAssistantDraft("Secret from A", { storage, now: t0 });
    assert.equal(bindSignedOutAssistantDraftAccount("acc-A", { storage, now: t0 + 100 }), true);
    assert.equal(bindSignedOutAssistantDraftAccount("acc-A", { storage, now: t0 + 200 }), true);
    assert.equal(
      peekSignedOutAssistantDraft({ storage, now: t0 + 300, accountId: "acc-A" }),
      "Secret from A",
    );

    // 2. Account B authenticates without A having consumed -> immediately invalidated and cleared.
    assert.equal(bindSignedOutAssistantDraftAccount("acc-B", { storage, now: t0 + 400 }), false);
    assert.equal(storage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);

    // 3. Direct non-owner consume also rejects and clears.
    writeSignedOutAssistantDraft("Secret from A again", { storage, now: t0 });
    assert.equal(bindSignedOutAssistantDraftAccount("acc-A", { storage, now: t0 + 100 }), true);
    assert.equal(
      consumeSignedOutAssistantDraft({ storage, now: t0 + 500, accountId: "acc-B" }),
      null,
    );
    assert.equal(storage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);

    // 4. Signed-out page peek or unauthenticated boot clears any account-bound draft,
    //    while keeping an unbound signed-out draft intact across signed-out reloads.
    writeSignedOutAssistantDraft("Signed out unbound", { storage, now: t0 });
    clearBoundSignedOutAssistantDraft({ storage, now: t0 + 100 });
    assert.equal(peekSignedOutAssistantDraft({ storage, now: t0 + 150 }), "Signed out unbound");

    bindSignedOutAssistantDraftAccount("acc-A", { storage, now: t0 + 200 });
    assert.equal(peekSignedOutAssistantDraft({ storage, now: t0 + 250 }), null);
    assert.equal(storage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
  });

  it("rejects and clears unbound drafts on authenticated peek or consume", () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;

    writeSignedOutAssistantDraft("Unbound draft", { storage, now: t0 });
    assert.equal(
      peekSignedOutAssistantDraft({ storage, now: t0 + 50, accountId: "acc-B" }),
      null,
    );
    assert.equal(storage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);

    writeSignedOutAssistantDraft("Unbound draft 2", { storage, now: t0 });
    assert.equal(
      consumeSignedOutAssistantDraft({ storage, now: t0 + 50, accountId: "acc-B" }),
      null,
    );
    assert.equal(storage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
  });

  it("persists signed-out light-trial turns and enforces account binding on consume", () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;
    const sampleTurns = [
      {
        id: "signed-out-trial-1",
        userText: "随便聊聊，你能帮我做什么",
        attachmentNames: [],
        source: "starter" as const,
        starterId: "casual-chat" as const,
        intentKind: "chat" as const,
        replyVariant: "casual-chat" as const,
      },
      {
        id: "signed-out-trial-2",
        userText: "手上事多，想几件一起做",
        attachmentNames: [],
        source: "starter" as const,
        starterId: "topic-parallel" as const,
        intentKind: "chat" as const,
        replyVariant: "topic-parallel" as const,
      },
    ];

    assert.equal(writeSignedOutLightTrialTurns(sampleTurns, { storage, now: t0 }), true);
    assert.deepEqual(peekSignedOutLightTrialTurns({ storage, now: t0 + 100 }), sampleTurns);

    // Simulates runtime.ts binding to the authenticated account on login.
    const raw = JSON.parse(storage.getItem(SIGNED_OUT_LIGHT_TRIAL_STORAGE_KEY)!);
    storage.setItem(
      SIGNED_OUT_LIGHT_TRIAL_STORAGE_KEY,
      JSON.stringify({ ...raw, accountId: "acc-A" }),
    );

    // Different account is rejected and clears the stored turns.
    assert.equal(
      consumeSignedOutLightTrialTurns({ storage, now: t0 + 200, accountId: "acc-B" }),
      null,
    );
    assert.equal(storage.getItem(SIGNED_OUT_LIGHT_TRIAL_STORAGE_KEY), null);

    // Matching account consumes once and clears immediately.
    writeSignedOutLightTrialTurns(sampleTurns, { storage, now: t0 });
    const raw2 = JSON.parse(storage.getItem(SIGNED_OUT_LIGHT_TRIAL_STORAGE_KEY)!);
    storage.setItem(
      SIGNED_OUT_LIGHT_TRIAL_STORAGE_KEY,
      JSON.stringify({ ...raw2, accountId: "acc-A" }),
    );
    assert.deepEqual(
      consumeSignedOutLightTrialTurns({ storage, now: t0 + 300, accountId: "acc-A" }),
      sampleTurns,
    );
    assert.equal(storage.getItem(SIGNED_OUT_LIGHT_TRIAL_STORAGE_KEY), null);
    clearSignedOutLightTrialTurns({ storage });
  });

  it("persists and isolates main-conversation light-trial preludes by account and threadId", () => {
    const storage = createMemoryStorage();
    const turns = [
      {
        id: "trial-1",
        userText: "随便聊聊，你能帮我做什么",
        attachmentNames: [],
        source: "starter" as const,
        starterId: "casual-chat" as const,
        intentKind: "chat" as const,
        replyVariant: "casual-chat" as const,
      },
      {
        id: "trial-2",
        userText: "帮我查 PR",
        attachmentNames: [],
        source: "manual" as const,
        intentKind: "task" as const,
        replyVariant: "custom-task" as const,
        offersSetup: true,
        offersSetupPlace: "cloud" as const,
      },
    ];

    assert.equal(writeMainLightTrialPrelude("acc-1", "thread-main-1", turns, { storage }), true);
    assert.deepEqual(readMainLightTrialPrelude("acc-1", "thread-main-1", { storage }), turns);
    // Resetting main creates a new threadId and must not inherit the old prelude.
    assert.equal(readMainLightTrialPrelude("acc-1", "thread-main-2", { storage }), null);
    assert.equal(readMainLightTrialPrelude("acc-2", "thread-main-1", { storage }), null);

    clearMainLightTrialPrelude("acc-1", { storage });
    assert.equal(readMainLightTrialPrelude("acc-1", "thread-main-1", { storage }), null);
  });
});
