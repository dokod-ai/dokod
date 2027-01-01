import type { DokodTransport } from "../transport/client.js";
import { DokodClientError } from "../transport/errors.js";
import type { Account, AccountMachineMinutes, AccountMachineMinutesUsage, AccountPlans, AccountSettings, AccountTokenUsage, AccountType } from "./models.js";

/** An integer of a reply; proto JSON writes an int64 as a string. */
const count = (value: unknown) => Number(value ?? "0");
const isCount = (n: number) => Number.isSafeInteger(n) && n >= 0;

const accountTypes: readonly string[] = ["member", "internal", "beta", "standard"];

function accountSettings(value: { billingPreviewOffered?: boolean; billingPreview?: boolean; promptSuggestionsEnabled?: boolean; unreadRecapEnabled?: boolean; aiDataConsentVersion?: number; accountType?: string; canCreateCloudComputer?: boolean }): AccountSettings {
  return {
    billingPreviewOffered: value.billingPreviewOffered ?? false,
    billingPreview: value.billingPreview ?? false,
    promptSuggestionsEnabled: value.promptSuggestionsEnabled ?? true,
    unreadRecapEnabled: value.unreadRecapEnabled ?? true,
    aiDataConsentVersion: value.aiDataConsentVersion ?? 0,
    accountType: accountTypes.includes(value.accountType ?? "") ? value.accountType as AccountType : "",
    canCreateCloudComputer: value.canCreateCloudComputer ?? true,
  };
}

