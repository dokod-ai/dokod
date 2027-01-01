import type { InboxAsset, InboxAutomationRun, InboxBadgeTone, InboxItem, InboxPullRequest } from "@dokod/sdk";
import { formatLocaleDateTime, formatLocaleNumber, type DokodLocale, type DokodTranslateFn } from "../../../i18n";
import { channelPresentation } from "../../../shared/channelPresentation";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { automationRunReasonLabel } from "../../automations/contract";
import { inboxPullRequestStatus, inboxSuggestedAction, type InboxPullRequestStatus } from "../domain/inboxSuggestedAction";

export type InboxEmphasis = "urgent" | "attention";
export type InboxPullRequestGlyph = "open" | "draft" | "merged" | "closed";
export interface InboxPullRequestDiffStat {
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles?: number;
}

export interface InboxPullRequestReviewFeedback {
  readonly author?: string;
  readonly comment?: string;
}

export interface InboxPullRequestView {
  readonly glyph: InboxPullRequestGlyph;
  readonly repository: string;
  readonly number: number;
  readonly target: string;
  readonly authorLogin?: string;
  readonly headBranch?: string;
  readonly baseBranch?: string;
  readonly diff?: InboxPullRequestDiffStat;
  readonly failedChecks: readonly string[];
  readonly reviewFeedback?: InboxPullRequestReviewFeedback;
  readonly checksFailed: boolean;
}

export interface InboxChatView {
  readonly isGroup: boolean;
  readonly isDirect: boolean;
  readonly senderName?: string;
  readonly senderAvatarUrl?: string;
  readonly relation: "mentioned" | "direct" | "group" | "new";
}

export interface InboxMailView {
  readonly senderName: string;
  readonly senderEmail?: string;
  readonly senderFull: string;
}

export interface InboxCalendarSlot {
  readonly title: string;
  readonly timeRange: string;
  readonly duration?: string;
  readonly url?: string;
}

export interface InboxCalendarView {
  readonly kind: "invitation" | "conflict";
  readonly primaryTime: string;
  readonly duration?: string;
  readonly slots?: readonly InboxCalendarSlot[];
}

/** How one Inbox card is shown; derived from the item's facts, never stored. */
export interface InboxCardView {
  readonly title: string;
  /** The card's main line: distinctive item title when present, or the suggested action. */
  readonly headline: string;
  /** What is specific about where the item came from; empty when the origin label says it all. */
  readonly context: string;
  readonly subtitle?: string;
  readonly speaker?: string;
  readonly summary: string;
  readonly badge: { readonly label: string; readonly tone?: InboxBadgeTone } | null;
  readonly emphasis: InboxEmphasis | null;
  readonly pullRequest?: InboxPullRequestView;
  readonly chat?: InboxChatView;
  readonly mail?: InboxMailView;
  readonly calendar?: InboxCalendarView;
  readonly assets: readonly InboxAsset[];
  /** The way past the plan's refusal of the item's run the card offers, opening the plan or credits view in place. */
  readonly paywall?: "upgrade" | "topUp";
}

export const INBOX_ORIGIN_ASSET_ID = "origin";
export const INBOX_ORIGIN_OTHER_ASSET_ID = "origin-other";

function levelEmphasis(level: InboxItem["level"]): InboxEmphasis | null {
  if (level === "urgent") return "urgent";
  if (level === "work_impact") return "attention";
  return null;
}

function originLink(url: string | undefined, label: string): InboxAsset[] {
  return url ? [{ id: INBOX_ORIGIN_ASSET_ID, type: "external_link", url, label }] : [];
}

function entity(kind: "thread" | "automation", id: string | undefined, label: string): InboxAsset[] {
  return id ? [{ id: `${kind}-${id}`, type: "entity", entityKind: kind, entityId: id, label }] : [];
}

function originThread(item: InboxItem, t: DokodTranslateFn): InboxAsset[] {
  return entity("thread", item.originThreadId, t("assistant.inbox.cards.originThread"));
}

function pullRequestGlyph(pr: InboxPullRequest): InboxPullRequestGlyph {
  if (pr.merged) return "merged";
  if (pr.state === "closed") return "closed";
  if (pr.draft) return "draft";
  return "open";
}

