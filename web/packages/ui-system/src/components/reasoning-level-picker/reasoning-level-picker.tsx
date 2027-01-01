import * as React from "react";

import { Button } from "#components/button";
import { SegmentBar } from "../segment-bar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "#components/select";
import { Skeleton } from "#components/skeleton";
import { Spinner } from "#components/spinner";
import { cn } from "#lib/utils";
import { playUiSound } from "#sound";

export interface ReasoningLevelOption {
  /** Stable machine value owned by backend / model adapter (never localized copy). */
  readonly value: string;
  /** Localized display label shown to the user. */
  readonly label: string;
  /** Optional grounded explanation for this effort tier. */
  readonly description?: string;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
}

export type ReasoningLevelPresentation = "auto" | "segmented" | "select";

export interface ReasoningLevelPickerLabels {
  readonly ariaLabel: string;
  readonly placeholder: string;
  readonly empty: string;
  readonly retry: string;
  readonly saving?: string;
  readonly saved?: string;
  readonly singleOptionHint?: string;
}

export interface ReasoningLevelPickerProps {
  readonly modelId: string;
  readonly options: ReadonlyArray<ReasoningLevelOption>;
  readonly value: string | null;
  readonly onValueChange: (nextValue: string) => void;
  /**
   * `auto` renders `SegmentBar` (radio semantics) when container width >= 320px,
   * 2..4 short options exist, and descriptions are absent; otherwise switches to
   * `Select` while preserving the active value without firing `onValueChange`.
   */
  readonly presentation?: ReasoningLevelPresentation;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly saving?: boolean;
  readonly error?: string;
  readonly onRetry?: () => void;
  readonly labels: ReasoningLevelPickerLabels;
  readonly size?: "compact" | "default";
  readonly className?: string;
}

const SEGMENT_MIN_CONTAINER_WIDTH_PX = 320;
const SEGMENT_MAX_OPTION_COUNT = 4;
const SEGMENT_MAX_LABEL_LENGTH = 10;

function canUseSegmentedPresentation(
  options: ReadonlyArray<ReasoningLevelOption>,
  containerWidth: number,
): boolean {
  if (containerWidth > 0 && containerWidth < SEGMENT_MIN_CONTAINER_WIDTH_PX) {
    return false;
  }
  if (options.length < 2 || options.length > SEGMENT_MAX_OPTION_COUNT) {
    return false;
  }
  return options.every(
    (option) =>
      option.label.length <= SEGMENT_MAX_LABEL_LENGTH && !option.description,
  );
}

/**
 * Host-agnostic reasoning effort selector implementing the dokod Design System
 * contract (RP-01 through RP-13): unified data shape, deterministic responsive
 * switching between segmented radio group and select dropdown, and explicit
 * loading / empty / single-option / error / saving states.
 */
