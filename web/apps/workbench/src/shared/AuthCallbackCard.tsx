import { useEffect, useRef, useState, type ReactNode } from "react";
import { MAC_APP_LINK, MOBILE_APP_LINK, type AuthorizationReturnTarget } from "@dokod/sdk";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { RefreshIcon } from "@dokod/ui-system/icons";
import {
  FailedLinedIcon,
  SuccessLinedIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { CircuitStatusTrack, type CircuitState } from "./CircuitStatusTrack";
import { DokodWordmark } from "./DokodWordmark";
import { useDokodI18n } from "../i18n";

export type AuthCallbackStatus = "running" | "ok" | "error" | "info";

export interface AuthCallbackTrack {
  leftLabel: string;
  rightLabel: string;
  state: CircuitState;
  badge: string;
}

export function AuthCallbackCard({
  eyebrow,
  title,
  status,
  message,
  meta,
  icon,
  track,
  allowClose = false,
  onRetry,
  onActionClick,
  onClose,
  actionLabel,
  actionHref = "/",
  returnTarget = "",
  children,
}: {
  eyebrow: string;
  title: string;
  status: AuthCallbackStatus;
  message?: string;
  meta?: string;
  icon?: ReactNode;
  track?: AuthCallbackTrack;
  allowClose?: boolean;
  onRetry?: () => void;
  onActionClick?: () => void;
  onClose?: () => void;
  actionLabel?: string;
  actionHref?: string;
  /**
   * Where the authorization started. A dokod app opened this tab in the
   * system browser, where no script may close it and `/` is the web
   * workbench, so the action opens the app. The Mac page says how to close
   * the tab; the phone page also goes back to the app once it succeeds.
   */
  returnTarget?: AuthorizationReturnTarget;
  children?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const macApp = returnTarget === "mac_app";
  const mobileApp = returnTarget === "mobile_app";
  const resolvedActionLabel = macApp
    ? t("common.authCallback.openMacApp")
    : mobileApp
      ? t("common.authCallback.returnToMobileApp")
      : (actionLabel ?? t("common.authCallback.returnToWorkbench"));
  const resolvedActionHref = macApp ? MAC_APP_LINK : mobileApp ? MOBILE_APP_LINK : actionHref;
  const [closeBlocked, setCloseBlocked] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  // Browsers may ask first or refuse to open an app without a tap; the action
  // button stays as the way back.
  const returnToMobileApp = mobileApp && status === "ok";
  const returnedRef = useRef(false);
  useEffect(() => {
    if (!returnToMobileApp || returnedRef.current) return;
    returnedRef.current = true;
    window.location.assign(MOBILE_APP_LINK);
  }, [returnToMobileApp]);

  const handleClose = () => {
    onClose?.();
    window.close();
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      setCloseBlocked(true);
    }, 250);
  };

  const iconPalette =
    status === "ok"
      ? {
          color: "var(--state-success)",
          borderColor: "color-mix(in srgb, var(--state-success) 26%, var(--border-1))",
          backgroundColor: "color-mix(in srgb, var(--state-success) 10%, var(--background-fronted))",
        }
      : status === "error"
        ? {
            color: "var(--state-danger)",
            borderColor: "color-mix(in srgb, var(--state-danger) 28%, var(--border-1))",
            backgroundColor: "color-mix(in srgb, var(--state-danger) 10%, var(--background-fronted))",
          }
        : status === "running"
          ? {
              color: "var(--status-info-strong)",
              borderColor: "color-mix(in srgb, var(--status-info-strong) 26%, var(--border-1))",
              backgroundColor: "color-mix(in srgb, var(--status-info-strong) 10%, var(--background-fronted))",
            }
          : {
              color: "var(--text-secondary)",
              borderColor: "var(--border-1)",
              backgroundColor: "var(--background-soft)",
            };

  const statusIcon =
    icon ??
    (status === "ok" ? (
      <SuccessLinedIcon aria-hidden size={20} />
    ) : status === "error" ? (
      <FailedLinedIcon aria-hidden size={20} />
    ) : status === "running" ? (
      <Spinner size={18} />
    ) : (
      <WarningLinedIcon aria-hidden size={20} />
    ));

  return (
    <div className="flex min-h-dvh w-full flex-col items-center justify-center bg-[var(--background)] px-4 py-10 text-[var(--text-primary)]">
      <a
        href="/"
        aria-label={t("common.nav.workbenchAriaLabel")}
        className="mb-6 inline-flex items-center text-[var(--text-primary)] no-underline opacity-85 transition-opacity hover:opacity-100"
      >
        <DokodWordmark
          className="block h-[22px] w-auto"
          dotStyle={{ fill: "var(--dokod-brand)" }}
        />
      </a>

      <main className="w-full max-w-[448px] rounded-[var(--radius-dialog)] border border-[var(--border-1)] bg-[var(--background-fronted)] p-6 shadow-[var(--shadow-panel)] sm:p-7">
        <div className="flex items-start gap-3.5">
          <div
            className="grid size-10 shrink-0 place-items-center rounded-xl border"
            style={iconPalette}
          >
            {statusIcon}
          </div>
          <div className="min-w-0 flex-1 pt-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="type-meta font-medium text-[var(--text-tertiary)]">
                {eyebrow}
              </span>
              {meta ? (
                <span className="inline-flex items-center rounded-full border border-[var(--border-1)] bg-[var(--background-soft)] px-2 py-px text-[11px] leading-4 font-medium text-[var(--text-secondary)] tabular-nums">
                  {meta}
                </span>
              ) : null}
            </div>
            <h1 className="mt-1 text-[17px] leading-6 font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              {title}
            </h1>
          </div>
        </div>

        {track ? (
          <div className="mt-5 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--background-soft)] px-3.5 py-3">
            <CircuitStatusTrack
              leftLabel={track.leftLabel}
              rightLabel={track.rightLabel}
              state={track.state}
              badge={track.badge}
            />
          </div>
        ) : null}

        {children ? <div className="mt-4">{children}</div> : null}

        {message ? (
          status === "error" ? (
            <div
              role="alert"
              className="mt-4 rounded-[var(--radius-control)] border px-3.5 py-2.5 type-small leading-relaxed"
              style={{
                color: "var(--state-danger)",
                borderColor: "color-mix(in srgb, var(--state-danger) 28%, var(--border-1))",
                backgroundColor: "color-mix(in srgb, var(--state-danger) 7%, var(--background-fronted))",
              }}
            >
              {message}
            </div>
          ) : (
            <p
              role="status"
              className="mt-4 type-small leading-relaxed text-[var(--text-secondary)]"
            >
              {message}
            </p>
          )
        ) : null}

        <div className="mt-6 flex flex-wrap items-center gap-2.5 border-t border-[var(--border-1)] pt-5">
          {status === "error" && onRetry ? (
            <Button
              type="button"
              size="dialog"
              className="min-w-[140px] flex-1"
              onClick={onRetry}
            >
              <RefreshIcon size={14} aria-hidden />
              <span>{t("common.actions.retry")}</span>
            </Button>
          ) : null}
          <Button
            asChild
            size="dialog"
            variant={status === "error" && onRetry ? "outline" : "default"}
            className="min-w-[140px] flex-1"
          >
            <a href={resolvedActionHref} onClick={onActionClick}>
              {resolvedActionLabel}
            </a>
          </Button>
          {allowClose && !macApp && !mobileApp && !closeBlocked ? (
            <Button
              type="button"
              variant="outline"
              size="dialog"
              onClick={handleClose}
            >
              {t("common.authCallback.closeTab")}
            </Button>
          ) : null}
        </div>

        {macApp || closeBlocked ? (
          <p className="mt-2.5 type-meta text-[var(--text-tertiary)]">
            {t(macApp ? "common.authCallback.closeTabShortcut" : "common.authCallback.closeBlocked")}
          </p>
        ) : null}
      </main>
    </div>
  );
}