const pullRequestTones: Partial<Record<InboxPullRequestStatus, InboxBadgeTone>> = {
  reviewRequested: "info",
  changesRequested: "warning",
  checksFailed: "danger",
};

const agentPriorityTones: Partial<Record<string, InboxBadgeTone>> = { urgent: "danger", attention: "warning" };

function automationFailureReason(reason: string | undefined, result: string, t: DokodTranslateFn): string {
  if (reason) return automationRunReasonLabel(t, reason);
  return result === "expired"
    ? automationRunReasonLabel(t, "execution_timeout")
    : t("assistant.inbox.cards.automation.reasons.failed");
}

const planTiers = new Set(["free", "lite", "plus", "ultra"]);

function planTierName(tier: string, t: DokodTranslateFn): string {
  return planTiers.has(tier) ? t(`common.requestErrors.planTier.${tier as "free"}`) : tier;
}

/** Whether the account's plan refused the run: the owner lifts it by upgrading, so the card offers the plan view. */
function planRefused(run: InboxAutomationRun): boolean {
  return run.result === "failed" && (run.failureReason === "computer_quota" || run.failureReason === "plan_limit");
}

/** A paid plan out of time was refused because its credits fell short, so a top-up lifts it; anything else upgrades. */
function planRefusalPaywall(run: InboxAutomationRun): "upgrade" | "topUp" {
  const plan = run.planRefusal?.plan;
  return run.failureReason === "computer_quota" && plan && plan !== "free" ? "topUp" : "upgrade";
}

/**
 * Why the plan refused the run and what lifts it, in whole sentences; "" when the plan was not recorded.
 * It stands in for the generic reason line, so the card never says the time ran out twice.
 */
function planRefusalLine(run: InboxAutomationRun, t: DokodTranslateFn): string {
  const refusal = run.planRefusal;
  if (!refusal?.plan) return "";
  const values = {
    plan: planTierName(refusal.plan, t),
    limit: formatLocaleNumber(refusal.limit ?? 0),
    required: refusal.requiredPlan ? planTierName(refusal.requiredPlan, t) : "",
    requiredLimit: formatLocaleNumber(refusal.requiredLimit ?? 0),
  };
  if (run.failureReason === "plan_limit") {
    return t(values.required ? "common.requestErrors.planLimitRunning" : "common.requestErrors.planLimitRunningTop", values);
  }
  if (refusal.plan !== "free") return t("assistant.inbox.cards.automation.minutesCreditsShort", values);
  return t(values.required ? "assistant.inbox.cards.automation.minutesFree" : "assistant.inbox.cards.automation.minutesFreeTop", values);
}

function joinLines(...lines: (string | undefined)[]): string {
  return lines.filter(line => line && line.trim() !== "").join("\n");
}

function joinContext(...parts: (string | undefined)[]): string {
  return parts.filter(part => part && part.trim() !== "").join(" - ");
}

function decodeBasicHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => {
      const value = Number.parseInt(code, 10);
      return Number.isFinite(value) && value >= 32 && value <= 0x10ffff
        ? String.fromCodePoint(value)
        : " ";
    });
}

function sanitizeInboxPreview(raw?: string): string {
  const input = raw?.trim() ?? "";
  if (!input) return "";
  const looksLikeHtml =
    /^<!doctype\b/i.test(input) ||
    /^<\s*(?:html|head|body|meta|style|table|div|p|section|article|center)\b/i.test(input) ||
    /<\/(?:html|head|body|style|script|table|tr|td|div|p|span|a)\s*>/i.test(input);
  if (!looksLikeHtml) return input;
  const cleaned = input
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<(head|style|script|title)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, " ")
    .replace(/<!doctype\b[^>]*>?/gi, " ")
    .replace(/<\s*(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/<[^>]*$/g, " ");
  return decodeBasicHtmlEntities(cleaned).replace(/\s+/g, " ").trim();
}

