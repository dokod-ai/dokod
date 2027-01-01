import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  DokodServerError,
  type DiscordClient,
  type DiscordRegistration,
  type FeishuClient,
  type FeishuResourceAuthorization,
  type SlackClient,
  type SlackRegistration,
  type TelegramClient,
  type TelegramManagedPairing,
  type TelegramRegistration,
} from "@dokod/sdk";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;}";
const SONNER_STUB_URL =
  "data:text/javascript,export const successMessages = []; export const toast = { success(message) { successMessages.push(message); } };";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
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
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith(".ts") && !parsed.pathname.includes("/node_modules/")) {
        const filePath = fileURLToPath(parsed);
        const transformed = esbuild.transformSync(readFileSync(filePath, "utf8"), {
          loader: "ts",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return { format: "module", source: transformed.code, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const { TelegramService } = await import("./telegram-service.ts");
const { SlackService, SlackAppUpdateService } = await import("./slack-service.ts");
const { DiscordService } = await import("./discord-service.ts");
const { FeishuResourcesService } = await import("./feishu-resources-service.ts");
const { RegistrationService } = await import("./registration-service.ts");
const { defaultSlackBotName } = await import("../domain/slack.ts");
const { successMessages } = await import(SONNER_STUB_URL) as { successMessages: string[] };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeTelegramRegistration(
  connectionId: string,
  username: string,
  status: TelegramRegistration["status"] = "connected",
): TelegramRegistration {
  return {
    connection: { connectionId },
    username,
    startUrl: "",
    status,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
}

function makeSlackRegistration(
  connectionId: string,
  displayName: string,
  status: SlackRegistration["status"] = "connected",
): SlackRegistration {
  return {
    connection: {
      connectionId,
      channel: "slack",
      externalTenantId: `T-${connectionId}`,
      principalKind: "account",
      principalId: "acc-1",
      displayName,
      status: status === "connected" ? "active" : "suspended",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
    appId: `A-${connectionId}`,
    teamId: `T-${connectionId}`,
    botUserId: status === "connected" ? `U-${connectionId}` : "",
    status,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    installUrl: "",
  };
}

const DISCORD_TOKEN = "MTAxMjM0NTY3ODkw.GhIjKl.abcdefghijklmnopqrstuvwxyz0123456789AB";

function makeDiscordRegistration(
  connectionId: string,
  overrides: Partial<DiscordRegistration> = {},
): DiscordRegistration {
  return {
    connection: { connectionId, displayName: "doko", status: "active" },
    applicationId: `app-${connectionId}`,
    botUserId: `bot-${connectionId}`,
    botUsername: "doko",
    ownerUserId: "owner-1",
    ownerUsername: "alice",
    lastError: "",
    lastConnectedAt: "",
    inviteUrl: `https://discord.com/oauth2/authorize?client_id=app-${connectionId}`,
    ...overrides,
  };
}

async function flushAsync() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("TelegramService managing vs create mode", () => {

  it("resumes active managed pairing on retry after poll error and marks NOT_FOUND as expired", async () => {
    const pairingId = "pair-019b7a2c-record-id";
    const startUrl = "https://t.me/DokodSetupBot?start=AbCdEf0123456789-_ZyXwVuTsRqPoNm";
    let startCalls = 0;
    let getCalls = 0;
    let nextGetError: Error | null = new DokodServerError("unavailable", 503, "UNAVAILABLE");
    const api: TelegramClient = {
      managedConfig: async () => ({ enabled: true }),
      startManaged: async () => {
        startCalls++;
        return {
          pairingId,
          startUrl,
          status: "waiting",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          connectionId: "",
          botUsername: "",
          lastError: "",
        };
      },
      getManaged: async () => {
        getCalls++;
        if (nextGetError) {
          const err = nextGetError;
          nextGetError = null;
          throw err;
        }
        return {
          pairingId,
          startUrl: "",
          status: "awaiting_bot",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          connectionId: "",
          botUsername: "",
          lastError: "",
        };
      },
      start: async () => {
        throw new Error("unexpected manual start");
      },
      get: async () => {
        throw new Error("unexpected manual get");
      },
      restart: async () => {
        throw new Error("unexpected manual restart");
      },
    };

    const service = new TelegramService(api, async () => {});
    service.open();
    await flushAsync();
    assert.equal(startCalls, 1);

    // Retry while pairing is active and unexpired polls the same pairingId in-place.
    await service.restartManaged();
    assert.equal(startCalls, 1);
    assert.equal(getCalls, 1);
    assert.ok(service.store.error.length > 0);
    assert.equal(service.store.managed?.pairingId, pairingId);

    // Subsequent retry succeeds and recovers awaiting_bot while keeping startUrl.
    await service.restartManaged();
    assert.equal(startCalls, 1);
    assert.equal(getCalls, 2);
    assert.equal(service.store.error, "");
    assert.equal(service.store.managed?.status, "awaiting_bot");
    assert.equal(service.store.managed?.startUrl, startUrl);

    // NOT_FOUND during poll transitions cleanly to expired without an error banner.
    nextGetError = new DokodServerError("not found", 404, "NOT_FOUND");
    await service.restartManaged();
    assert.equal(service.store.error, "");
    assert.equal(service.store.managed?.status, "expired");
    assert.equal(service.store.managed?.startUrl, "");

    service.close();
  });

  it("notifies onCredentialsReplaced and closes when replacing a revoked bot token in place", async () => {
    const replaced: string[] = [];
    const refreshed: Array<string | undefined> = [];
    const api: TelegramClient = {
      managedConfig: async () => ({ enabled: false }),
      startManaged: async () => {
        throw new Error("unexpected startManaged");
      },
      getManaged: async () => {
        throw new Error("unexpected getManaged");
      },
      start: async () => makeTelegramRegistration("tg-1", "my_bot", "connected"),
      get: async () => makeTelegramRegistration("tg-1", "my_bot", "connected"),
      restart: async () => makeTelegramRegistration("tg-1", "my_bot", "connected"),
    };
    const service = new TelegramService(
      api,
      async (id) => {
        refreshed.push(id);
      },
      (id) => {
        replaced.push(id);
      },
    );

    service.open("tg-1", { replacing: true });
    await flushAsync();
    assert.equal(service.store.open, true);
    assert.equal(service.store.replacing, true);
    assert.equal(service.store.registration?.connection.connectionId, "tg-1");

    service.changeToken("123456:NEW_VALID_TOKEN");
    const ok = await service.replaceCredentials();
    assert.equal(ok, true);
    assert.deepEqual(replaced, ["tg-1"]);
    assert.deepEqual(refreshed, ["tg-1", "tg-1"]);
    assert.equal(service.store.open, false);
    assert.equal(service.store.replacing, false);
    assert.equal(service.store.botToken, "");
  });

  it("surfaces receiver conflict on expired restart, prevents duplicate takeover submits, and recovers with takeOver", async () => {
    const calls: Array<{ id: string; takeOver?: boolean }> = [];
    let gate: ReturnType<typeof deferred<TelegramRegistration>> | null = null;
    const api: TelegramClient = {
      managedConfig: async () => ({ enabled: false }),
      startManaged: async () => {
        throw new Error("unexpected startManaged");
      },
      getManaged: async () => {
        throw new Error("unexpected getManaged");
      },
      start: async () => {
        throw new Error("unexpected start");
      },
      get: async () => makeTelegramRegistration("tg-1", "my_bot", "expired"),
      restart: async (id, _signal, options) => {
        calls.push({ id, takeOver: options?.takeOver });
        if (!options?.takeOver) {
          throw new DokodServerError("conflict", 409, "TELEGRAM_RECEIVER_CONFLICT");
        }
        gate = deferred<TelegramRegistration>();
        return gate.promise;
      },
    };
    const service = new TelegramService(api, async () => {});

    service.open("tg-1");
    await flushAsync();
    await service.restart();
    assert.deepEqual(calls, [{ id: "tg-1", takeOver: undefined }]);
    assert.equal(service.store.receiverConflict, true);
    assert.ok(service.store.error.length > 0);

    const first = service.restart({ takeOver: true });
    await service.restart({ takeOver: true });
    assert.equal(calls.length, 2);
    gate!.resolve({
      ...makeTelegramRegistration("tg-1", "my_bot", "pending"),
      startUrl: "https://t.me/my_bot?start=new-code",
    });
    await first;
    assert.equal(service.store.receiverConflict, false);
    assert.equal(service.store.error, "");
    assert.equal(service.store.registration?.startUrl, "https://t.me/my_bot?start=new-code");
    service.close();
  });
});

function unexpectedSlackClient(overrides: Partial<SlackClient>): SlackClient {
  const unexpected = (name: string) => async () => {
    throw new Error(`unexpected ${name}`);
  };
  return {
    start: unexpected("start"),
    get: unexpected("get"),
    restart: unexpected("restart"),
    updateApp: unexpected("updateApp"),
    oauthConfig: unexpected("oauthConfig"),
    startOAuth: unexpected("startOAuth"),
    ...overrides,
  } as SlackClient;
}

describe("SlackService managing vs create mode", () => {

});

describe("SlackAppUpdateService", () => {
  it("updates with the saved token, asks for a new one only when Slack refuses it, and keeps the install link", async () => {
    const updates: Array<{ id: string; token?: string }> = [];
    let next: () => Promise<SlackRegistration> = async () => makeSlackRegistration("sl-1", "Acme");
    const api = unexpectedSlackClient({
      updateApp: async (id, token) => {
        updates.push({ id, token });
        return next();
      },
    });
    const service = new SlackAppUpdateService(api);
    service.open("sl-1");

    assert.equal(await service.update(), "updated");
    assert.deepEqual(updates, [{ id: "sl-1", token: undefined }]);

    next = async () => {
      throw new DokodServerError("invalid", 200, "SLACK_CONFIGURATION_TOKEN_INVALID");
    };
    assert.equal(await service.update(), "failed");
    assert.equal(service.store.tokenRequired, true);
    assert.equal(service.store.error, "");

    // A new token is required and checked locally before calling the Server.
    assert.equal(await service.update(), "failed");
    assert.equal(service.store.error, "assistant.channels.slack.errors.configurationTokenFormat");
    service.changeToken("xoxe.xoxp-1-access");
    assert.equal(await service.update(), "failed");
    assert.equal(service.store.error, "assistant.channels.slack.errors.configurationAccessToken");
    assert.equal(updates.length, 2);

    service.changeToken("xoxe-1-also-refused");
    assert.equal(await service.update(), "failed");
    assert.equal(service.store.error, "assistant.channels.slack.errors.configurationTokenInvalid");

    next = async () => ({ ...makeSlackRegistration("sl-1", "Acme"), installUrl: "https://slack.com/reinstall" });
    service.changeToken(" xoxe-1-new ");
    assert.equal(await service.update(), "install");
    assert.deepEqual(updates.at(-1), { id: "sl-1", token: "xoxe-1-new" });
    assert.equal(service.store.tokenRequired, false);
    assert.equal(service.store.configurationToken, "");
    assert.equal(service.store.installUrl, "https://slack.com/reinstall");

    next = async () => {
      throw new DokodServerError("unavailable", 503, "UNAVAILABLE");
    };
    service.open("sl-1");
    assert.equal(await service.update(), "failed");
    assert.equal(service.store.error, "assistant.channels.slack.errors.unavailable");
    assert.equal(service.store.tokenRequired, false);

    next = async () => {
      throw new DokodServerError("reconnect", 200, "SLACK_APP_RECONNECT_REQUIRED");
    };
    assert.equal(await service.update(), "failed");
    assert.equal(service.store.error, "assistant.channels.slack.errors.reconnectRequired");
  });

  it("retries with the saved token after an entered one was used up by a failed update", async () => {
    const tokens: Array<string | undefined> = [];
    const outcomes = ["SLACK_CONFIGURATION_TOKEN_INVALID", "UNAVAILABLE"];
    const service = new SlackAppUpdateService(unexpectedSlackClient({
      updateApp: async (_id, token) => {
        tokens.push(token);
        const reason = outcomes.shift();
        if (reason) throw new DokodServerError("failed", 200, reason);
        return makeSlackRegistration("sl-1", "Acme");
      },
    }));
    service.open("sl-1");
    await service.update();
    service.changeToken("xoxe-1-new");
    assert.equal(await service.update(), "failed");
    assert.equal(service.store.error, "assistant.channels.slack.errors.unavailable");
    assert.equal(await service.update(), "updated");
    assert.deepEqual(tokens, [undefined, "xoxe-1-new", undefined]);
  });

  it("ignores an update that settles after the dialog closed", async () => {
    const gate = deferred<SlackRegistration>();
    const api = unexpectedSlackClient({ updateApp: () => gate.promise });
    const service = new SlackAppUpdateService(api);
    service.open("sl-1");
    const pending = service.update();
    assert.equal(service.store.busy, true);
    service.close();
    gate.resolve({ ...makeSlackRegistration("sl-1", "Acme"), installUrl: "https://slack.com/reinstall" });
    assert.equal(await pending, "failed");
    assert.equal(service.store.installUrl, "");
    assert.equal(service.store.busy, false);
  });
});

describe("TelegramService token validation", () => {
  it("validates token length and format locally, preserves input on failure, clears on success", async () => {
    let startCalls = 0;
    let nextStart: (() => Promise<TelegramRegistration>) | null = null;
    const api: TelegramClient = {
      managedConfig: async () => ({ enabled: false }),
      startManaged: async () => {
        throw new Error("unexpected startManaged");
      },
      getManaged: async () => {
        throw new Error("unexpected getManaged");
      },
      start: async () => {
        startCalls++;
        if (!nextStart) throw new Error("unexpected start");
        return nextStart();
      },
      get: async () => makeTelegramRegistration("tg-1", "my_bot"),
      restart: async () => makeTelegramRegistration("tg-1", "my_bot"),
    };
    const service = new TelegramService(api, async () => {});
    service.open();
    await flushAsync();

    // Format error caught locally and preserves input.
    service.changeToken("not a token😀");
    await service.submit();
    assert.equal(startCalls, 0);
    assert.equal(service.store.error, "assistant.channels.telegram.errors.tokenFormat");
    assert.equal(service.store.botToken, "not a token😀");

    // Length > 256 caught locally.
    const longToken = `123456:${"a".repeat(251)}`;
    service.changeToken(longToken);
    assert.equal(service.store.error, "");
    await service.submit();
    assert.equal(startCalls, 0);
    assert.equal(service.store.error, "assistant.channels.telegram.errors.tokenTooLong");
    assert.equal(service.store.botToken, longToken);

    // Server error preserves input for editing.
    service.changeToken("123456:ABC-DEF_valid");
    nextStart = async () => {
      throw new DokodServerError("denied", 403, "PERMISSION_DENIED");
    };
    await service.submit();
    assert.equal(startCalls, 1);
    assert.equal(service.store.botToken, "123456:ABC-DEF_valid");
    assert.equal(service.store.error, "assistant.channels.telegram.pollingErrors.credentialsInvalid");

    // Success clears input.
    nextStart = async () => makeTelegramRegistration("tg-1", "my_bot", "pending");
    await service.submit();
    assert.equal(startCalls, 2);
    assert.equal(service.store.botToken, "");
    assert.equal(service.store.error, "");

    service.close();
  });
});

describe("FeishuResourcesService authorization", () => {
  const connected: FeishuResourceAuthorization = {
    connectionId: "fs-1",
    status: "connected",
    verificationUri: "",
    expiresAt: "",
    intervalSeconds: 0,
    scopes: [],
    actionUrl: "",
    tenantScopes: [],
    missingScopes: [],
    flowStatus: "",
  };

  for (const previousStatus of ["unauthorized", "connected"] as const) {
    it(`announces a completed authorization once after a ${previousStatus} grant`, async (context) => {
      successMessages.length = 0;
      context.mock.timers.enable({ apis: ["setTimeout"] });
      const flushRequest = () => new Promise<void>((resolve) => setImmediate(resolve));
      let authorization: FeishuResourceAuthorization = { ...connected, status: previousStatus };
      const service = new FeishuResourcesService({
        authorization: async () => authorization,
        start: async () => ({
          ...authorization,
          flowStatus: "pending",
          verificationUri: "https://accounts.feishu.cn/authorize",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          intervalSeconds: 1,
        }),
        poll: async () => (authorization = connected),
      } as FeishuClient);
      context.after(() => service.dispose());

      service.open("fs-1");
      await flushRequest();
      service.authorize();
      await flushRequest();
      assert.equal(service.store.authorization?.flowStatus, "pending");
      assert.deepEqual(successMessages, []);

      context.mock.timers.tick(1_000);
      await flushRequest();
      assert.equal(service.store.authorization?.status, "connected");
      assert.deepEqual(successMessages, ["assistant.channels.feishuResources.status.connected"]);

      service.retry();
      await flushRequest();
      service.close();
      service.open("fs-1");
      await flushRequest();
      assert.equal(successMessages.length, 1);
    });
  }

  it("validates count, length, format locally and maps server INVALID_ARGUMENT instead of pollFailed", async () => {
    let startCalls = 0;
    let startError: Error | null = null;
    const api: FeishuClient = {
      registrations: {
        start: async () => {
          throw new Error("unexpected");
        },
        get: async () => {
          throw new Error("unexpected");
        },
      },
      authorization: async () => connected,
      start: async () => {
        startCalls++;
        if (startError) throw startError;
        return connected;
      },
      poll: async () => connected,
    };
    const service = new FeishuResourcesService(api);
    service.open("fs-1", "feishu");
    await flushAsync();

    // Invalid characters / format caught locally.
    service.changeAdditionalScopes("中文权限😀");
    service.extend();
    assert.equal(startCalls, 0);
    assert.equal(service.store.error, "assistant.channels.feishuResources.errors.invalidScopes");

    // Editing clears prior error.
    service.changeAdditionalScopes(`calendar:${"a".repeat(250)}`);
    assert.equal(service.store.error, "");
    service.extend();
    assert.equal(startCalls, 0);
    assert.equal(service.store.error, "assistant.channels.feishuResources.errors.scopeTooLong");

    // > 128 scopes caught locally.
    const tooMany = Array.from({ length: 129 }, (_, idx) => `drive:file_${idx}:read`).join(" ");
    service.changeAdditionalScopes(tooMany);
    service.extend();
    assert.equal(startCalls, 0);
    assert.equal(service.store.error, "assistant.channels.feishuResources.errors.tooManyScopes");

    // Server INVALID_ARGUMENT maps to invalidScopes instead of pollFailed.
    service.changeAdditionalScopes("calendar:calendar:readonly");
    startError = new DokodServerError("invalid", 400, "INVALID_ARGUMENT");
    service.extend();
    await flushAsync();
    assert.equal(startCalls, 1);
    assert.equal(service.store.error, "assistant.channels.feishuResources.errors.invalidScopes");

    service.dispose();
  });
});

describe("Channel modal write abort isolation", () => {
  it("TelegramService keeps writes alive across close, refreshes & deduplicates on reopen, and aborts startManaged", async () => {
    const writeSignals: AbortSignal[] = [];
    const managedSignals: AbortSignal[] = [];
    const refreshed: Array<string | undefined> = [];
    const replaced: string[] = [];
    let gate = deferred<TelegramRegistration>();
    const api: TelegramClient = {
      managedConfig: async () => ({ enabled: true }),
      startManaged: (s) => { managedSignals.push(s); return deferred<TelegramManagedPairing>().promise; },
      getManaged: async () => { throw new Error("unexpected"); },
      start: (_tok, s) => { writeSignals.push(s); return gate.promise; },
      get: async () => makeTelegramRegistration("tg-1", "my_bot", "connected"),
      restart: (_id, s) => { writeSignals.push(s); return gate.promise; },
    };
    const svc = new TelegramService(api, async (id) => { refreshed.push(id); }, (id) => replaced.push(id));

    svc.open();
    await flushAsync();
    svc.close();
    assert.equal(managedSignals[0]?.aborted, true);

    // submit: close does not abort, reopening while in flight blocks duplicate submit, completion refreshes & notifies.
    svc.open();
    svc.switchMode("manual");
    svc.changeToken("123456:VALID_TOKEN");
    const p1 = svc.submit();
    svc.close();
    assert.equal(writeSignals[0]?.aborted, false);
    svc.open();
    assert.equal(svc.store.busy, true);
    svc.switchMode("manual");
    svc.changeToken("123456:DUP_TOKEN");
    await svc.submit();
    assert.equal(writeSignals.length, 1);
    gate.resolve(makeTelegramRegistration("tg-1", "my_bot", "connected"));
    await p1;
    assert.deepEqual(refreshed, ["tg-1"]);
    assert.deepEqual(replaced, ["tg-1"]);

    // replaceCredentials + restart survive close and refresh on completion.
    gate = deferred<TelegramRegistration>();
    svc.open("tg-1", { replacing: true });
    await flushAsync();
    svc.changeToken("123456:NEW_TOKEN");
    const p2 = svc.replaceCredentials();
    svc.close();
    assert.equal(writeSignals[1]?.aborted, false);
    gate.resolve(makeTelegramRegistration("tg-1", "my_bot", "connected"));
    assert.equal(await p2, false);
    assert.equal(replaced.length, 2);

    gate = deferred<TelegramRegistration>();
    svc.open("tg-1");
    await flushAsync();
    const p3 = svc.restart();
    svc.close();
    assert.equal(writeSignals[2]?.aborted, false);
    gate.resolve(makeTelegramRegistration("tg-1", "my_bot", "connected"));
    await p3;
    assert.equal(refreshed.at(-1), "tg-1");
    svc.dispose();
  });

  it("SlackService keeps writes alive across close, refreshes & deduplicates across remount, and rechecks generation after refresh", async () => {
    const signals: AbortSignal[] = [];
    const refreshed: Array<string | undefined> = [];
    let gate = deferred<SlackRegistration>();
    let refreshGate: ReturnType<typeof deferred<void>> | null = null;
    const api = unexpectedSlackClient({
      start: (_input, s) => { signals.push(s); return gate.promise; },
      get: async () => makeSlackRegistration("sl-1", "Acme", "connected"),
      restart: (_id, s) => { signals.push(s); return gate.promise; },
    });
    const refresh = async (id?: string) => { refreshed.push(id); if (refreshGate) await refreshGate.promise; };
    const svc = new SlackService(api, refresh);

    // submit: close does not abort; a remounted SlackService sharing `api` is blocked until first settles, and completion refreshes.
    svc.open();
    svc.changeToken("xoxe-1-valid");
    const p1 = svc.submit();
    svc.close();
    assert.equal(signals[0]?.aborted, false);
    const reopened = new SlackService(api, refresh);
    reopened.open();
    assert.equal(reopened.store.busy, true);
    reopened.changeToken("xoxe-1-dup");
    await reopened.submit();
    assert.equal(signals.length, 1);
    gate.resolve(makeSlackRegistration("sl-1", "Acme", "connected"));
    await p1;
    assert.deepEqual(refreshed, ["sl-1"]);
    reopened.dispose();

    // retry survives close; closing during await refresh() aborts stale completion.
    gate = deferred<SlackRegistration>();
    refreshGate = deferred<void>();
    svc.open("sl-1");
    await flushAsync();
    const p3 = svc.retry();
    assert.equal(signals[1]?.aborted, false);
    gate.resolve(makeSlackRegistration("sl-1", "Acme", "connected"));
    await flushAsync();
    svc.close();
    // Reopening while refresh is still in flight clears busy once refresh finishes so submit is not stuck.
    const duringRefresh = new SlackService(api, refresh);
    duringRefresh.open();
    assert.equal(duringRefresh.store.busy, true);
    refreshGate.resolve();
    await p3;
    await flushAsync();
    assert.equal(svc.store.open, false);
    assert.equal(duringRefresh.store.busy, false);
    assert.equal(duringRefresh.store.error, "");
    duringRefresh.dispose();

    // Failing write observed by a reopened modal surfaces the error without unhandledRejection.
    refreshGate = null;
    gate = deferred<SlackRegistration>();
    svc.open();
    svc.changeToken("xoxe-1-valid");
    const p4 = svc.submit();
    svc.close();
    const onFail = new SlackService(api, refresh);
    onFail.open();
    assert.equal(onFail.store.busy, true);
    gate.reject(new DokodServerError("unavailable", 503, "UNAVAILABLE"));
    await p4;
    await flushAsync();
    assert.equal(onFail.store.busy, false);
    assert.ok(onFail.store.error.length > 0);
    onFail.dispose();
    svc.dispose();
  });
});

describe("DiscordService", () => {
  const unexpected = async () => {
    throw new Error("unexpected call");
  };

  it("connects at once with a valid token and shows the owner it is bound to", async () => {
    const starts: string[] = [];
    const refreshed: Array<string | undefined> = [];
    const api = {
      start: async (token: string) => {
        starts.push(token);
        return makeDiscordRegistration("dc-1");
      },
      get: unexpected,
      replaceCredentials: unexpected,
    } as unknown as DiscordClient;
    const service = new DiscordService(api, async (id) => {
      refreshed.push(id);
    });
    service.open();

    // A copied Application ID or Client Secret is caught before calling the Server.
    service.changeToken("123456789012345678");
    await service.submit();
    assert.deepEqual(starts, []);
    assert.equal(service.store.error, "assistant.channels.discord.errors.tokenFormat");

    service.changeToken(` ${DISCORD_TOKEN} `);
    await service.submit();
    assert.deepEqual(starts, [DISCORD_TOKEN]);
    assert.equal(service.store.botToken, "");
    assert.equal(service.store.busy, false);
    assert.equal(service.store.error, "");
    assert.equal(service.store.registration?.ownerUsername, "alice");
    assert.equal(service.store.registration?.connection.connectionId, "dc-1");
    // Nothing to wait for: the page list is refreshed with the new connection right away.
    assert.deepEqual(refreshed, ["dc-1"]);
    service.dispose();
  });

  it("replaces the token in place, reports a token from another application, and closes once saved", async () => {
    const replaced: Array<{ id: string; token: string }> = [];
    const notified: string[] = [];
    let refusal: Error | null = new DokodServerError("mismatch", 200, "DISCORD_CREDENTIALS_CONNECTION_MISMATCH");
    const api = {
      start: unexpected,
      get: async () => makeDiscordRegistration("dc-1", { lastError: "credentials_invalid" }),
      replaceCredentials: async (id: string, token: string) => {
        replaced.push({ id, token });
        if (refusal) throw refusal;
        return makeDiscordRegistration("dc-1");
      },
    } as unknown as DiscordClient;
    const service = new DiscordService(api, async () => {}, (id) => notified.push(id));
    service.open("dc-1", { replacing: true });
    await flushAsync();
    assert.equal(service.store.replacing, true);
    assert.equal(service.store.registration?.ownerUsername, "alice");

    await service.replaceCredentials();
    assert.deepEqual(replaced, []);

    service.changeToken(DISCORD_TOKEN);
    await service.replaceCredentials();
    assert.deepEqual(replaced, [{ id: "dc-1", token: DISCORD_TOKEN }]);
    assert.equal(service.store.error, "assistant.channels.discord.errors.credentialsConnectionMismatch");
    assert.equal(service.store.replacing, true);
    assert.equal(service.store.botToken, DISCORD_TOKEN);
    assert.deepEqual(notified, []);

    refusal = null;
    await service.replaceCredentials();
    assert.deepEqual(notified, ["dc-1"]);
    assert.equal(service.store.open, false);
    assert.equal(service.store.replacing, false);
    assert.equal(service.store.botToken, "");
    service.dispose();
  });
});

describe("RegistrationService", () => {
  it("reuses a still-live pending registration across close/reopen and polls immediately", async () => {
    const started: string[] = [];
    const polled: string[] = [];
    const bound: string[] = [];
    let currentStatus: "pending" | "done" = "pending";
    const expiresAt = new Date(Date.now() + 600_000).toISOString();
    const service = new RegistrationService(
      {
        start: async (brand) => {
          started.push(brand);
          return {
            id: `reg-${started.length}`,
            status: "pending",
            verificationUri: `https://dokod.example/v1/channels/feishu/registrations/reg-${started.length}/open`,
            intervalSeconds: 60,
            expiresAt,
            connection: null,
            lastError: "",
          };
        },
        get: async (id) => {
          polled.push(id);
          return {
            id,
            status: currentStatus,
            verificationUri: `https://dokod.example/v1/channels/feishu/registrations/${id}/open`,
            intervalSeconds: 60,
            expiresAt,
            connection: currentStatus === "done" ? { id: "conn-1", displayName: "My Bot" } : null,
            lastError: "",
          };
        },
      },
      async (connection) => {
        bound.push(connection.id);
      },
    );

    service.open("feishu");
    await flushAsync();
    assert.deepEqual(started, ["feishu"]);
    assert.equal(service.store.status, "pending");
    assert.equal(service.store.registration?.id, "reg-1");

    // Closing then reopening keeps reg-1 and checks its status right away
    // instead of creating a duplicate registration.
    service.close();
    service.open("feishu");
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(started, ["feishu"]);
    assert.deepEqual(polled, ["reg-1"]);
    assert.equal(service.store.registration?.id, "reg-1");

    // If the backend completed reg-1 while the dialog was closed, reopening
    // picks up the committed binding immediately.
    service.close();
    currentStatus = "done";
    service.open("feishu");
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(started, ["feishu"]);
    assert.deepEqual(polled, ["reg-1", "reg-1"]);
    assert.deepEqual(bound, ["conn-1"]);
    assert.equal(service.store.status, "done");
    service.dispose();
  });

  it("starts a fresh registration when reopening after the previous one already appeared in bindings", async () => {
    const started: string[] = [];
    const polled: string[] = [];
    const bound: string[] = [];
    const known = new Set<string>();
    let reg1Status: "pending" | "done" = "pending";
    const expiresAt = new Date(Date.now() + 600_000).toISOString();
    const service = new RegistrationService(
      {
        start: async (brand) => {
          started.push(brand);
          return {
            id: `reg-${started.length}`,
            status: "pending",
            verificationUri: `https://dokod.example/v1/channels/feishu/registrations/reg-${started.length}/open`,
            intervalSeconds: 60,
            expiresAt,
            connection: null,
            lastError: "",
          };
        },
        get: async (id) => {
          polled.push(id);
          return {
            id,
            status: id === "reg-1" ? reg1Status : "pending",
            verificationUri: `https://dokod.example/v1/channels/feishu/registrations/${id}/open`,
            intervalSeconds: 60,
            expiresAt,
            connection: id === "reg-1" && reg1Status === "done" ? { id: "conn-1", displayName: "Bot 1" } : null,
            lastError: "",
          };
        },
      },
      async (connection) => {
        bound.push(connection.id);
      },
      (connectionId) => known.has(connectionId),
    );

    service.open("feishu");
    await flushAsync();
    service.close();

    // Backend completed reg-1 and realtime bindings push already showed conn-1
    // in the channel list; opening the dialog again is for adding another bot.
    reg1Status = "done";
    known.add("conn-1");
    service.open("feishu");
    await new Promise((resolve) => setTimeout(resolve, 15));

    assert.deepEqual(polled, ["reg-1"]);
    assert.deepEqual(started, ["feishu", "feishu"]);
    assert.deepEqual(bound, []);
    assert.equal(service.store.status, "pending");
    assert.equal(service.store.registration?.id, "reg-2");
    service.dispose();
  });

  for (const reopen of [false, true]) {
    it(`reports success when the bindings push lists the bot before the poll sees it (${reopen ? "reopened" : "never closed"})`, async () => {
      const started: string[] = [];
      const polled: string[] = [];
      const bound: string[] = [];
      const known = new Set<string>();
      let status: "pending" | "done" = "pending";
      const expiresAt = new Date(Date.now() + 600_000).toISOString();
      const registration = (id: string) => ({
        id,
        status,
        verificationUri: `https://dokod.example/v1/channels/feishu/registrations/${id}/open`,
        intervalSeconds: 0.05,
        expiresAt,
        connection: status === "done" ? { id: "conn-1", displayName: "My Bot" } : null,
        lastError: "",
      });
      const service = new RegistrationService(
        {
          start: async (brand) => {
            started.push(brand);
            return registration(`reg-${started.length}`);
          },
          get: async (id) => {
            polled.push(id);
            return registration(id);
          },
        },
        async (connection) => {
          bound.push(connection.id);
        },
        (connectionId) => known.has(connectionId),
      );

      service.open("feishu");
      await flushAsync();
      if (reopen) {
        service.close();
        service.open("feishu");
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.deepEqual(polled, ["reg-1"]);
      }

      status = "done";
      known.add("conn-1");
      await new Promise((resolve) => setTimeout(resolve, 150));

      assert.deepEqual(started, ["feishu"]);
      assert.deepEqual(bound, ["conn-1"]);
      assert.equal(service.store.status, "done");
      assert.equal(service.store.registration?.id, "reg-1");
      service.dispose();
    });
  }

});
