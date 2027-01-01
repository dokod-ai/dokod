import { useEffect, useMemo } from "react";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import {
  CheckIcon,
  CopyIcon,
  LarkBrandIcon,
  OpenLinkLinedIcon,
  RetryLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { AutoHeightMorph } from "../../../shared/AutoHeightMorph";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { useDokodI18n } from "../../../i18n";
import { preloadNewComputerDialog } from "../../computers/presentation";
import type { RegistrationController } from "../contract";
import {
  ChannelDialogReadinessCard,
  channelReadinessActionLabel,
  type ChannelReadinessActions,
} from "./ChannelReadinessNotice";
import { registrationQr } from "./registration-qr";

export function RegistrationDialog({
  service,
  readiness,
}: {
  service: RegistrationController;
  readiness?: ChannelReadinessActions;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store);
  const uri =
    state.open && state.status === "pending"
      ? state.registration?.verificationUri
      : undefined;
  const qr = useMemo(
    () => (uri === undefined ? null : registrationQr(uri)),
    [uri],
  );
  const { copied, copy: copyWithFeedback, reset: resetCopied } = useCopyFeedback({
    copiedLabel: t("assistant.channels.registration.copied"),
  });
  useEffect(() => {
    if (!state.open) resetCopied();
  }, [resetCopied, state.open]);

  const expiringSoon = state.remainingSeconds > 0 && state.remainingSeconds <= 30;
  const brandName =
    state.brand === "lark"
      ? t("assistant.channels.brands.lark")
      : t("assistant.channels.brands.feishu");
  const isTerminal =
    state.status === "denied" ||
    state.status === "expired" ||
    state.status === "failed";
  const readinessNeeded =
    state.status === "done" && readiness && readiness.state !== "ready"
      ? readiness
      : null;
  const failedMessage = (() => {
    switch (state.registration?.lastError) {
      case "app_already_bound":
        return t("assistant.channels.registration.terminal.appAlreadyBound");
      case "app_unbound":
        return t("assistant.channels.registration.terminal.appUnbound");
      case "credential_verification_failed":
        return t("assistant.channels.registration.terminal.credentialVerificationFailed");
      case "access_control_denied":
        return t("assistant.channels.registration.terminal.accessControlDenied", { brand: brandName });
      default:
        return t("assistant.channels.registration.terminal.failed");
    }
  })();
  const terminal = {
    denied: t("assistant.channels.registration.terminal.denied"),
    expired: t("assistant.channels.registration.terminal.expired"),
    failed: failedMessage,
  };
  const showFooter =
    state.status === "done" ||
    Boolean(readinessNeeded) ||
    Boolean(state.error) ||
    state.canRetry;

  return (
    <Dialog
      open={state.open}
      onOpenChange={(open) => {
        if (!open) service.close();
      }}
    >
      <DialogContent
        layer="nested"
        className="dokod-dialog sm:max-w-[420px]"
        closeLabel={t("assistant.channels.registration.closeLabel")}
      >
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)]"
            >
              <LarkBrandIcon size={18} />
            </span>
            <DialogTitle>
              {t("assistant.channels.registration.title", { brand: brandName })}
            </DialogTitle>
          </div>
          <DialogDescription>
            {t("assistant.channels.registration.description", { brand: brandName })}
          </DialogDescription>
        </DialogHeader>

        <AutoHeightMorph innerClassName="flex flex-col gap-3">
          {state.status === "starting" ? (
            <div
              role="status"
              aria-busy="true"
              aria-label={t("assistant.channels.registration.starting")}
              className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4"
            >
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          ) : null}

          {state.status === "pending" && state.registration ? (
            <div className="flex min-w-0 flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
              {qr ? (
                <div className="relative mx-auto overflow-hidden rounded-xl border border-[var(--border-1)] bg-white p-2 shadow-xs">
                  <svg
                    role="img"
                    aria-label={t("assistant.channels.registration.qrAria")}
                    viewBox={`0 0 ${qr.size} ${qr.size}`}
                    width="196"
                    height="196"
                    className="block h-auto max-w-full"
                    shapeRendering="crispEdges"
                  >
                    <rect width={qr.size} height={qr.size} fill="white" />
                    <path d={qr.path} fill="black" />
                  </svg>
                  <div aria-hidden className="dokod-qr-laser" />
                </div>
              ) : (
                <p className="m-0 type-small text-[var(--text-secondary)]">
                  {t("assistant.channels.registration.qrTooLong")}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" asChild>
                  <a
                    href={state.registration.verificationUri}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-open-external
                  >
                    <OpenLinkLinedIcon aria-hidden size={14} />
                    {t("assistant.channels.registration.openBrand", {
                      brand: brandName,
                    })}
                  </a>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={(event) => {
                    void copyWithFeedback(state.registration!.verificationUri, {
                      anchor: event.currentTarget,
                    });
                  }}
                >
                  <CopyStateIcon
                    copied={copied}
                    idleIcon={<CopyIcon aria-hidden size={14} />}
                    copiedIcon={
                      <CheckIcon
                        aria-hidden
                        size={14}
                        className="text-[var(--state-success)]"
                      />
                    }
                  />
                  <span className={copied ? "text-[var(--state-success)]" : undefined}>
                    {copied
                      ? t("assistant.channels.registration.copied")
                      : t("assistant.channels.registration.copyLink")}
                  </span>
                </Button>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-[var(--border-1)] pt-2.5 type-meta text-[var(--text-secondary)]">
                <span role="status">
                  {t("assistant.channels.registration.waitingScan")}
                </span>
                {state.remainingSeconds > 0 ? (
                  <span
                    className={`tabular-nums ${
                      expiringSoon
                        ? "font-medium text-[var(--state-warning)]"
                        : "text-[var(--text-tertiary)]"
                    }`}
                  >
                    {t("assistant.channels.remainingSeconds", {
                      count: state.remainingSeconds,
                    })}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}

          {state.status === "done" ? (
            <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
              <div
                role="status"
                className="dokod-pop-check flex items-center gap-2 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--state-success)_35%,var(--border-1))] bg-[color-mix(in_srgb,var(--state-success)_10%,transparent)] px-3 py-2 type-small font-medium text-[var(--state-success)]"
              >
                <CheckIcon aria-hidden size={16} />
                <span>
                  {t("assistant.channels.registration.boundSuccess", {
                    name:
                      state.registration?.connection?.displayName ||
                      t("assistant.channels.registration.botFallbackName"),
                  })}
                </span>
              </div>
              <p className="m-0 type-small text-[var(--text-secondary)]">
                {t("assistant.channels.registration.connectedNextStep")}
              </p>
            </div>
          ) : null}

          {isTerminal ? (
            <div className="flex items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
              <p role="status" className="m-0 type-small text-[var(--text-secondary)]">
                {terminal[state.status]}
              </p>
              <Button
                size="sm"
                className="shrink-0"
                onClick={() => service.restart()}
              >
                <RetryLinedIcon aria-hidden size={14} />
                {t("assistant.channels.registration.restart")}
              </Button>
            </div>
          ) : null}

          {readinessNeeded ? (
            <ChannelDialogReadinessCard state={readinessNeeded.state} />
          ) : null}

          {state.error ? (
            <p
              role="alert"
              className="m-0 rounded-lg border border-[color-mix(in_srgb,var(--state-danger)_35%,var(--border-1))] bg-[color-mix(in_srgb,var(--state-danger)_8%,transparent)] px-3 py-2 type-meta text-[var(--state-danger)]"
            >
              {state.error}
            </p>
          ) : null}
        </AutoHeightMorph>

        {showFooter ? (
          <DialogFooter>
            <Button variant="ghost" onClick={() => service.close()}>
              {readinessNeeded
                ? t("assistant.settings.channels.readiness.later")
                : state.status === "done"
                  ? t("assistant.channels.registration.done")
                  : t("assistant.channels.registration.cancel")}
            </Button>
            {readinessNeeded && readinessNeeded.state !== "ready" ? (
              <Button
                onMouseEnter={() => {
                  if (readinessNeeded.state === "no_computer") void preloadNewComputerDialog();
                }}
                onFocus={() => {
                  if (readinessNeeded.state === "no_computer") void preloadNewComputerDialog();
                }}
                onClick={() => {
                  service.close();
                  if (readinessNeeded.state === "no_computer") {
                    readinessNeeded.onCreateComputer();
                  } else {
                    readinessNeeded.onOpenComputers();
                  }
                }}
              >
                {channelReadinessActionLabel(readinessNeeded.state, t)}
              </Button>
            ) : state.canRetry ? (
              <Button onClick={() => service.retry()}>
                <RetryLinedIcon aria-hidden size={14} />
                {t("assistant.channels.registration.retry")}
              </Button>
            ) : null}
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