export function createAccountClient(transport: DokodTransport<"account">) {
  const { api, transfer } = transport;
  return {
    async logout(signal: AbortSignal) {
      await api.logoutAccount(signal, { body: {} });
    },
    /** Deletes the signed-in account for good; `accountId` is the id `get` returned, so a page of another account deletes nothing. */
    async delete(accountId: string, signal: AbortSignal) {
      await api.deleteAccount(signal, { body: { accountId } });
    },
    get: (signal: AbortSignal) => api.getAccount<Account>(signal),
    /** Reads the caller's AccountSettings; never wakes a sandbox. */
    settings: async (signal: AbortSignal) => accountSettings(await api.getAccountSettings(signal)),
    /** Has machine minutes and plan limits apply to the caller before they apply to everyone, or stops it. */
    saveBillingPreview: async (enabled: boolean, signal: AbortSignal) =>
      accountSettings(await api.saveAccountBillingPreview(signal, { body: { enabled } })),
    /** Turns native next-prompt suggestions in the composer on or off for this account. */
    savePromptSuggestions: async (enabled: boolean, signal: AbortSignal) =>
      accountSettings(await api.saveAccountPromptSuggestions(signal, { body: { enabled } })),
    /** Has the main conversation's Agent sum up many unread replies, or stops it; a recap already written still shows. */
    saveUnreadRecap: async (enabled: boolean, signal: AbortSignal) =>
      accountSettings(await api.saveAccountUnreadRecap(signal, { body: { enabled } })),
    /** Agrees to one version (above 0) of the notice on sharing data with third-party AI. */
    grantAIDataConsent: async (version: number, signal: AbortSignal) =>
      accountSettings(await api.saveAccountAIDataConsent(signal, { body: { version } })),
    /** Withdraws that consent; without one nothing changes. */
    withdrawAIDataConsent: async (signal: AbortSignal) =>
      accountSettings(await api.saveAccountAIDataConsent(signal, { body: { version: 0 } })),
    async saveAvatar(image: Blob, parentSignal: AbortSignal): Promise<Account> {
      const signal = AbortSignal.any([
        parentSignal,
        AbortSignal.timeout(60_000),
      ]);
      if (
        image.type !== "image/png" ||
        !image.size ||
        image.size > 5 * 1024 * 1024
      )
        throw new DokodClientError("Invalid cropped avatar", 0, "INVALID_INPUT");
      const created = await api.createAccountAvatarUpload<{
        uploadId: string;
        uploadUrl: string;
        headers?: Record<string, string>;
      }>(signal, {
        body: {
          contentType: image.type,
          sizeBytes: String(image.size),
        },
      });
      if (
        typeof created.uploadId !== "string" ||
        !/^[A-Za-z0-9_-]{1,200}$/.test(created.uploadId)
      )
        throw new DokodClientError("Invalid avatar upload", 200, "INVALID_RESPONSE");
      const url = new URL(created.uploadUrl);
      if (url.protocol !== "https:" || url.username || url.password)
        throw new DokodClientError("Invalid avatar upload URL", 200, "INVALID_RESPONSE");
      const headers = new Headers({ "Content-Type": image.type });
      if (created.headers)
        for (const [key, value] of Object.entries(created.headers)) {
          if (
            typeof value !== "string" ||
            ["cookie", "authorization", "x-user-id"].includes(key.toLowerCase())
          )
            throw new DokodClientError("Invalid avatar upload header", 200, "INVALID_RESPONSE");
          headers.set(key, value);
        }
      const uploaded = await transfer(url.href, {
        method: "PUT",
        body: image,
        headers,
        credentials: "omit",
        redirect: "error",
        signal,
      });
      await uploaded.body?.cancel();
      if (!uploaded.ok) throw new DokodClientError("Avatar object upload failed", uploaded.status, "INVALID_RESPONSE");
      const completed = await api.completeAccountAvatarUpload<{ assetUrl: string }>(signal, {
        path: { uploadId: created.uploadId },
        body: { sizeBytes: String(image.size) },
      });
      const asset = new URL(completed.assetUrl);
      if (
        asset.protocol !== "https:" ||
        asset.username ||
        asset.password ||
        asset.search ||
        asset.hash
      )
        throw new DokodClientError("Invalid public avatar URL", 200, "INVALID_RESPONSE", true);
      const account = await api.updateAccountAvatar<Account>(signal, { body: { avatarUrl: asset.href } });
      if (
        typeof account.id !== "string" ||
        !account.id ||
        typeof account.displayName !== "string" ||
        typeof account.avatarUrl !== "string" ||
        !account.avatarUrl
      )
        throw new DokodClientError("Invalid updated Account", 200, "INVALID_RESPONSE", true);
      return account;
    },
    /** Reads the caller's machine minutes from saved usage; never wakes a computer. */
    async machineMinutes(signal: AbortSignal): Promise<AccountMachineMinutes> {
      const result = await api.getAccountMachineMinutes(AbortSignal.any([signal, AbortSignal.timeout(20_000)]));
      const allowance = count(result.allowanceMinutes);
      const used = count(result.usedMinutes);
      const left = count(result.leftMinutes);
      const overage = count(result.overageMinutes);
      const l = result.limits ?? {};
      const limits = {
        maxRunning: count(l.maxRunning), maxRetained: count(l.maxRetained), diskCapGib: count(l.diskCapGib),
        maxWeight: count(l.maxWeight), macos: l.macos === true, monthlyMinutes: count(l.monthlyMinutes),
      };
      const trialDays = count(result.trialDays);
      const counts = [allowance, used, left, overage, trialDays, limits.maxRunning, limits.maxRetained, limits.diskCapGib, limits.maxWeight, limits.monthlyMinutes];
      const windowEnd = typeof result.windowEnd === "string" && result.windowEnd ? result.windowEnd : null;
      const trialEndsAt = typeof result.trialEndsAt === "string" && result.trialEndsAt ? result.trialEndsAt : null;
      if (typeof result.plan !== "string" || !result.plan || !counts.every(isCount) || [windowEnd, trialEndsAt].some((at) => at !== null && Number.isNaN(Date.parse(at))))
        throw new DokodClientError("Invalid machine minutes", 200, "INVALID_RESPONSE");
      return {
        plan: result.plan, allowanceMinutes: allowance, usedMinutes: used, leftMinutes: left, exhausted: result.exhausted === true,
        enforced: result.enforced === true, overageMinutes: overage, windowEnd, trialDays, trialEndsAt, creditsShort: result.creditsShort === true,
        paidTrial: result.paidTrial === true, limits,
      };
    },
    /** Reads where the caller's machine minutes of the current window went, from saved usage; never wakes a computer. */
    async machineMinutesUsage(signal: AbortSignal, timeZone: string): Promise<AccountMachineMinutesUsage> {
      const result = await api.getAccountMachineMinutesUsage(AbortSignal.any([signal, AbortSignal.timeout(20_000)]), { query: { timeZone } });
      const days = (result.days ?? []).map((d) => ({ date: d.date ?? "", minutes: count(d.minutes) }));
      const computers = (result.computers ?? []).map((c) => ({
        computerId: c.computerId ?? "", name: c.name ?? "", spec: c.spec ?? "", minutes: count(c.minutes), weight: count(c.weight),
        runtimeMillis: count(c.runtimeMillis),
        periods: (c.periods ?? []).map((p) => ({
          startedAt: String(p.startedAt ?? ""), endedAt: String(p.endedAt ?? ""), minutes: count(p.minutes), ongoing: p.ongoing === true,
        })),
      }));
      const usage = {
        windowStart: typeof result.windowStart === "string" ? result.windowStart : "",
        windowEnd: typeof result.windowEnd === "string" && result.windowEnd ? result.windowEnd : null,
        allowanceMinutes: count(result.allowanceMinutes), usedMinutes: count(result.usedMinutes), overageMinutes: count(result.overageMinutes),
        overageCredits: typeof result.overageCredits === "string" && result.overageCredits ? result.overageCredits : "0",
        days, computers,
      };
      const counts = [usage.allowanceMinutes, usage.usedMinutes, usage.overageMinutes, ...days.map((d) => d.minutes), ...computers.flatMap((c) => [c.minutes, c.weight, c.runtimeMillis, ...c.periods.map((p) => p.minutes)])];
      if (Number.isNaN(Date.parse(usage.windowStart)) || (usage.windowEnd !== null && Number.isNaN(Date.parse(usage.windowEnd))) ||
        !counts.every(isCount) || !days.every((d) => d.date) || computers.some((c) => c.periods.some((p) => Number.isNaN(Date.parse(p.startedAt)) || Number.isNaN(Date.parse(p.endedAt)))))
        throw new DokodClientError("Invalid machine minutes usage", 200, "INVALID_RESPONSE");
      return usage;
    },
    /** Reads the tokens the caller's Agents used in the last days, from saved usage; never wakes a computer. */
    getTokenUsageOverview: api.getTokenUsageOverview,
    queryTokenUsage: api.queryTokenUsage,
    saveTokenUsageTimeZone: api.saveTokenUsageTimeZone,
    getRouterRunUsage: api.getRouterRunUsage,
    getTaskTokenUsage: api.getTaskTokenUsage,
    async tokenUsage(query: { days: 7 | 30; timeZone: string }, signal: AbortSignal): Promise<AccountTokenUsage> {
      const result = await api.getAccountTokenUsage(AbortSignal.any([signal, AbortSignal.timeout(20_000)]), { query });
      const tokens = (t: { input?: string; cacheWrite?: string; cacheRead?: string; output?: string } | null | undefined) => ({
        input: count(t?.input), cacheWrite: count(t?.cacheWrite), cacheRead: count(t?.cacheRead), output: count(t?.output),
      });
      const entries = (result.entries ?? []).map((e) => ({
        date: e.date ?? "", agentKey: e.agentKey ?? "", model: e.model ?? "", modelSourceKind: e.modelSourceKind ?? "", tokens: tokens(e.tokens),
      }));
      const conversations = (result.conversations ?? []).map((c) => ({
        threadId: c.threadId ?? "", origin: c.origin ?? "", title: c.title ?? "", subtaskCount: c.subtaskCount ?? 0, tokens: tokens(c.tokens),
      }));
      const { firstDate = "", lastDate = "" } = result;
      const counts = [...entries, ...conversations].flatMap((row) => Object.values(row.tokens)).concat(conversations.map((c) => c.subtaskCount));
      if (!firstDate || !lastDate || !counts.every(isCount))
        throw new DokodClientError("Invalid token usage", 200, "INVALID_RESPONSE");
      return { firstDate, lastDate, entries, conversations };
    },
    /** Reads the plan tiers on sale; public (no session needed) and never wakes a computer. */
    async plans(signal: AbortSignal): Promise<AccountPlans> {
      const result = await api.getAccountPlans(AbortSignal.any([signal, AbortSignal.timeout(20_000)]));
      const unitMemoryGib = count(result.unitMemoryGib);
      const overageUsdPerUnitHour = Number(result.overageUsdPerUnitHour);
      const tiers = (result.tiers ?? []).map((t) => ({
        plan: t.plan ?? "", monthlyMinutes: count(t.monthlyMinutes), signupMinutes: count(t.signupMinutes),
        trialDays: count(t.trialDays), idleDeletionDays: count(t.idleDeletionDays),
        maxRunning: count(t.maxRunning), maxRetained: count(t.maxRetained), diskCapGib: count(t.diskCapGib), diskTotalGib: count(t.diskTotalGib),
        paidTrialDiskTotalGib: count(t.paidTrialDiskTotalGib),
        maxWeight: count(t.maxWeight), macos: t.macos === true, defaultSizeHours: Number(t.defaultSizeHours ?? 0),
      }));
      const readable = tiers.every((t) => t.plan && [t.monthlyMinutes, t.signupMinutes, t.trialDays, t.idleDeletionDays, t.maxRunning, t.maxRetained, t.diskCapGib, t.diskTotalGib, t.paidTrialDiskTotalGib, t.maxWeight].every(isCount));
      const computerSizes = (result.computerSizes ?? []).map((s) => ({
        cpuCount: count(s.cpuCount), memoryMib: count(s.memoryMib), weight: count(s.weight), default: s.default === true,
        overageUsdPerHour: Number(s.overageUsdPerHour), minPlan: s.minPlan ?? "",
      }));
      const sized = computerSizes.every((s) => [s.cpuCount, s.memoryMib, s.weight].every((n) => Number.isSafeInteger(n) && n >= 1) && Number.isFinite(s.overageUsdPerHour) && s.overageUsdPerHour >= 0);
      if (!readable || !sized || !tiers.length || !Number.isSafeInteger(unitMemoryGib) || unitMemoryGib < 1 || !Number.isFinite(overageUsdPerUnitHour) || overageUsdPerUnitHour < 0)
        throw new DokodClientError("Invalid plans", 200, "INVALID_RESPONSE");
      return { unitMemoryGib, overageUsdPerUnitHour, tiers, computerSizes };
    },
    async credits(signal: AbortSignal) {
      const result = await api.getAccountCredits(AbortSignal.any([signal, AbortSignal.timeout(20_000)]));
      if (
        typeof result.accountId !== "string" ||
        !result.accountId.trim() ||
        typeof result.availableCredits !== "string" ||
        !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(result.availableCredits) ||
        typeof result.observedAt !== "string" ||
        !result.observedAt.trim() ||
        !Number.isFinite(Date.parse(result.observedAt))
      )
        throw new DokodClientError("Invalid credits", 200, "INVALID_RESPONSE");
      return {
        accountId: result.accountId,
        availableCredits: result.availableCredits,
        observedAt: result.observedAt,
      };
    },
  };
}
