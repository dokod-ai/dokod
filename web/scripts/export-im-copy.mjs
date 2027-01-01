#!/usr/bin/env node
// Export compact IM copy snapshots from the Web workbench i18n source of truth
// into contracts/client/ so backend generators consume JSON contracts instead of
// importing Web TypeScript sources directly.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import {
  failureMessageKeys,
  failurePlanUrl,
  failuresWithPlanLink,
  failuresWithTopUp,
} from "../apps/workbench/src/shared/chat/failureKeys.ts";
import { deCommon } from "../apps/workbench/src/i18n/locales/de.common.ts";
import { enCommon } from "../apps/workbench/src/i18n/locales/en.common.ts";
import { esCommon } from "../apps/workbench/src/i18n/locales/es.common.ts";
import { frCommon } from "../apps/workbench/src/i18n/locales/fr.common.ts";
import { itCommon } from "../apps/workbench/src/i18n/locales/it.common.ts";
import { jaCommon } from "../apps/workbench/src/i18n/locales/ja.common.ts";
import { koCommon } from "../apps/workbench/src/i18n/locales/ko.common.ts";
import { ptBRCommon } from "../apps/workbench/src/i18n/locales/pt-BR.common.ts";
import { ruCommon } from "../apps/workbench/src/i18n/locales/ru.common.ts";
import { trCommon } from "../apps/workbench/src/i18n/locales/tr.common.ts";
import { zhCNCommon } from "../apps/workbench/src/i18n/locales/zh-CN.common.ts";
import { zhTWCommon } from "../apps/workbench/src/i18n/locales/zh-TW.common.ts";

const localeBundles = [
  ["de", deCommon],
  ["en", enCommon],
  ["es", esCommon],
  ["fr", frCommon],
  ["it", itCommon],
  ["ja", jaCommon],
  ["ko", koCommon],
  ["pt-BR", ptBRCommon],
  ["ru", ruCommon],
  ["tr", trCommon],
  ["zh-CN", zhCNCommon],
  ["zh-TW", zhTWCommon],
];

const contractsClientDir = new URL("../../contracts/client/", import.meta.url);
const failureMessagesPath = new URL("im-turn-failure-messages.json", contractsClientDir);
const workingStatusPath = new URL("im-working-status-copy.json", contractsClientDir);

const keyPrefix = "common.chat.failures.";
const workingStatuses = [
  ["WorkingThinking", "thinking"],
  ["WorkingSummarizing", "synthesizing"],
  ["WorkingReply", "preparingReply"],
  ["WorkingWaiting", "waitingApproval"],
  ["WorkingWebSearch", "searchingWeb"],
  ["WorkingWebRead", "readingWeb"],
  ["WorkingBrowser", "usingBrowser"],
  ["WorkingCommand", "runningCommand"],
  ["WorkingFileRead", "readingFiles"],
  ["WorkingFileSearch", "searchingFiles"],
  ["WorkingFileEdit", "editingFiles"],
  ["WorkingImage", "generatingImage"],
  ["WorkingSkill", "usingSkill"],
  ["WorkingPlan", "updatingPlan"],
  ["WorkingDelegation", "delegatingTask"],
  ["WorkingTool", "runningTool"],
];

function buildTurnFailureSnapshot() {
  if (!Object.hasOwn(failureMessageKeys, "FAILURE_CLASS_UNKNOWN")) {
    throw new Error("Missing FAILURE_CLASS_UNKNOWN in failureMessageKeys");
  }
  const sortedFailureClasses = Object.entries(failureMessageKeys)
    .map(([failureClass, i18nKey]) => {
      if (!/^FAILURE_CLASS_[A-Z0-9_]+$/u.test(failureClass)) {
        throw new Error(`Invalid FailureClass name: ${failureClass}`);
      }
      if (!i18nKey.startsWith(keyPrefix)) {
        throw new Error(`Unexpected failure i18n key for ${failureClass}: ${i18nKey}`);
      }
      return [failureClass, i18nKey.slice(keyPrefix.length), i18nKey];
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const resetsAt = {};
  const messages = {};

  for (const [locale, bundle] of localeBundles) {
    const failures = bundle.chat?.failures;
    if (!failures || typeof failures !== "object") {
      throw new Error(`Missing ${locale} chat.failures`);
    }
    const resetsAtTemplate = bundle.chat?.messages?.errorResetsAt;
    if (typeof resetsAtTemplate !== "string" || !resetsAtTemplate.includes("{{time}}")) {
      throw new Error(`Missing ${locale} chat.messages.errorResetsAt with {{time}} placeholder`);
    }
    const planLink = failures.planLink;
    if (typeof planLink !== "string" || !planLink.includes("{{url}}")) {
      throw new Error(`Missing ${locale} chat.failures.planLink with {{url}} placeholder`);
    }
    const topUp = failures.computerQuotaTopUp;
    if (typeof topUp !== "string" || topUp.trim() === "") {
      throw new Error(`Missing ${locale} chat.failures.computerQuotaTopUp`);
    }
    resetsAt[locale] = resetsAtTemplate;

    const perLocale = {};
    for (const [failureClass, field, i18nKey] of sortedFailureClasses) {
      const message = failures[field];
      if (typeof message !== "string" || message.trim() === "") {
        throw new Error(`Missing ${locale} failure message for ${failureClass} (${i18nKey})`);
      }
      // IM owners cannot click the Web card's buttons, so these failures carry the plan link.
      perLocale[failureClass] = [
        message,
        ...(failuresWithTopUp.includes(failureClass) ? [topUp] : []),
        ...(failuresWithPlanLink.includes(failureClass)
          ? [planLink.replaceAll("{{url}}", failurePlanUrl)]
          : []),
      ].join(" ");
    }
    messages[locale] = perLocale;
  }

  return JSON.stringify({ resetsAt, messages }, null, 2) + "\n";
}

function buildWorkingStatusSnapshot() {
  const byLocale = {};
  for (const [locale, bundle] of localeBundles) {
    const tool = bundle.chat?.tool;
    const perLocale = {};
    for (const [name, key] of workingStatuses) {
      const text = tool?.assistantProgress?.[key] ?? tool?.progress?.[key];
      if (typeof text !== "string" || text.trim() === "" || text.includes("{{")) {
        throw new Error(`Missing plain ${locale} chat.tool.progress.${key}`);
      }
      perLocale[name] = text;
    }
    byLocale[locale] = perLocale;
  }
  return JSON.stringify(byLocale, null, 2) + "\n";
}

const check = process.argv.includes("--check");
const targets = [
  [failureMessagesPath, buildTurnFailureSnapshot(), "contracts/client/im-turn-failure-messages.json"],
  [workingStatusPath, buildWorkingStatusSnapshot(), "contracts/client/im-working-status-copy.json"],
];

for (const [targetPath, expected, label] of targets) {
  const existing = await readFile(targetPath, "utf8").catch(() => "");
  if (existing === expected) continue;
  if (check) {
    throw new Error(`${label} differs from Web locales; run node web/scripts/export-im-copy.mjs`);
  }
  await mkdir(contractsClientDir, { recursive: true });
  await writeFile(targetPath, expected, "utf8");
}