function parseMailSender(raw?: string): InboxMailView | undefined {
  const full = raw?.replace(/\s+/g, " ").trim() ?? "";
  if (!full) return undefined;
  const angleMatch = /^(.*?)\s*<([^<>@\s]+@[^<>@\s]+)>\s*$/.exec(full);
  if (angleMatch) {
    const rawName = angleMatch[1].trim().replace(/^["']+|["']+$/g, "").trim();
    const email = angleMatch[2].trim();
    if (rawName && rawName.toLowerCase() !== email.toLowerCase()) {
      return { senderName: rawName, senderEmail: email, senderFull: full };
    }
    return { senderName: email, senderFull: full };
  }
  return { senderName: full, senderFull: full };
}

function capitalizeRelativeDay(label: string): string {
  if (!label) return label;
  const first = label[0];
  if (first >= "a" && first <= "z") {
    return first.toUpperCase() + label.slice(1);
  }
  return label;
}

function sameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function localDayDiff(target: Date, now: Date): number {
  const targetMidnight = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const nowMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((targetMidnight - nowMidnight) / 86_400_000);
}

const calendarDayRelativeFormatCache = new Map<DokodLocale, Intl.RelativeTimeFormat>();
const durationUnitNumberFormatCache = new Map<string, Intl.NumberFormat>();

function getCalendarDayRelativeFormat(locale: DokodLocale): Intl.RelativeTimeFormat {
  let formatter = calendarDayRelativeFormatCache.get(locale);
  if (!formatter) {
    formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    calendarDayRelativeFormatCache.set(locale, formatter);
  }
  return formatter;
}

function getDurationUnitNumberFormat(
  locale: DokodLocale,
  unit: "hour" | "minute",
): Intl.NumberFormat {
  const key = `${locale}|${unit}`;
  let formatter = durationUnitNumberFormatCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "short" });
    durationUnitNumberFormatCache.set(key, formatter);
  }
  return formatter;
}

function formatCalendarDayLabel(date: Date, nowMs: number, locale: DokodLocale): string {
  const now = new Date(nowMs);
  const diff = localDayDiff(date, now);
  if (diff >= -1 && diff <= 1 && typeof Intl !== "undefined" && typeof Intl.RelativeTimeFormat === "function") {
    try {
      const label = getCalendarDayRelativeFormat(locale).format(diff, "day");
      return capitalizeRelativeDay(label);
    } catch {
      // Fall through to standard date formatting.
    }
  }
  const sameYear = date.getFullYear() === now.getFullYear();
  return formatLocaleDateTime(
    date,
    sameYear ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" },
    locale,
  );
}

function formatDurationUnit(value: number, unit: "hour" | "minute", locale: DokodLocale): string {
  if (typeof Intl !== "undefined" && typeof Intl.NumberFormat === "function") {
    try {
      return getDurationUnitNumberFormat(locale, unit).format(value);
    } catch {
      // Fall back to compact ASCII unit.
    }
  }
  return unit === "hour" ? `${value}h` : `${value}m`;
}

function formatCalendarDuration(startMs: number, endMs: number, locale: DokodLocale): string | undefined {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return undefined;
  const totalMinutes = Math.round((endMs - startMs) / 60_000);
  if (totalMinutes <= 0) return undefined;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) {
    return `${formatDurationUnit(hours, "hour", locale)} ${formatDurationUnit(minutes, "minute", locale)}`;
  }
  if (hours > 0) return formatDurationUnit(hours, "hour", locale);
  return formatDurationUnit(minutes, "minute", locale);
}

function formatCalendarRange(
  startsAtRaw: string | undefined,
  endsAtRaw: string | undefined,
  nowMs: number,
  locale: DokodLocale,
): { timeRange: string; duration?: string } {
  const startMs = startsAtRaw ? Date.parse(startsAtRaw) : NaN;
  if (!Number.isFinite(startMs)) return { timeRange: "" };
  const endMs = endsAtRaw ? Date.parse(endsAtRaw) : NaN;
  const startDate = new Date(startMs);
  const startDay = formatCalendarDayLabel(startDate, nowMs, locale);
  const startClock = formatLocaleDateTime(startDate, { hour: "2-digit", minute: "2-digit", hour12: false }, locale);
  if (!Number.isFinite(endMs) || endMs <= startMs) {
    return { timeRange: `${startDay} ${startClock}` };
  }
  const endDate = new Date(endMs);
  const endClock = formatLocaleDateTime(endDate, { hour: "2-digit", minute: "2-digit", hour12: false }, locale);
  const duration = formatCalendarDuration(startMs, endMs, locale);
  if (sameLocalDay(startDate, endDate)) {
    return { timeRange: `${startDay} ${startClock}–${endClock}`, duration };
  }
  const endDay = formatCalendarDayLabel(endDate, nowMs, locale);
  return { timeRange: `${startDay} ${startClock} – ${endDay} ${endClock}`, duration };
}