function ReasoningLevelPicker({
  modelId,
  options,
  value,
  onValueChange,
  presentation = "auto",
  disabled = false,
  loading = false,
  saving = false,
  error,
  onRetry,
  labels,
  size = "compact",
  className,
}: ReasoningLevelPickerProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = React.useState<number>(0);

  React.useEffect(() => {
    const node = containerRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const update = () => setContainerWidth(node.getBoundingClientRect().width);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const resolvedValue =
    value !== null && options.some((option) => option.value === value)
      ? value
      : "";
  const activeOption = options.find((option) => option.value === resolvedValue);

  const resolvedPresentation: "segmented" | "select" =
    presentation === "select"
      ? "select"
      : presentation === "segmented"
        ? "segmented"
        : canUseSegmentedPresentation(options, containerWidth)
          ? "segmented"
          : "select";

  const handleSelectValue = (nextValue: string) => {
    if (disabled || saving || nextValue === value) return;
    const option = options.find((item) => item.value === nextValue);
    if (!option || option.disabled) return;
    playUiSound("ratchet");
    onValueChange(nextValue);
  };

  return (
    <div
      ref={containerRef}
      data-slot="reasoning-level-picker"
      data-model-id={modelId}
      data-presentation={resolvedPresentation}
      className={cn("flex min-w-0 flex-col gap-1.5", className)}
    >
      {loading ? (
        <div
          aria-busy="true"
          aria-label={labels.ariaLabel}
          className="flex items-center gap-2"
        >
          <Skeleton className="h-[var(--control-md)] w-full max-w-[260px] rounded-[var(--radius-input)]" />
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-input)] border border-[color-mix(in_srgb,var(--state-danger)_30%,transparent)] bg-[var(--surface-danger-subtle)] px-3 py-1.5 type-meta text-[var(--state-danger)]"
        >
          <span className="min-w-0 break-words">{error}</span>
          {onRetry ? (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={onRetry}
            >
              {labels.retry}
            </Button>
          ) : null}
        </div>
      ) : options.length === 0 ? (
        <div
          aria-disabled="true"
          className="flex h-[var(--control-md)] items-center rounded-[var(--radius-input)] border border-[var(--border-2)] bg-[var(--transparency-block)] px-3 type-meta text-[var(--text-disabled)]"
        >
          {labels.empty}
        </div>
      ) : options.length === 1 ? (
        <div
          role="status"
          aria-label={labels.ariaLabel}
          className="flex h-[var(--control-md)] items-center justify-between gap-2 rounded-[var(--radius-input)] border border-[var(--card-edge)] bg-[var(--surface-quiet)] px-3 type-small text-[var(--text-secondary)]"
        >
          <span className="truncate font-medium text-[var(--text-primary)]">
            {options[0]?.label}
          </span>
          {labels.singleOptionHint ? (
            <span className="shrink-0 type-meta text-[var(--text-tertiary)]">
              {labels.singleOptionHint}
            </span>
          ) : null}
        </div>
      ) : resolvedPresentation === "segmented" ? (
        <div className="flex min-w-0 items-center gap-2">
          <SegmentBar
            ariaLabel={labels.ariaLabel}
            role="radiogroup"
            size={size}
            width="equal"
            className="w-full max-w-[360px]"
            value={resolvedValue}
            segments={options.map((option) => ({
              value: option.value,
              label: option.label,
              disabled: disabled || saving || option.disabled,
              tooltip: option.disabled ? option.disabledReason : option.description,
            }))}
            onValueChange={handleSelectValue}
          />
          {saving ? (
            <span
              role="status"
              className="inline-flex shrink-0 items-center gap-1 type-meta text-[var(--text-tertiary)]"
            >
              <Spinner size={14} />
              {labels.saving ? <span>{labels.saving}</span> : null}
            </span>
          ) : null}
        </div>
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          <Select
            value={resolvedValue || undefined}
            disabled={disabled || saving}
            onValueChange={handleSelectValue}
          >
            <SelectTrigger
              size={size === "compact" ? "sm" : "default"}
              aria-label={labels.ariaLabel}
              className="min-w-0 flex-1"
            >
              <SelectValue placeholder={labels.placeholder} />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem
                  key={option.value}
                  value={option.value}
                  disabled={option.disabled}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{option.label}</span>
                    {option.disabled && option.disabledReason ? (
                      <span className="type-meta text-[var(--text-tertiary)]">
                        {option.disabledReason}
                      </span>
                    ) : option.description ? (
                      <span className="type-meta text-[var(--text-tertiary)]">
                        {option.description}
                      </span>
                    ) : null}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {saving ? (
            <span
              role="status"
              className="inline-flex shrink-0 items-center gap-1 type-meta text-[var(--text-tertiary)]"
            >
              <Spinner size={14} />
              {labels.saving ? <span>{labels.saving}</span> : null}
            </span>
          ) : null}
        </div>
      )}

      {activeOption?.description && !error && !loading ? (
        <p className="type-meta m-0 text-[var(--text-tertiary)]">
          {activeOption.description}
        </p>
      ) : null}
    </div>
  );
}

export { ReasoningLevelPicker };
