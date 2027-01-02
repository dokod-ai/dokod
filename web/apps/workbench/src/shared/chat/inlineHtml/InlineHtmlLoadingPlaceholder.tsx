import { ErrorIllo } from "@dokod/ui-system/components/error-state";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { RetryLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { INLINE_HTML_INITIAL_HEIGHT } from "./inlineHtmlLayout";
import {
  resolveInlineHtmlPlaceholderPresentation,
  type InlineHtmlPlaceholderStatus,
} from "./inlineHtmlPlaceholderState";

const BREATHING_STYLE = { animationDuration: "1.5s" } as const;

export interface InlineHtmlLoadingPlaceholderProps {
  readonly title?: string;
  /** The surface height to hold, already resolved by the caller. */
  readonly height?: number;
  /** Distinguishes background artifact publication, preview loading, and terminal publish failures. */
  readonly status?: InlineHtmlPlaceholderStatus;
  /** Retries checking artifact publication when timed out, failed, or unavailable. */
  readonly onRetry?: () => void;
  /** Covers an already-mounted frame before it fades in, without adding height. */
  readonly overlay?: boolean;
  /** Fading out as the ready frame fades in over it. */
  readonly fading?: boolean;
}

/**
 * Shared pre-render surface for an inline HTML embed across pending Run
 * publication, lazy chunk/HTML loading, initial frame sizing, and terminal
 * publish failure/timeout fallback.
 * Uses only inline-safe `<span>` / `<button>` elements so it can sit inside a Markdown `<p>`.
 */
export function InlineHtmlLoadingPlaceholder({
  title,
  height,
  status = "loading",
  onRetry,
  overlay = false,
  fading = false,
}: InlineHtmlLoadingPlaceholderProps) {
  const { t } = useDokodI18n();
  const displayTitle = title?.trim() ?? "";
  const presentation = resolveInlineHtmlPlaceholderPresentation(status);
  const resolvedHeight = height ?? INLINE_HTML_INITIAL_HEIGHT;

  if (!presentation.spinning) {
    return (
      <span
        role="status"
        aria-live="polite"
        data-inline-html-placeholder=""
        data-inline-html-status={presentation.status}
        className="col-start-1 row-start-1 flex w-full min-w-0 flex-col justify-between gap-2.5 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--inline-html-placeholder-bg,var(--surface-inset))] px-4 py-3.5"
      >
        {displayTitle ? (
          <span className="min-w-0 truncate type-small font-medium text-[var(--text-secondary)]">
            {displayTitle}
          </span>
        ) : null}
        <span className="flex min-w-0 flex-wrap items-center gap-2.5">
          <ErrorIllo scene="document" className="w-10" />
          <span className="min-w-0 flex-[1_1_9rem] type-small text-[var(--text-primary)] [overflow-wrap:anywhere]">
            {t(presentation.labelKey)}
          </span>
          {presentation.showRetry && onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-1)] bg-[var(--card)] px-3 type-meta font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--transparency-hover)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] motion-reduce:transition-none"
            >
              <RetryLinedIcon size={12} aria-hidden />
              <span>{t("common.actions.retry")}</span>
            </button>
          ) : null}
        </span>
      </span>
    );
  }

  return (
    <span
      role="status"
      aria-live="polite"
      aria-busy={!fading || undefined}
      data-inline-html-placeholder=""
      data-inline-html-status={presentation.status}
      className={
        overlay
          ? `pointer-events-none col-start-1 col-end-2 row-start-1 row-end-2 absolute ${fading ? "inset-x-0 top-0" : "inset-0"} z-0 flex flex-col justify-start overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--inline-html-placeholder-bg,var(--surface-inset))] px-4 py-3.5 transition-opacity duration-150 motion-reduce:transition-none ${fading ? "opacity-0" : "opacity-100"}`
          : `col-start-1 row-start-1 flex w-full flex-col justify-start overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--inline-html-placeholder-bg,var(--surface-inset))] px-4 py-3.5 transition-opacity duration-150 motion-reduce:transition-none ${fading ? "opacity-0" : "opacity-100"}`
      }
      style={
        overlay
          ? fading
            ? { height: resolvedHeight, maxHeight: "100%" }
            : undefined
          : { height: resolvedHeight }
      }
    >
      <span className="flex min-w-0 items-center justify-between gap-3">
        {displayTitle ? (
          <span className="min-w-0 truncate type-small font-medium text-[var(--text-secondary)]">
            {displayTitle}
          </span>
        ) : (
          <span
            aria-hidden
            className="block h-3.5 w-32 animate-pulse rounded-[var(--radius-badge)] bg-[var(--preview-loading-bone)] motion-reduce:animate-none"
            style={BREATHING_STYLE}
          />
        )}
        <span className="inline-flex shrink-0 items-center gap-1.5 type-meta text-[var(--text-tertiary)]">
          <Spinner size={12} aria-hidden />
          <span>{t(presentation.labelKey)}</span>
        </span>
      </span>
      <span aria-hidden className="flex flex-1 flex-col justify-start gap-2 pt-3.5">
        <span
          className="block h-2.5 w-[72%] max-w-[420px] animate-pulse rounded-[var(--radius-badge)] bg-[var(--preview-loading-bone)] motion-reduce:animate-none"
          style={BREATHING_STYLE}
        />
        <span
          className="block h-2.5 w-[92%] max-w-[560px] animate-pulse rounded-[var(--radius-badge)] bg-[var(--preview-loading-bone)] motion-reduce:animate-none"
          style={BREATHING_STYLE}
        />
        <span
          className="block h-2.5 w-[48%] max-w-[280px] animate-pulse rounded-[var(--radius-badge)] bg-[var(--preview-loading-bone)] motion-reduce:animate-none"
          style={BREATHING_STYLE}
        />
      </span>
    </span>
  );
}