export function describePullRequest(pr: InboxPullRequest, t: DokodTranslateFn): InboxCardView {
  const target = `${pr.repository}#${pr.number}`;
  const status = inboxPullRequestStatus(pr);
  const title = pr.title || target;
  const url = pr.url || (pr.repository && pr.number > 0 ? `https://github.com/${pr.repository}/pull/${pr.number}` : "");
  const authorLogin = pr.authorLogin?.trim() || undefined;
  const headBranch = pr.headBranch?.trim() || undefined;
  const baseBranch = pr.baseBranch?.trim() || undefined;
  const additions = pr.additions ?? 0;
  const deletions = pr.deletions ?? 0;
  const changedFiles = pr.changedFiles ?? 0;
  const diff: InboxPullRequestDiffStat | undefined =
    additions > 0 || deletions > 0 || changedFiles > 0
      ? { additions, deletions, changedFiles: changedFiles > 0 ? changedFiles : undefined }
      : undefined;
  const failedChecks =
    pr.checks === "failed"
      ? (pr.failedChecks ?? []).map(name => name.trim()).filter(Boolean)
      : [];
  const reviewAuthor = pr.reviewAuthor?.trim() || undefined;
  const reviewComment = pr.reviewComment?.trim() || undefined;
  const reviewFeedback: InboxPullRequestReviewFeedback | undefined =
    pr.review === "changes_requested" && (reviewAuthor || reviewComment)
      ? { author: reviewAuthor, comment: reviewComment }
      : undefined;
  const badgeTone = pullRequestTones[status];
  return {
    title,
    headline: title,
    context: target,
    subtitle: target,
    summary: inboxSuggestedAction({ facts: { pullRequest: pr } }, t),
    badge: badgeTone
      ? { label: t(`assistant.inbox.cards.pullRequest.badges.${status}`), tone: badgeTone }
      : null,
    emphasis: null,
    pullRequest: {
      glyph: pullRequestGlyph(pr),
      repository: pr.repository,
      number: pr.number,
      target,
      authorLogin,
      headBranch,
      baseBranch,
      diff,
      failedChecks,
      reviewFeedback,
      checksFailed: !pr.merged && pr.state !== "closed" && pr.checks === "failed",
    },
    assets: originLink(url, target),
  };
}

export function describeInboxItem(item: InboxItem, t: DokodTranslateFn, locale: DokodLocale, nowMs = Date.now()): InboxCardView {
  const view = describeFacts(item, t, locale, nowMs);
  const prTitle = item.facts.pullRequest?.title?.trim();
  const prTarget = item.facts.pullRequest
    ? `${item.facts.pullRequest.repository}#${item.facts.pullRequest.number}`
    : "";
  const hasDistinctObjectTitle = Boolean(
    (prTitle && prTitle !== prTarget) ||
    item.facts.mail?.subject?.trim() ||
    item.facts.calendarInvitation?.event.title?.trim() ||
    item.facts.calendarConflict,
  );
  if (!item.group && hasDistinctObjectTitle && view.title) {
    return {
      ...view,
      headline: view.title,
    };
  }
  return { ...view, headline: inboxSuggestedAction(item, t) || view.title };
}

