import { useEffect, useId, useMemo } from "react";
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
import { Input } from "@dokod/ui-system/components/input";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import {
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  LarkBrandIcon,
  OpenLinkLinedIcon,
  RefreshIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { cn, preventImeSubmit } from "@dokod/ui-system/utils";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { InlineLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import type { FeishuResourcesController, IAssistantService } from "../contract";
import { GuestConversationSettings } from "./GuestConversationSettings";
import { registrationQr } from "./registration-qr";

export function FeishuResourcesDialog({
  service,
  assistantService,
}: {
  service: FeishuResourcesController;
  assistantService?: IAssistantService;
}) {
  const { t } = useDokodI18n();
  const missingScopesTitleId = useId();
  const state = useSnapshot(service.store, { sync: true });
  const authorization = state.authorization;
  const flowPending = state.open && authorization?.flowStatus === "pending";
  const uri = flowPending ? authorization.verificationUri : "";
  const qr = useMemo(() => (uri ? registrationQr(uri) : null), [uri]);
  const { copied, copy: copyWithFeedback, reset: resetCopied } = useCopyFeedback({
    copiedLabel: t("assistant.channels.registration.copied"),
  });
  useEffect(() => {
    if (!state.open) resetCopied();
  }, [resetCopied, state.open]);

  const brandName =
    state.brand === "lark"
      ? t("assistant.channels.brands.lark")
      : t("assistant.channels.brands.feishu");
  const flowStatusText = {
    pending: t("assistant.channels.feishuResources.flowStatus.pending", {
      brand: brandName,
    }),
    denied: t("assistant.channels.feishuResources.flowStatus.denied"),
    expired: t("assistant.channels.feishuResources.flowStatus.expired"),
    wrong_user: t("assistant.channels.feishuResources.flowStatus.wrong_user"),
  };
  const activeFlowNotice =
    state.watchingFlow && authorization?.flowStatus
      ? flowStatusText[authorization.flowStatus]
      : "";
  const isConnected = authorization?.status === "connected";
  const missingScopes = isConnected ? authorization.missingScopes : [];
  const showMissingScopes = missingScopes.length > 0 && !flowPending;
  const grantNotice =
    authorization && authorization.status !== "connected"
      ? t(`assistant.channels.feishuResources.status.${authorization.status}`)
      : "";
  const showAuthorizationNotice = Boolean(grantNotice || showMissingScopes || activeFlowNotice);
  const showGuestDivider = uri || grantNotice || activeFlowNotice || state.busy || state.error;
  const appPermissionsAction = authorization?.actionUrl ? (
    <Button
      variant={showMissingScopes ? "link" : "outline"}
      size="sm"
      className={cn(
        "h-auto min-h-[var(--control-sm)] max-w-full whitespace-normal text-left",
        showMissingScopes && "px-0 type-meta text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
      )}
      asChild
    >
      <a href={authorization.actionUrl} target="_blank" rel="noopener noreferrer" data-open-external>
        <OpenLinkLinedIcon aria-hidden size={13} />
        <span>{t("assistant.channels.feishuResources.openAppPermissions", { brand: brandName })}</span>
      </a>
    </Button>
  ) : null;

  return (
    <Dialog
      open={state.open}
      onOpenChange={(open) => {
        if (!open) service.close();
      }}
    >
      <DialogContent
        layer="nested"
        className="dokod-dialog !flex max-h-[min(86dvh,740px)] flex-col overflow-hidden sm:max-w-[460px]"
        closeLabel={t("assistant.channels.feishuResources.closeLabel", {
          brand: brandName,
        })}
      >
        <DialogHeader className="shrink-0">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)]"
            >
              <LarkBrandIcon size={18} />
            </span>
            <DialogTitle>
              {t("assistant.channels.feishuResources.title", { brand: brandName })}
            </DialogTitle>
          </div>
          <DialogDescription>
            {t("assistant.channels.feishuResources.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain">
          {state.busy && !authorization ? (
            <div
              role="status"
              aria-busy="true"
              aria-label={t("assistant.channels.feishuResources.preparing")}
              className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4"
            >
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          ) : null}

          {uri ? (
            <div className="flex min-w-0 flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
              {qr ? (
                <div className="relative mx-auto overflow-hidden rounded-xl border border-[var(--border-1)] bg-white p-2 shadow-xs">
                  <svg
                    role="img"
                    aria-label={t("assistant.channels.feishuResources.qrAria")}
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
              ) : null}

              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" asChild>
                  <a href={uri} target="_blank" rel="noopener noreferrer" data-open-external>
                    <OpenLinkLinedIcon aria-hidden size={14} />
                    {t("assistant.channels.feishuResources.openAuthPage", {
                      brand: brandName,
                    })}
                  </a>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={(event) => {
                    void copyWithFeedback(uri, {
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

              {activeFlowNotice ? (
                <p
                  role="status"
                  className="m-0 border-t border-[var(--border-1)] pt-2.5 type-meta text-[var(--text-secondary)]"
                >
                  {activeFlowNotice}
                </p>
              ) : null}
            </div>
          ) : showAuthorizationNotice ? (
            <div className="flex flex-col gap-2">
              {grantNotice ? (
                <p
                  role="status"
                  className="m-0 type-small text-[var(--text-secondary)]"
                >
                  {grantNotice}
                </p>
              ) : null}

              {showMissingScopes ? (
                <section
                  aria-labelledby={missingScopesTitleId}
                  className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 rounded-[var(--radius-control)] bg-[var(--surface-warning-subtle)] p-3"
                >
                  <WarningLinedIcon
                    aria-hidden
                    size={16}
                    className="mt-0.5 text-[var(--status-warning-strong)]"
                  />
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <div className="flex flex-col gap-0.5">
                      <h3 id={missingScopesTitleId} className="m-0 type-small-strong text-[var(--text-primary)]">
                        {t("assistant.channels.feishuResources.missingScopesTitle")}
                      </h3>
                      <p className="m-0 type-meta text-[var(--text-secondary)]">
                        {t("assistant.channels.feishuResources.missingScopesNotice")}
                      </p>
                    </div>
                    <ul className="m-0 list-none space-y-0.5 p-0">
                      {missingScopes.map((scope) => (
                        <li key={scope} className="type-meta text-[var(--text-secondary)]">
                          <code className="font-mono [overflow-wrap:anywhere]">{scope}</code>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="h-auto min-h-[var(--control-sm)] max-w-full border-transparent bg-[var(--transparency-block)] whitespace-normal text-[var(--text-primary)]"
                        disabled={state.busy}
                        onClick={() => service.reauthorize()}
                      >
                        {t("assistant.channels.feishuResources.reauthorizeMissingScopes")}
                      </Button>
                      {appPermissionsAction}
                    </div>
                  </div>
                </section>
              ) : null}

              {activeFlowNotice ? (
                <p
                  role="status"
                  className="m-0 type-meta text-[var(--text-secondary)]"
                >
                  {activeFlowNotice}
                </p>
              ) : null}
            </div>
          ) : null}

          {state.busy && authorization ? (
            <InlineLoadingSkeleton
              label={t("assistant.channels.feishuResources.preparing")}
              className="h-4 w-32"
            />
          ) : null}

          {state.error ? (
            <p
              role="alert"
              className="m-0 rounded-lg border border-[color-mix(in_srgb,var(--state-danger)_35%,var(--border-1))] bg-[color-mix(in_srgb,var(--state-danger)_8%,transparent)] px-3 py-2 type-meta text-[var(--state-danger)]"
            >
              {state.error}
            </p>
          ) : null}

          {assistantService && state.connectionId ? (
            <div className={`flex flex-col gap-2.5${showGuestDivider ? " border-t border-[var(--border-1)] pt-3" : ""}`}>
              <h3 className="m-0 type-small-strong text-[var(--text-primary)]">
                {t("assistant.settings.channels.guestPermissions")}
              </h3>
              <GuestConversationSettings
                service={assistantService}
                connectionId={state.connectionId}
                allowGuests
                variant="section"
              />
            </div>
          ) : null}

          <div className="divide-y divide-[var(--border-1)] border-y border-[var(--border-1)]">
            {authorization ? (
              <details className="group">
                <summary
                  className="flex cursor-pointer list-none items-center justify-between gap-2 py-2.5 type-small-strong text-[var(--text-primary)] select-none [&::-webkit-details-marker]:hidden"
                  onClick={(event) => playUiSound("tick", { event })}
                >
                  <span>{t("assistant.channels.feishuResources.appPermissionsSummary")}</span>
                  <ChevronDownIcon
                    aria-hidden
                    size={14}
                    className="shrink-0 text-[var(--text-tertiary)] transition-transform duration-150 group-open:rotate-180"
                  />
                </summary>
                <div className="flex flex-col gap-2.5 pb-3">
                  <p className="m-0 type-meta leading-relaxed text-[var(--text-secondary)]">
                    {t("assistant.channels.feishuResources.appPermissionsIntro")}
                  </p>
                  <div className="max-h-44 overflow-y-auto overscroll-contain font-mono type-meta leading-relaxed text-[var(--text-secondary)] break-all">
                    <p className="m-0 mb-1 font-sans type-meta font-medium text-[var(--text-primary)]">
                      {t("assistant.channels.feishuResources.userScopesHeading")}
                    </p>
                    <ul className="m-0 mb-2 list-none space-y-0.5 p-0">
                      {authorization.scopes
                        .filter((scope) => scope !== "offline_access")
                        .map((scope) => (
                          <li key={scope}>{scope}</li>
                        ))}
                    </ul>
                    {authorization.tenantScopes.length > 0 ? (
                      <>
                        <p className="m-0 mb-1 font-sans type-meta font-medium text-[var(--text-primary)]">
                          {t("assistant.channels.feishuResources.botScopesHeading")}
                        </p>
                        <ul className="m-0 list-none space-y-0.5 p-0">
                          {authorization.tenantScopes.map((scope) => (
                            <li key={scope}>{scope}</li>
                          ))}
                        </ul>
                      </>
                    ) : null}
                  </div>
                  {!showMissingScopes && appPermissionsAction ? (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {appPermissionsAction}
                    </div>
                  ) : null}
                </div>
              </details>
            ) : null}

            <details className="group">
              <summary
                className="flex cursor-pointer list-none items-center justify-between gap-2 py-2.5 type-small-strong text-[var(--text-primary)] select-none [&::-webkit-details-marker]:hidden"
                onClick={(event) => playUiSound("tick", { event })}
              >
                <span>{t("assistant.channels.feishuResources.additionalAuthSummary")}</span>
                <ChevronDownIcon
                  aria-hidden
                  size={14}
                  className="shrink-0 text-[var(--text-tertiary)] transition-transform duration-150 group-open:rotate-180"
                />
              </summary>
              <form
                className="flex flex-col gap-2.5 pb-3"
                onKeyDown={preventImeSubmit}
                onSubmit={(event) => {
                  event.preventDefault();
                  void service.extend();
                }}
              >
                <label className="grid gap-1.5 type-meta text-[var(--text-secondary)]">
                  <span>{t("assistant.channels.feishuResources.additionalScopesLabel")}</span>
                  <Input
                    value={state.additionalScopesText}
                    placeholder={t(
                      "assistant.channels.feishuResources.additionalScopesPlaceholder",
                      { brand: brandName },
                    )}
                    onChange={(event) => service.changeAdditionalScopes(event.target.value)}
                  />
                </label>
                <div>
                  <Button
                    type="submit"
                    variant="outline"
                    size="sm"
                    disabled={state.busy}
                  >
                    {t("assistant.channels.feishuResources.requestAdditionalScopes")}
                  </Button>
                </div>
              </form>
            </details>
          </div>
        </div>

        <DialogFooter className="shrink-0">
          {!isConnected ? (
            <Button variant="ghost" onClick={() => service.close()}>
              {t("assistant.channels.feishuResources.later")}
            </Button>
          ) : null}
          {!state.busy && !authorization ? (
            <Button onClick={() => service.retry()}>
              <RefreshIcon aria-hidden size={14} />
              {t("assistant.channels.feishuResources.recheck")}
            </Button>
          ) : null}
          {!state.busy && authorization && flowPending ? (
            <Button variant="outline" onClick={() => service.retry()}>
              <RefreshIcon aria-hidden size={14} />
              {t("assistant.channels.feishuResources.recheck")}
            </Button>
          ) : null}
          {!state.busy &&
          authorization &&
          !flowPending &&
          !showMissingScopes &&
          authorization.status === "connected" ? (
            <Button variant="ghost" onClick={() => service.reauthorize()}>
              {t("assistant.channels.feishuResources.reauthorize")}
            </Button>
          ) : null}
          {!state.busy &&
          authorization &&
          !flowPending &&
          authorization.status === "expired" ? (
            <Button onClick={() => service.reauthorize()}>
              {t("assistant.channels.feishuResources.reauthorize")}
            </Button>
          ) : null}
          {!state.busy &&
          authorization &&
          !flowPending &&
          authorization.status === "unauthorized" ? (
            <Button onClick={() => service.authorize()}>
              {t("assistant.channels.feishuResources.authorize")}
            </Button>
          ) : null}
          {isConnected ? (
            <Button variant={flowPending ? "ghost" : "default"} onClick={() => service.close()}>
              {t("assistant.channels.feishuResources.done")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
