import { useCallback, useEffect, useRef, useState } from "react";
import type { InboxPullRequestDetail, InboxPullRequestMergeInput, InboxPullRequestMergeMethod } from "@dokod/sdk";
import { Button } from "@dokod/ui-system/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { ChevronDownIcon, CloseIcon, GitMergeIcon } from "@dokod/ui-system/icons/system-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { cn, isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";

const copy = "assistant.inbox.pullRequestDetail";
const MERGE_CONFIRM_AUTO_RESET_MS = 4500;

export function InboxPullRequestMerge({
  detail,
  methods,
  blocked,
  onMerge,
  onDisableAutoMerge,
  mode = "merge",
  disabledReason,
  variant = "primary",
  size = "sm",
  compactLabel = false,
  menuAlign = "start",
}: {
  readonly detail: InboxPullRequestDetail;
  readonly methods: readonly InboxPullRequestMergeMethod[];
  readonly blocked: boolean;
  readonly onMerge: (input: InboxPullRequestMergeInput) => Promise<void>;
  readonly onDisableAutoMerge?: () => Promise<void>;
  readonly mode?: "merge" | "auto_merge" | "auto_merge_active";
  readonly disabledReason?: string;
  readonly variant?: "primary" | "outline";
  readonly size?: "xs" | "sm";
  readonly compactLabel?: boolean;
  readonly menuAlign?: "start" | "end";
}) {
  const { t } = useDokodI18n();
  const [selected, setSelected] = useState<InboxPullRequestMergeMethod>();
  const [armedTarget, setArmedTarget] = useState<{
    readonly headSha: string;
    readonly method: InboxPullRequestMergeMethod;
    readonly autoMerge: boolean;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const timerRef = useRef<number | null>(null);
  /** The time the armed button has left: since `startedAt` while the timer runs, frozen while it is pointed at. */
  const countdownRef = useRef({ leftMs: 0, startedAt: 0 });
  const confirmRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);
  const method = selected && methods.includes(selected) ? selected : methods[0];
  const isAutoMerge = mode === "auto_merge";

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
    };
  }, [clearTimer]);

  useEffect(() => {
    if (!armedTarget) return;
    if (
      !method ||
      armedTarget.headSha !== detail.headSha ||
      armedTarget.method !== method ||
      armedTarget.autoMerge !== isAutoMerge
    ) {
      clearTimer();
      setArmedTarget(null);
    }
  }, [armedTarget, clearTimer, detail.headSha, isAutoMerge, method]);

  const isBusy = submitting;

  if (mode === "auto_merge_active") {
    const cancelDisabled = blocked || isBusy || !onDisableAutoMerge;
    const cancelAutoMerge = () => {
      if (cancelDisabled || !onDisableAutoMerge) return;
      playUiSound("off");
      setSubmitting(true);
      void onDisableAutoMerge().finally(() => {
        if (!mountedRef.current) return;
        setSubmitting(false);
      });
    };
    return (
      <span className="dokod-inbox-pr-merge" data-variant="outline" data-mode="auto_merge_active" aria-busy={isBusy}>
        <Button
          type="button"
          variant="outline"
          size={size}
          disabled={cancelDisabled}
          sound={false}
          className="dokod-inbox-pr-merge-trigger"
          onClick={cancelAutoMerge}
        >
          <CloseIcon aria-hidden size={13} />
          <span>{t(`${copy}.cancelAutoMerge`)}</span>
        </Button>
      </span>
    );
  }

  if (!method) return null;

  const disabled = blocked || isBusy || Boolean(disabledReason);
  const armed =
    armedTarget !== null &&
    armedTarget.headSha === detail.headSha &&
    armedTarget.method === method &&
    armedTarget.autoMerge === isAutoMerge;
  const methodLabel = t(`${copy}.mergeMethods.${method}`);
  const triggerLabel = isAutoMerge
    ? t(`${copy}.autoMerge`)
    : compactLabel || method === "merge"
      ? t(`${copy}.merge`)
      : t(`${copy}.mergeShort.${method}`);
  const confirmLabel = isAutoMerge
    ? t(`${copy}.confirmAutoMerge`)
    : t(`${copy}.confirmMerge`);
  const buttonVariant = variant === "primary" ? "default" : "outline";

  const startCountdown = (leftMs: number) => {
    clearTimer();
    countdownRef.current = { leftMs, startedAt: performance.now() };
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setArmedTarget(null);
    }, leftMs);
  };

  const pauseCountdown = () => {
    if (timerRef.current === null) return;
    clearTimer();
    const { leftMs, startedAt } = countdownRef.current;
    countdownRef.current = { leftMs: Math.max(0, leftMs - (performance.now() - startedAt)), startedAt: 0 };
  };

  const arm = () => {
    if (disabled) return;
    setArmedTarget({ headSha: detail.headSha, method, autoMerge: isAutoMerge });
    playUiSound("tick");
    requestAnimationFrame(() => confirmRef.current?.focus());
    startCountdown(MERGE_CONFIRM_AUTO_RESET_MS);
  };

  const disarm = () => {
    if (isBusy) return;
    clearTimer();
    playUiSound("off");
    setArmedTarget(null);
  };

  const confirm = () => {
    if (disabled || !armedTarget) return;
    if (
      armedTarget.headSha !== detail.headSha ||
      armedTarget.method !== method ||
      armedTarget.autoMerge !== isAutoMerge
    ) {
      clearTimer();
      setArmedTarget(null);
      return;
    }
    const locked = armedTarget;
    clearTimer();
    playUiSound("confirm");
    setArmedTarget(null);
    setSubmitting(true);
    void onMerge({
      method: locked.method,
      expectedHeadSha: locked.headSha,
      ...(locked.autoMerge ? { autoMerge: true } : {}),
    }).finally(() => {
      if (!mountedRef.current) return;
      setSubmitting(false);
    });
  };

  const triggerControl = armed || isBusy ? (
    <span
      data-slot="inline-confirm-group"
      data-confirm-placement="start"
      className={cn(
        "dokod-step-in dokod-inbox-pr-merge-trigger inline-flex shrink-0 items-center",
        size === "xs" ? "gap-1" : "gap-1.5",
      )}
      onPointerEnter={pauseCountdown}
      onPointerLeave={() => {
        if (armed && timerRef.current === null) startCountdown(countdownRef.current.leftMs);
      }}
      onKeyDown={(event) => {
        if (!isImeKeyboardEvent(event) && event.key === "Escape" && !isBusy) {
          event.stopPropagation();
          disarm();
        }
      }}
    >
      <Button
        ref={confirmRef}
        type="button"
        size={size}
        variant="default"
        disabled={disabled}
        sound={false}
        onClick={confirm}
      >
        {confirmLabel}
      </Button>
      <Button
        type="button"
        size={size}
        variant="ghost"
        disabled={isBusy}
        sound={false}
        onClick={disarm}
      >
        {t("common.actions.cancel")}
      </Button>
    </span>
  ) : (
    <Button
      type="button"
      variant={buttonVariant}
      size={size}
      disabled={disabled}
      sound={false}
      className="dokod-inbox-pr-merge-trigger"
      onClick={arm}
    >
      <GitMergeIcon aria-hidden size={13} />
      <span>{triggerLabel}</span>
    </Button>
  );

  const mergeGroup = (
    <span
      className="dokod-inbox-pr-merge"
      data-variant={variant}
      data-mode={mode}
      data-split={methods.length > 1 ? "true" : undefined}
      aria-busy={isBusy}
    >
      {triggerControl}
      {methods.length > 1 ? (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant={buttonVariant}
              size={size === "xs" ? "icon-xs" : "icon-sm"}
              disabled={disabled}
              className="dokod-inbox-pr-merge-caret"
              aria-label={t(`${copy}.chooseMergeMethod`, { method: methodLabel })}
            >
              <ChevronDownIcon aria-hidden size={13} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align={menuAlign}
            side="top"
            mobilePresentation="anchored"
            className="dokod-inbox-pr-footer-menu w-max min-w-[152px]"
          >
            <DropdownMenuRadioGroup value={method}>
              {methods.map(value => (
                <DropdownMenuRadioItem
                  key={value}
                  value={value}
                  onSelect={() => {
                    clearTimer();
                    setSelected(value);
                    setArmedTarget(null);
                  }}
                >
                  {t(`${copy}.mergeMethods.${value}`)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </span>
  );

  if (disabledReason && !armed && !isBusy) {
    return (
      <QuickTooltip label={disabledReason}>
        <span className="inline-flex shrink-0">{mergeGroup}</span>
      </QuickTooltip>
    );
  }
  return mergeGroup;
}