function describeFacts(
  item: InboxItem,
  t: DokodTranslateFn,
  locale: DokodLocale,
  nowMs: number,
): Omit<InboxCardView, "headline"> {
  const f = item.facts;
  const emphasis = levelEmphasis(item.level);

  if (f.ownerNote) {
    const { title, body, assets, quote } = f.ownerNote;
    const trimmedTitle = title.trim();
    let derivedTitle = trimmedTitle;
    if (!derivedTitle && quote) {
      const firstLine = (quote.text ?? "")
        .split(/\r?\n/u)
        .map((line) => stripMarkdownForPlainText(line, { stripFencedCode: false }).trim())
        .find(Boolean);
      derivedTitle =
        firstLine ||
        quote.attachments?.[0]?.name?.trim() ||
        t("assistant.inbox.ownerNote");
    }
    const quoteContext = quote
      ? quote.threadTitle?.trim() ||
        (item.originRef === "router" ? t("assistant.inbox.origins.mainConversation") : "")
      : "";
    return {
      title: derivedTitle,
      context: quoteContext,
      summary: body ?? "",
      badge: null,
      emphasis,
      assets: assets ?? [],
    };
  }
  if (f.guestNote) {
    const { title, body, channel, senderName, senderId, assets } = f.guestNote;
    const channelLabel = channelPresentation(channel)?.label ?? channel;
    return {
      title: title || body.split("\n", 1)[0],
      context: joinContext(t("assistant.inbox.guestNote"), channelLabel),
      summary: body,
      subtitle: [senderName || senderId, channelLabel].filter(Boolean).join(" - "),
      badge: null, emphasis, assets: assets ?? [],
    };
  }
  if (f.agentPost) {
    const post = f.agentPost;
    const priority = post.priority || "normal";
    const tone = post.badgeTone || agentPriorityTones[priority];
    return {
      title: post.title,
      context: joinContext(t("assistant.inbox.origins.assistant"), post.statusBadge),
      summary: post.summary ?? "",
      badge: post.statusBadge ? { label: post.statusBadge, tone } : null,
      emphasis,
      assets: post.assets ?? [],
    };
  }

  if (f.pullRequest) {
    const view = describePullRequest(f.pullRequest, t);
    return { ...view, emphasis, assets: [...view.assets, ...originThread(item, t)] };
  }

  if (f.mail) {
    const mail = f.mail;
    const title = mail.subject || t("assistant.inbox.cards.mail.noSubject");
    const parsedSender = parseMailSender(mail.sender);
    const cleanPreview = sanitizeInboxPreview(mail.preview);
    return {
      title,
      context: cleanPreview.replace(/\s+/g, " ").trim() || parsedSender?.senderEmail || "",
      subtitle: parsedSender?.senderFull,
      summary: cleanPreview,
      badge: null,
      emphasis,
      mail: parsedSender,
      assets: originLink(mail.url, title),
    };
  }

  if (f.calendarInvitation) {
    const event = f.calendarInvitation.event;
    const title = event.title || t("assistant.inbox.cards.calendar.untitled");
    const { timeRange, duration } = formatCalendarRange(event.startsAt, event.endsAt, nowMs, locale);
    return {
      title,
      context: timeRange,
      summary: timeRange
        ? (duration ? `${timeRange} (${duration})` : timeRange)
        : "",
      badge: { label: t("assistant.inbox.cards.calendar.invitationBadge"), tone: "warning" },
      emphasis,
      calendar: {
        kind: "invitation",
        primaryTime: timeRange,
        duration,
      },
      assets: originLink(event.url, title),
    };
  }

  if (f.calendarConflict) {
    const primary = f.calendarConflict.event;
    const secondary = f.calendarConflict.other;
    const eventTitle = primary.title || t("assistant.inbox.cards.calendar.untitled");
    const otherTitle = secondary.title || t("assistant.inbox.cards.calendar.untitled");
    const primaryRange = formatCalendarRange(primary.startsAt, primary.endsAt, nowMs, locale);
    const secondaryRange = formatCalendarRange(secondary.startsAt, secondary.endsAt, nowMs, locale);
    const conflictAssets: InboxAsset[] = [
      ...originLink(primary.url, eventTitle),
      ...(secondary.url && secondary.url !== primary.url
        ? [{ id: INBOX_ORIGIN_OTHER_ASSET_ID, type: "external_link" as const, url: secondary.url, label: otherTitle }]
        : []),
    ];
    return {
      title: eventTitle === otherTitle ? eventTitle : `${eventTitle} / ${otherTitle}`,
      context: primaryRange.timeRange,
      summary: t("assistant.inbox.cards.calendar.conflictSummary", { event: eventTitle, other: otherTitle }),
      badge: { label: t("assistant.inbox.cards.calendar.conflictBadge"), tone: item.level === "urgent" ? "danger" : "warning" },
      emphasis,
      calendar: {
        kind: "conflict",
        primaryTime: primaryRange.timeRange,
        slots: [
          { title: eventTitle, timeRange: primaryRange.timeRange, duration: primaryRange.duration, url: primary.url },
          { title: otherTitle, timeRange: secondaryRange.timeRange, duration: secondaryRange.duration, url: secondary.url },
        ],
      },
      assets: conflictAssets,
    };
  }

  if (f.chatMessage) {
    const msg = f.chatMessage;
    const chatName = msg.chatName?.trim() ?? "";
    const sender = msg.senderName?.trim() ?? "";
    const relation = msg.relation === "mentioned" || msg.relation === "direct" || msg.relation === "group" ? msg.relation : "new";
    const isGroup = msg.chatType === "group" || relation === "group" || (relation === "mentioned" && msg.chatType !== "direct");
    const isDirect = !isGroup && (msg.chatType === "direct" || relation === "direct");
    const title = chatName || sender || t("assistant.inbox.cards.chat.untitled");
    const speaker = sender && (isGroup || sender !== title) ? sender : undefined;
    const text = msg.text ?? "";
    const badge =
      relation === "mentioned"
        ? { label: t("assistant.inbox.cards.chat.badges.mentioned"), tone: "warning" as InboxBadgeTone }
        : null;
    return {
      title,
      context: title,
      subtitle: speaker,
      speaker,
      summary: text,
      badge,
      emphasis,
      chat: {
        isGroup,
        isDirect,
        senderName: sender || undefined,
        senderAvatarUrl: msg.senderAvatarUrl,
        relation,
      },
      assets: originLink(msg.url, chatName || title),
    };
  }

  if (f.automationRun) {
    const run = f.automationRun;
    const automation = t("assistant.inbox.origins.automation");
    const title = run.automationTitle || automation;
    const assets = [...entity("automation", run.automationId, title), ...originThread(item, t)];
    if (run.result === "succeeded") {
      const succeededBadge = t("assistant.inbox.cards.automation.badges.succeeded");
      return {
        title,
        context: joinContext(automation, succeededBadge),
        summary: run.resultPreview || t("assistant.inbox.cards.automation.succeededSummary"),
        badge: null,
        emphasis,
        assets,
      };
    }
    const reason = automationFailureReason(run.failureReason, run.result, t);
    const streak = run.failureStreak ?? 0;
    const repeated = streak >= 2;
    let badge: string;
    let summary: string;
    if (run.paused) {
      badge = t("assistant.inbox.cards.automation.badges.paused");
      summary = repeated
        ? t("assistant.inbox.cards.automation.pausedAfterStreak", { count: streak, reason })
        : t("assistant.inbox.cards.automation.pausedFor", { reason });
    } else if (repeated) {
      badge = t("assistant.inbox.cards.automation.badges.streak", { count: streak });
      summary = t("assistant.inbox.cards.automation.streakSummary", { count: streak, reason });
    } else {
      badge = run.result === "expired" ? t("assistant.inbox.cards.automation.badges.expired") : t("assistant.inbox.cards.automation.badges.failed");
      summary = t("assistant.inbox.cards.automation.failedSummary", { reason });
    }
    const refused = planRefused(run);
    const refusalLine = refused ? planRefusalLine(run, t) : "";
    return {
      title,
      context: joinContext(automation, badge),
      summary: joinLines(refusalLine || summary, run.resultPreview),
      badge: { label: badge, tone: "danger" },
      emphasis,
      assets,
      ...(refused ? { paywall: planRefusalPaywall(run) } : {}),
    };
  }

  return { title: t("assistant.inbox.origins.inboxFallback"), context: "", summary: "", badge: null, emphasis, assets: [] };
}
