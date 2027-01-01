import "../../../shared/inlineCard.css";
import { useEffect, type ComponentProps } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { MentionPill } from "@dokod/ui-system/components/mention-pill";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import {
  ArrowRightIcon,
  GitHubBrandIcon,
  RecentLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n, type DokodLocale } from "../../../i18n";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { IAutomationSummaryCatalog, parseAutomationMention } from "../contract";
import { automationDisplayTimezone, triggerListSummary } from "../domain/summary";

function formatNextRun(
  iso: string,
  timezone: string,
  locale: DokodLocale,
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: timezone || "UTC",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  } catch {
    return date.toLocaleString(locale);
  }
}

/** An automation as a composer shows it. */
export function AutomationMentionPill({ title, ...props }: {
  title: string;
} & Pick<ComponentProps<typeof MentionPill>, "removable" | "removeButtonProps" | "tooltipEnabled">) {
  return <MentionPill kind="app" label={title} className="top-0 max-w-full" withTooltipProvider {...props} />;
}

export function AutomationMentionCard({
  href,
  fallbackTitle,
  compact = false,
  removable = false,
  removeButtonProps,
}: {
  href: string;
  fallbackTitle: string;
  compact?: boolean;
  removable?: boolean;
  removeButtonProps?: ComponentProps<"button">;
}) {
  const { t, locale } = useDokodI18n();
  const parsed = parseAutomationMention(href);
  const automationId = parsed?.id ?? "";
  const catalog = useService(IAutomationSummaryCatalog);
  const snapshot = useSnapshot(catalog.store);
  const entry = automationId ? snapshot.entries[automationId] : undefined;

  useEffect(() => {
    if (automationId) catalog.ensure(automationId);
  }, [catalog, automationId]);

  const item = entry?.status === "ready" ? entry.item : null;
  const title =
    item?.title?.trim() ||
    fallbackTitle.trim() ||
    automationId ||
    t("automations.mention.fallbackTitle");

  if (compact) {
    return <AutomationMentionPill title={title} removable={removable} removeButtonProps={removeButtonProps} />;
  }

  const deleted = entry?.status === "not-found" || item?.state === "deleted";
  const isGitHub = item?.triggers.every((trigger) => trigger.type === "github");
  const TriggerIcon = isGitHub ? GitHubBrandIcon : RecentLinedIcon;
  const triggerText = item ? triggerListSummary(item.triggers, locale) : "";
  const nextRunText = item?.state === "enabled" && item.nextRuns[0]
    ? formatNextRun(item.nextRuns[0], automationDisplayTimezone(item.triggers), locale)
    : "";
  const promptPreview = item?.prompt
    ? stripMarkdownForPlainText(item.prompt, { stripFencedCode: false })
    : "";

  const pill = deleted
    ? { tone: "disabled" as const, label: t("automations.status.deleted") }
    : item
      ? item.syncState === "failed"
        ? { tone: "err" as const, label: t("automations.status.syncFailed") }
        : item.syncState === "pending"
          ? {
              tone: "warn" as const,
              label: t("automations.status.syncPending"),
            }
          : item.state === "enabled"
            ? {
                tone: "ok" as const,
                label: t("automations.status.enabled"),
              }
            : {
                tone: "idle" as const,
                label: t("automations.status.paused"),
              }
      : null;

  const subtitle = deleted
    ? t("automations.status.deleted")
    : item
      ? [
          triggerText,
          nextRunText
            ? t("automations.mention.nextRunPrefix", { time: nextRunText })
            : "",
        ]
          .filter(Boolean)
          .join(", ")
      : entry?.status === "error"
        ? t("automations.mention.viewDetails")
        : t("automations.mention.loading");

  return (
    <span
      className={
        "group flex w-full max-w-[560px] flex-col gap-2.5 rounded-[12px] border-0 bg-[var(--chat-card-bg,var(--background-fronted))] px-4 py-3 text-left transition-colors " +
        (deleted
          ? "cursor-default opacity-70"
          : "hover:bg-[var(--chat-card-hover-bg,var(--card-hover-bg))] [a[href]_&]:cursor-pointer")
      }
      data-automation-card-id={automationId}
      data-automation-card-state={
        deleted ? "deleted" : (item?.state ?? entry?.status ?? "loading")
      }
    >
      <span className="flex min-w-0 items-center gap-3">
        <span
          className="dokod-inline-card__icon"
          data-tone={!deleted && item?.state === "enabled" ? "success" : undefined}
          aria-hidden
        >
          <TriggerIcon size={15} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span
              className={
                "min-w-0 truncate text-[14px] font-semibold leading-[1.38] " +
                (deleted
                  ? "line-through text-[var(--text-secondary)]"
                  : "text-[var(--text-primary)]")
              }
            >
              {title}
            </span>
            {pill ? (
              <StatusBadge tone={pill.tone} label={pill.label} size="sm" />
            ) : null}
          </span>
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate type-meta text-[var(--text-secondary)]">
            {!deleted && !item && entry?.status !== "error" ? <Spinner size={11} /> : null}
            <span className="truncate">{subtitle}</span>
          </span>
        </span>
        <span
          className="shrink-0 text-[var(--text-tertiary)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--text-primary)]"
          aria-hidden
        >
          <ArrowRightIcon size={14} />
        </span>
      </span>
      {promptPreview && !deleted ? (
        <span className="dokod-clamp-text border-t border-[var(--chat-hairline,var(--border-1))] pt-2 type-meta text-[var(--text-secondary)]">
          <SoftWrapText text={promptPreview} />
        </span>
      ) : null}
    </span>
  );
}
