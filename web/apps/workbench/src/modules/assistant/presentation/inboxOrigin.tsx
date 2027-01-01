import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { RollingNumber, RollingText } from "@dokod/ui-system/components/rolling-number";
import { isImageDecoded, markImageDecoded } from "../../../shared/chat/imagePreloadCache";
import { ClockPlusLinedIcon } from "@dokod/ui-system/icons";
import {
  CheckIcon,
  CloseIcon,
  ConnectorLinedIcon,
  CopyIcon,
  FileIcon,
  FileTextIcon,
  GitHubBrandIcon,
  GmailBrandIcon,
  GoogleCalendarBrandIcon,
  ImageFileIcon,
  LarkBrandIcon,
  LayersLinedIcon,
  LinkIcon,
  MessageSquareTextIcon,
  OutlookBrandIcon,
  OutlookCalendarBrandIcon,
  SlackBrandIcon,
  TodoLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import type { InboxAsset, InboxItem, InboxPullRequestCheck } from "@dokod/sdk";
import { formatLocaleDateTime, type DokodLocale, type DokodTranslateFn } from "../../../i18n";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import { CANONICAL_COPY_RESET_MS } from "../../../shared/useCopyFeedback";
import { pullRequestGlyphIcon as renderPullRequestGlyphIcon } from "../../../shared/chat/GitHubPullRequestCard";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { inboxOriginGroup } from "../domain/inbox";
import {
  type InboxPullRequestDiffStat,
  type InboxPullRequestGlyph,
  type InboxPullRequestView,
} from "./inboxCard";

export interface OriginMeta {
  readonly label: string;
  readonly tone: "github" | "mail" | "calendar" | "chat" | "agent" | "automation" | "connector";
  readonly icon: ReactNode;
}

export function pullRequestGlyphIcon(glyph: InboxPullRequestGlyph, size = 14): ReactNode {
  return renderPullRequestGlyphIcon(glyph, size);
}

export function pullRequestCheckIcon(status: InboxPullRequestCheck["status"], size: number): ReactNode {
  switch (status) {
    case "passed":
      return <CheckIcon aria-hidden size={size} />;
    case "failed":
      return <CloseIcon aria-hidden size={size} />;
    case "pending":
      return <TodoLinedIcon aria-hidden size={size} />;
    default:
      return null;
  }
}

export function PullRequestTarget({ pr }: { readonly pr: InboxPullRequestView }) {
  if (!pr.repository) {
    return <span className="dokod-inbox-pr-target">{pr.target}</span>;
  }
  return (
    <span className="dokod-inbox-pr-target">
      <span className="dokod-inbox-pr-repo">{pr.repository}</span>
      {pr.number > 0 ? <span className="dokod-inbox-pr-number">#{pr.number}</span> : null}
    </span>
  );
}

export function PullRequestDiffStat({
  diff,
  identityKey,
  files,
}: {
  readonly diff: InboxPullRequestDiffStat;
  readonly identityKey?: unknown;
  readonly files?: { readonly label: string; readonly onSelect: () => void };
}) {
  if (files) {
    return (
      <button type="button" className="dokod-inbox-pr-diff dokod-inbox-pr-diff--interactive" onClick={files.onSelect}>
        <span className="dokod-inbox-pr-diff-add">+<RollingNumber value={diff.additions} identityKey={identityKey} /></span>
        <span className="dokod-inbox-pr-diff-del">-<RollingNumber value={diff.deletions} identityKey={identityKey} /></span>
        <span className="dokod-inbox-pr-diff-files"><RollingText text={files.label} identityKey={identityKey} /></span>
      </button>
    );
  }
  return (
    <span className="dokod-inbox-pr-diff">
      <span className="dokod-inbox-pr-diff-add">+<RollingNumber value={diff.additions} identityKey={identityKey} /></span>
      <span className="dokod-inbox-pr-diff-del">-<RollingNumber value={diff.deletions} identityKey={identityKey} /></span>
    </span>
  );
}

export function PullRequestBranches({
  headBranch,
  baseBranch,
  copyTooltip,
  copiedTooltip,
  onCopy,
}: {
  readonly headBranch?: string;
  readonly baseBranch?: string;
  readonly copyTooltip?: string;
  readonly copiedTooltip?: string;
  readonly onCopy?: (
    branch: string,
    anchor?: HTMLElement | null,
  ) => boolean | void | Promise<boolean | void>;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const normalizedHead = headBranch?.trim() || "";
  const normalizedBase = baseBranch?.trim() || "";
  if (!normalizedHead && !normalizedBase) return null;
  const full = normalizedHead && normalizedBase ? `${normalizedHead} → ${normalizedBase}` : (normalizedHead || normalizedBase);
  const copyTarget = normalizedHead || normalizedBase;
  const copyable = Boolean(onCopy && copyTarget);

  const content = (
    <>
      {normalizedHead ? (
        <span className="dokod-inbox-pr-branch dokod-inbox-pr-branch--head">{normalizedHead}</span>
      ) : null}
      {normalizedHead && normalizedBase ? (
        <span className="dokod-inbox-pr-branch-arrow" aria-hidden="true">→</span>
      ) : null}
      {normalizedBase ? (
        <span className="dokod-inbox-pr-branch dokod-inbox-pr-branch--base">{normalizedBase}</span>
      ) : null}
      {copyable ? (
        <span className="dokod-inbox-pr-branch-copy" aria-hidden="true">
          <CopyStateIcon
            copied={copied}
            idleIcon={<CopyIcon size={11} />}
            copiedIcon={<CheckIcon size={11} />}
          />
        </span>
      ) : null}
    </>
  );

  if (copyable && onCopy) {
    const tooltipText = copied
      ? (copiedTooltip || copyTarget)
      : (copyTooltip || copyTarget);
    return (
      <QuickTooltip label={tooltipText}>
        <button
          type="button"
          className="dokod-inbox-pr-branches dokod-inbox-pr-branches--copyable"
          data-copied={copied || undefined}
          aria-label={tooltipText}
          onClick={(event) => {
            const anchor = event.currentTarget;
            void Promise.resolve(onCopy(copyTarget, anchor)).then((result) => {
              if (!mountedRef.current || result === false) return;
              setCopied(true);
              if (timerRef.current !== null) window.clearTimeout(timerRef.current);
              timerRef.current = window.setTimeout(() => {
                setCopied(false);
                timerRef.current = null;
              }, CANONICAL_COPY_RESET_MS);
            });
          }}
        >
          {content}
        </button>
      </QuickTooltip>
    );
  }

  return (
    <OverflowTooltip label={full} targetSelector=".dokod-inbox-pr-branch">
      <div className="dokod-inbox-pr-branches">
        {content}
      </div>
    </OverflowTooltip>
  );
}

export function connectorLabel(kind: string, t: DokodTranslateFn): string {
  switch (kind) {
    case "github-pr": return t("assistant.inbox.origins.githubPr");
    case "gmail": return t("assistant.inbox.origins.gmail");
    case "outlook-mail": return t("assistant.inbox.origins.outlookMail");
    case "google-calendar": return t("assistant.inbox.origins.googleCalendar");
    case "outlook-calendar": return t("assistant.inbox.origins.outlookCalendar");
    case "slack-channel": return t("assistant.inbox.origins.slackChannel");
    case "feishu-chat": return t("assistant.inbox.origins.feishuChat");
    case "lark-chat": return t("assistant.inbox.origins.larkChat");
    default: return kind;
  }
}

export function connectorIcon(kind: string, size = 14): ReactNode {
  switch (kind) {
    case "github-pr":
      return <GitHubBrandIcon aria-hidden size={size} />;
    case "gmail":
      return <GmailBrandIcon aria-hidden size={size} />;
    case "outlook-mail":
      return <OutlookBrandIcon aria-hidden size={size} />;
    case "google-calendar":
      return <GoogleCalendarBrandIcon aria-hidden size={size} />;
    case "outlook-calendar":
      return <OutlookCalendarBrandIcon aria-hidden size={size} />;
    case "slack-channel":
      return <SlackBrandIcon aria-hidden size={size} />;
    case "feishu-chat":
    case "lark-chat":
      return <LarkBrandIcon aria-hidden size={size} />;
    default:
      return <ConnectorLinedIcon aria-hidden size={Math.max(12, size - 1)} />;
  }
}

function InboxStickyNoteIcon({ size }: { readonly size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.55}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 3h14a2 2 0 0 1 2 2v10l-6 6H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
      <path d="M15 21v-4a2 2 0 0 1 2-2h4" />
    </svg>
  );
}

function InboxDokoCatIcon({ size }: { readonly size: number }) {
  const maskId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <ellipse cx="8.9" cy="13.8" rx="1.35" ry="1.85" fill="black" />
          <ellipse cx="15.1" cy="13.8" rx="1.35" ry="1.85" fill="black" />
        </mask>
      </defs>
      <path
        d="M4.6 4.1c-.4-.3-.95.02-.9.52l.65 6.45C3.8 12.1 3.5 13.2 3.5 14.3c0 3.9 3.8 6.7 8.5 6.7s8.5-2.8 8.5-6.7c0-1.1-.3-2.2-.85-3.23l.65-6.45c.05-.5-.5-.82-.9-.52l-4.25 3.15a9.4 9.4 0 0 0-6.3 0L4.6 4.1Z"
        fill="var(--assistant-avatar-ink)"
        mask={`url(#${maskId})`}
      />
    </svg>
  );
}

export function originMeta(item: InboxItem, t: DokodTranslateFn, size = 14): OriginMeta {
  const lineSize = Math.max(12, size - 1);
  if (item.originKind === "user") {
    const quote = item.facts.ownerNote?.quote;
    const label = quote
      ? quote.threadTitle?.trim() ||
        (item.originRef === "router"
          ? t("assistant.inbox.origins.mainConversation")
          : t("assistant.inbox.ownerNote"))
      : t("assistant.inbox.ownerNote");
    return { label, icon: <InboxStickyNoteIcon size={lineSize} />, tone: "agent" };
  }
  if (item.originKind === "guest") return { label: t("assistant.inbox.guestNote"), icon: <MessageSquareTextIcon aria-hidden size={lineSize} />, tone: "chat" };
  if (item.originKind === "agent" || item.facts.agentPost) {
    return { label: t("assistant.inbox.origins.assistant"), tone: "agent", icon: <InboxDokoCatIcon size={size} /> };
  }
  if (item.originKind === "automation" || item.facts.automationRun) {
    return { label: t("assistant.inbox.origins.automation"), tone: "automation", icon: <ClockPlusLinedIcon aria-hidden size={lineSize} /> };
  }
  const origin = inboxOriginGroup(item);
  return {
    label: connectorLabel(item.originRef, t) || t("assistant.inbox.origins.inboxFallback"),
    tone: origin === "feishu" || origin === "slack" ? "chat" : origin ?? "connector",
    icon: connectorIcon(item.originRef, size),
  };
}

export function inboxItemAllowsUpcomingTime(item: InboxItem): boolean {
  return Boolean(item.facts.calendarInvitation || item.facts.calendarConflict);
}

const upcomingRelativeTimeFormatCache = new Map<DokodLocale, Intl.RelativeTimeFormat>();

function getUpcomingRelativeTimeFormat(locale: DokodLocale): Intl.RelativeTimeFormat {
  let formatter = upcomingRelativeTimeFormatCache.get(locale);
  if (!formatter) {
    formatter = new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "short" });
    upcomingRelativeTimeFormatCache.set(locale, formatter);
  }
  return formatter;
}

export function formatInboxTime(
  displayAt: string,
  nowMs: number,
  t: DokodTranslateFn,
  locale: DokodLocale,
  options?: { readonly allowUpcoming?: boolean },
): { label: string; full: string; upcoming: boolean } {
  const ms = Date.parse(displayAt);
  if (!Number.isFinite(ms)) return { label: "", full: "", upcoming: false };
  const then = new Date(ms);
  const diffMs = ms - nowMs;
  const upcoming = Boolean(options?.allowUpcoming && diffMs > 30_000);
  const time = {
    full: formatLocaleDateTime(then, { dateStyle: "medium", timeStyle: "short" }, locale),
    upcoming,
  };
  if (time.upcoming) {
    const format = getUpcomingRelativeTimeFormat(locale);
    const minutes = Math.round(diffMs / 60_000);
    if (minutes < 60) return { ...time, label: format.format(minutes, "minute") };
    const hours = Math.round(minutes / 60);
    if (hours < 24) return { ...time, label: format.format(hours, "hour") };
    return { ...time, label: format.format(Math.round(hours / 24), "day") };
  }
  const diffMinutes = Math.floor(-diffMs / 60_000);
  if (diffMinutes < 1) return { ...time, label: t("assistant.inbox.time.justNow") };
  if (diffMinutes < 60) return { ...time, label: t("assistant.inbox.time.minutesAgo", { count: diffMinutes }) };
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return { ...time, label: t("assistant.inbox.time.hoursAgo", { count: diffHours }) };
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return { ...time, label: t("assistant.inbox.time.daysAgo", { count: diffDays }) };
  const sameYear = then.getFullYear() === new Date(nowMs).getFullYear();
  return {
    ...time,
    label: formatLocaleDateTime(then, sameYear ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" }, locale),
  };
}

export function safeHttpsUrl(raw?: string): string {
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

export function assetLabel(asset: InboxAsset, t: DokodTranslateFn): string {
  if (asset.label) return asset.label;
  if (asset.name) return asset.name;
  if (asset.type === "external_link" && asset.url) {
    try {
      return new URL(asset.url).hostname;
    } catch {
      return t("assistant.inbox.assets.externalLink");
    }
  }
  if (asset.type === "drive_item") return t("assistant.inbox.assets.driveItem");
  if (asset.type === "entity") {
    const kindLabels: Record<string, string> = {
      thread: t("assistant.inbox.assets.thread"),
      automation: t("assistant.inbox.assets.automation"),
      workspace: t("assistant.inbox.assets.workspace"),
    };
    return kindLabels[asset.entityKind ?? ""] || t("assistant.inbox.assets.entity");
  }
  return t("assistant.inbox.assets.attachment");
}

export function assetIcon(asset: InboxAsset): ReactNode {
  if (asset.type === "external_link") return <LinkIcon aria-hidden size={12} />;
  if (asset.type === "entity") return <LayersLinedIcon aria-hidden size={12} />;
  if (asset.mimeType?.startsWith("image/")) return <ImageFileIcon aria-hidden size={12} />;
  if (asset.type === "drive_item") return <FileTextIcon aria-hidden size={12} />;
  return <FileIcon aria-hidden size={12} />;
}

const AVATAR_TONES = ["blue", "orchid", "orange", "green", "amber", "red"] as const;

function avatarToneForName(name: string): (typeof AVATAR_TONES)[number] {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

function avatarInitialForName(name: string): string {
  const cleaned = name.trim().replace(/^[@#]+/, "").trim();
  if (!cleaned) return "?";
  const first = Array.from(cleaned)[0] ?? "?";
  return first.toUpperCase();
}

export function githubAvatarUrl(login?: string): string | undefined {
  const cleaned = login?.trim().replace(/^@+/, "").replace(/\[bot\]$/i, "").trim() ?? "";
  if (!cleaned || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(cleaned)) {
    return undefined;
  }
  return `https://avatars.githubusercontent.com/${encodeURIComponent(cleaned)}?size=64`;
}

export function InboxPersonAvatar({
  name,
  avatarUrl,
  size = 16,
  className,
}: {
  readonly name: string;
  readonly avatarUrl?: string;
  readonly size?: number;
  readonly className?: string;
}) {
  const safeUrl = safeHttpsUrl(avatarUrl);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [loadedUrl, setLoadedUrl] = useState<string>(() =>
    safeUrl && isImageDecoded(safeUrl) ? safeUrl : "",
  );
  const tone = avatarToneForName(name || "user");
  const initial = avatarInitialForName(name);
  const style = { width: `${size}px`, height: `${size}px`, fontSize: `${Math.max(9, Math.round(size * 0.56))}px` };
  const classes = className ? `dokod-inbox-avatar ${className}` : "dokod-inbox-avatar";

  if (safeUrl && failedUrl !== safeUrl) {
    const ready = loadedUrl === safeUrl || isImageDecoded(safeUrl);
    return (
      <span
        className={`${classes} relative`}
        data-tone={ready ? undefined : tone}
        style={style}
        aria-hidden="true"
      >
        {!ready ? initial : null}
        <img
          className={ready ? "dokod-inbox-avatar-img" : "dokod-inbox-avatar-img absolute inset-0 opacity-0"}
          src={safeUrl}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => {
            markImageDecoded(safeUrl, null);
            setLoadedUrl(safeUrl);
          }}
          onError={() => setFailedUrl(safeUrl)}
        />
      </span>
    );
  }

  return (
    <span className={classes} data-tone={tone} style={style} aria-hidden="true">
      {initial}
    </span>
  );
}

const mentionTokenPattern = /(^|[\s([（【「『,，.。!！?？:：;；])(@[\p{L}\p{N}_.-]{1,28})/gu;

export function renderMentionedText(text: string): ReactNode {
  if (!text || !text.includes("@")) return text;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  mentionTokenPattern.lastIndex = 0;
  let key = 0;
  while ((match = mentionTokenPattern.exec(text)) !== null) {
    const prefix = match[1];
    const mention = match[2];
    const start = match.index;
    const mentionStart = start + prefix.length;
    if (mentionStart > lastIndex) {
      parts.push(<Fragment key={key++}>{text.slice(lastIndex, mentionStart)}</Fragment>);
    }
    parts.push(
      <span key={key++} className="dokod-inbox-mention">
        {mention}
      </span>,
    );
    lastIndex = mentionStart + mention.length;
  }
  if (parts.length === 0) return text;
  if (lastIndex < text.length) {
    parts.push(<Fragment key={key++}>{text.slice(lastIndex)}</Fragment>);
  }
  return parts;
}
