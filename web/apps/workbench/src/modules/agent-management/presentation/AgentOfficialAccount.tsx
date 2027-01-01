import "./agentModelSources.css";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { Input } from "@dokod/ui-system/components/input";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  OpenLinkLinedIcon,
  ShieldLinedIcon,
  SignOutIcon,
  UserLinedIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { preventImeSubmit } from "@dokod/ui-system/utils";
import {
  ModelSourceMeta,
  modelSourceActionClassName,
} from "../../../shared/chat/ModelSource";
import type { AgentAccountService, AgentLogin } from "../contract";
import { agentBusyView } from "../domain/agentChange";
import { officialLoginCommand } from "./officialLoginCommand";
import { AgentBusyPrompt } from "./AgentBusyPrompt";
import { AgentUsageLimits } from "./AgentUsageLimits";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { SurfaceErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import {
  isSafeAuthHttpUrl,
  startOfficialLoginWithAutoOpen,
} from "../../../shared/openAuthUrl";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { t as translate, useDokodI18n } from "../../../i18n";

const loginTerminal = preloadableLazy(() =>
  import("./AgentLoginTerminal").then((module) => ({
    default: module.AgentLoginTerminal,
  })),
);
export function preloadAgentLoginTerminal(): void {
  void loginTerminal.preload().catch(() => undefined);
}
const finishedLabelKeys = {
  cancelled: "computers.management.officialAccount.finishedCancelled",
  expired: "computers.management.officialAccount.finishedExpired",
  failed: "computers.management.officialAccount.finishedFailed",
} as const;
const finishedFailureCodeKeys: Record<string, string> = {
  authorization_denied: "computers.management.officialAccount.finishedFailedDenied",
  authorization_failed: "computers.management.officialAccount.finishedFailedAuthorization",
  process_exited: "computers.management.officialAccount.finishedFailedProcessExited",
  unsupported_account: "computers.management.officialAccount.finishedFailedUnsupportedAccount",
  verification_failed: "computers.management.officialAccount.finishedFailedVerification",
};
export function finishedLoginLabelKey(login: AgentLogin): string {
  if (login.state === "failed" && login.errorCode) {
    const specific = finishedFailureCodeKeys[login.errorCode];
    if (specific) return specific;
  }
  return finishedLabelKeys[login.state as keyof typeof finishedLabelKeys];
}
function methodLabel(id: string): string {
  if (id === "internal") return translate("computers.management.officialAccount.methodInternal");
  if (id === "external") return translate("computers.management.officialAccount.methodExternal");
  return id;
}

/** Capitalizes lowercase plan slugs such as "pro" or "plus" while preserving explicit casing. */
export function formatPlanBadge(plan: string): string {
  const trimmed = plan.trim();
  if (!trimmed) return "";
  if (trimmed === trimmed.toLowerCase()) {
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }
  return trimmed;
}

/** Accepts either a bare authorization code or a full OAuth callback URL carrying `?code=`. */
function extractSubmittedCode(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const param = parsed.searchParams.get("code")?.trim();
      if (param) return param;
    } catch {
      // Fall back to the raw value when it is not a valid URL.
    }
  }
  return trimmed;
}

/** Official account facts, usage limits, and active sign-in flow in a standalone primary card. */
export function AgentOfficialAccount({
  service,
  agentKey,
  label,
  online,
  glyph,
  offlineLoginRequestToken,
  onOfflineLoginHandled,
  usageLimitsResetKey,
  onSignedIn,
  layout = "card",
  active = true,
}: {
  service: AgentAccountService;
  agentKey: string;
  label: string;
  online: boolean;
  glyph?: ReactNode;
  offlineLoginRequestToken?: number;
  onOfflineLoginHandled?: (token: number) => void;
  usageLimitsResetKey?: string | number;
  onSignedIn?: () => void;
  layout?: "card" | "panel";
  /** Whether the enclosing tab panel is currently visible (used to dismiss popovers without unmounting). */
  active?: boolean;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store);
  const firstLoginButtonRef = useRef<HTMLButtonElement>(null);
  const [confirmation, setConfirmation] = useState<{ kind: "logout" } | null>(
    null,
  );
  const pending = state.login?.state === "pending";
  const signedIn = state.status === "signed_in";
  const busy = !!state.busy;
  const [justSignedIn, setJustSignedIn] = useState(false);
  const [loginRequestActive, setLoginRequestActive] = useState(false);
  const loginRequestSeqRef = useRef(0);
  const wasPendingRef = useRef(pending);
  const onSignedInRef = useRef(onSignedIn);
  onSignedInRef.current = onSignedIn;
  const handledOfflineLoginRef = useRef<{
    service: AgentAccountService;
    token: number;
  } | null>(null);
  const onOfflineLoginHandledRef = useRef(onOfflineLoginHandled);
  onOfflineLoginHandledRef.current = onOfflineLoginHandled;

  useEffect(() => {
    setConfirmation(null);
    loginRequestSeqRef.current += 1;
    setLoginRequestActive(false);
    wasPendingRef.current = service.store.login?.state === "pending";
  }, [service]);

  const startUserLogin = (methodId: string) => {
    preloadAgentLoginTerminal();
    const seq = ++loginRequestSeqRef.current;
    setLoginRequestActive(true);
    void startOfficialLoginWithAutoOpen(service, { mode: "method", methodId })
      .catch(() => undefined)
      .finally(() => {
        if (loginRequestSeqRef.current === seq) {
          setLoginRequestActive(false);
        }
      });
  };

  useEffect(() => {
    if (!active && confirmation !== null) {
      setConfirmation(null);
    }
  }, [active, confirmation]);

  useEffect(() => {
    if (
      !active ||
      !offlineLoginRequestToken ||
      (handledOfflineLoginRef.current?.service === service &&
        handledOfflineLoginRef.current.token === offlineLoginRequestToken)
    ) {
      return;
    }
    handledOfflineLoginRef.current = { service, token: offlineLoginRequestToken };
    onOfflineLoginHandledRef.current?.(offlineLoginRequestToken);
    if (pending || signedIn || busy || state.unsupported) return;
    if (state.loginMethods.length === 1) {
      startUserLogin(state.loginMethods[0].id);
    } else if (state.loginMethods.length > 1) {
      firstLoginButtonRef.current?.scrollIntoView({ block: "nearest" });
      firstLoginButtonRef.current?.focus();
    }
  }, [
    active,
    service,
    offlineLoginRequestToken,
    online,
    pending,
    signedIn,
    busy,
    state.unsupported,
    state.loginMethods,
  ]);
  useEffect(() => {
    if (wasPendingRef.current && !pending && signedIn) {
      setJustSignedIn(true);
      onSignedInRef.current?.();
      const timer = setTimeout(() => setJustSignedIn(false), 2400);
      wasPendingRef.current = pending;
      return () => clearTimeout(timer);
    }
    wasPendingRef.current = pending;
    return undefined;
  }, [pending, signedIn]);
  useEffect(() => {
    if (state.busy === "login" || pending) {
      preloadAgentLoginTerminal();
    }
  }, [pending, state.busy]);
  const confirmationAction = t("computers.management.officialAccount.actionLogout");
  const accountName = signedIn ? state.accountLabel.trim() : "";
  const formattedPlan = signedIn ? formatPlanBadge(state.plan) : "";
  const status =
    state.busy === "login"
      ? t("computers.management.officialAccount.statusStartingLogin")
      : state.busy === "logout"
        ? t("computers.management.officialAccount.statusLoggingOut")
        : pending
          ? t("computers.management.officialAccount.statusSigningIn")
          : state.unsupported
            ? t("computers.management.officialAccount.statusUnsupported")
            : state.status === "signed_out"
              ? t("computers.management.officialAccount.statusSignedOut")
              : t("computers.management.officialAccount.statusUnknown");
  const isInProgress =
    state.busy === "login" || state.busy === "logout" || pending;

  const action =
    state.busy === "login" ? (
      <Button
        variant="ghost"
        size="xs"
        className="shrink-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
        disabled={Boolean(state.cancelPendingStart)}
        onClick={() => void service.cancelLogin()}
      >
        {state.cancelPendingStart
          ? t("computers.management.officialAccount.cancellingLogin")
          : t("computers.management.officialAccount.cancelLogin")}
      </Button>
    ) : isInProgress ? undefined : signedIn ? (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={busy || !!confirmation}
          className={
            justSignedIn
              ? "dokod-pop-check dokod-official-account-trigger"
              : "dokod-official-account-trigger"
          }
          aria-label={t("computers.management.officialAccount.manageAccountAria", { label })}
        >
          <CheckIcon aria-hidden size={14} className="dokod-official-account-trigger__check" />
          <span>{t("computers.management.officialAccount.signedInBadge")}</span>
          <ChevronDownIcon aria-hidden size={14} className="dokod-official-account-trigger__chevron" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[148px]">
        <DropdownMenuItem
          variant="destructive"
          disabled={busy || !!confirmation}
          onSelect={() => setConfirmation({ kind: "logout" })}
        >
          <SignOutIcon aria-hidden size={14} />
          <span>{t("common.actions.signOut")}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : state.loginMethods.length > 0 ? (
    state.loginMethods.map((method, index) => (
      <Button
        key={method.id}
        ref={index === 0 ? firstLoginButtonRef : undefined}
        variant="outline"
        size="xs"
        className={modelSourceActionClassName}
        disabled={busy || !!confirmation}
        aria-label={
          state.loginMethods.length > 1
            ? t("computers.management.officialAccount.signInMethodAria", {
                label,
                method: methodLabel(method.id),
              })
            : t("computers.management.officialAccount.signInAria", { label })
        }
        onPointerEnter={preloadAgentLoginTerminal}
        onFocus={preloadAgentLoginTerminal}
        onClick={() => {
          startUserLogin(method.id);
        }}
      >
        <span>
          {state.loginMethods.length > 1
            ? t("computers.management.officialAccount.signInWithMethod", {
                method: methodLabel(method.id),
              })
            : t("common.actions.signIn")}
        </span>
        <ArrowUpRightIcon aria-hidden size={13} />
      </Button>
    ))
  ) : undefined;

  const titleBadgeNode = isInProgress ? (
    <span role="status" className="dokod-source-status" data-tone="brand">
      <StatusDot tone="blue" size="xs" pulse />
      <span>{status}</span>
    </span>
  ) : signedIn ? (
    <span className="dokod-source-role-tag dokod-source-role-tag--brand">
      {t("computers.management.officialAccount.roleTag")}
    </span>
  ) : (
    <span role="status" className="dokod-source-status" data-tone="muted">
      {status}
    </span>
  );

  const primaryDesc = signedIn ? (
    accountName || formattedPlan ? (
      <span className="dokod-official-identity">
        {accountName ? <span className="dokod-official-email">{accountName}</span> : null}
        {formattedPlan ? <span className="dokod-source-role-tag">{formattedPlan}</span> : null}
      </span>
    ) : null
  ) : !state.unsupported ? (
    <span>{t("computers.management.officialAccount.signedOutHint")}</span>
  ) : null;

  const offlineNote =
    !online && !isInProgress && state.status === "unknown"
      ? t("computers.management.officialAccount.offlineUnknown")
      : "";

  const descriptionNode =
    primaryDesc || offlineNote ? (
      <div className="flex flex-col gap-0.5">
        {primaryDesc}
        {offlineNote ? (
          <span className="text-[11px] leading-4 text-[var(--text-tertiary)] opacity-85">
            {offlineNote}
          </span>
        ) : null}
      </div>
    ) : null;

  const showUsageWell = signedIn && !isInProgress;
  const showLoginPanel = pending && Boolean(state.login);
  // Only the directory's account shows a successful sign-in.
  const showFinishedStatus = Boolean(
    state.login &&
      state.login.state !== "pending" &&
      state.login.state !== "succeeded" &&
      state.login.state !== "cancelled" &&
      !signedIn,
  );
  const hasFeedback = Boolean(
    state.agentBusy ||
      state.mutationError ||
      state.error ||
      showLoginPanel ||
      showFinishedStatus ||
      state.unsupported,
  );
  const showCredentialSafetyNote = !signedIn && !state.unsupported;
  const hasBelowContent = showUsageWell || hasFeedback || showCredentialSafetyNote;

  const credentialSafetyNotice = showCredentialSafetyNote ? (
    <div
      data-testid="official-account-credential-note"
      className="dokod-official-credential-note"
    >
      <ShieldLinedIcon
        aria-hidden
        size={14}
        className="dokod-official-credential-note__icon"
      />
      <p className="dokod-official-credential-note__body">
        {t("computers.management.officialAccount.credentialSafetyNote")}
      </p>
    </div>
  ) : null;

  const feedbackContent = hasFeedback ? (
    <>
      {state.agentBusy ? (
        <AgentBusyPrompt
          view={agentBusyView(state.agentBusy)}
          disabled={busy}
          onLater={() => service.dismissAgentBusy()}
          onInterrupt={() => void service.interrupt()}
        />
      ) : null}
      {state.mutationError ? (
        <p
          role="alert"
          className={`m-0 type-meta ${
            state.mutationError.onTargetMac
              ? "text-[var(--text-secondary)]"
              : "text-[var(--status-danger-strong)]"
          }`}
        >
          {state.mutationError.message}
        </p>
      ) : null}
      {state.error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-1.5 type-meta text-[var(--text-secondary)]"
        >
          <WarningLinedIcon aria-hidden className="size-3.5" />
          <span>{state.error}</span>
          {pending ? (
            <Button
              variant="ghost"
              size="xs"
              disabled={busy || state.refreshing || !online}
              onClick={() => void service.refresh(false)}
            >
              {t("common.actions.retry")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {showLoginPanel && state.login ? (
        <AgentAccountLogin
          key={state.login.id}
          agentKey={agentKey}
          service={service}
          login={state.login}
          online={online}
          suppressOffline={loginRequestActive || state.busy === "login"}
        />
      ) : showFinishedStatus && state.login ? (
        <p role="status" className="m-0 type-meta text-[var(--text-secondary)]">
          {t(finishedLoginLabelKey(state.login))}
        </p>
      ) : null}
      {state.unsupported ? (
        <ModelSourceMeta>
          {t("computers.management.officialAccount.unsupportedMeta")}
        </ModelSourceMeta>
      ) : null}
    </>
  ) : null;

  const logoutDialog = (
    <ConfirmationDialog
      layer="nested"
      open={confirmation?.kind === "logout"}
      onOpenChange={(open) => !open && setConfirmation(null)}
      tone="destructive"
      title={
        !online
          ? t("computers.management.officialAccount.confirmWakeTitle", {
              action: confirmationAction,
              label,
            })
          : t("computers.management.officialAccount.confirmOnlineTitle", {
              action: confirmationAction,
              label,
            })
      }
      description={
        !online
          ? t("computers.management.officialAccount.confirmWakeLogoutDesc")
          : t("computers.management.officialAccount.confirmOnlineLogoutDesc")
      }
      confirmLabel={
        !online
          ? t("computers.management.officialAccount.confirmWakeButton", {
              action: confirmationAction,
            })
          : confirmationAction
      }
      cancelLabel={t("common.actions.cancel")}
      confirmDisabled={busy || pending}
      onConfirm={() => {
        setConfirmation(null);
        void service.logout();
      }}
    />
  );

  if (layout === "panel") {
    const panelLoginButtons =
      !isInProgress && !signedIn && state.loginMethods.length > 0 ? (
        <span className="inline-flex flex-wrap items-center gap-2">
          {state.loginMethods.map((method, index) => (
            <Button
              key={method.id}
              ref={index === 0 ? firstLoginButtonRef : undefined}
              variant={index === 0 ? "default" : "outline"}
              size="sm"
              disabled={busy || !!confirmation}
              aria-label={
                state.loginMethods.length > 1
                  ? t("computers.management.officialAccount.signInMethodAria", {
                      label,
                      method: methodLabel(method.id),
                    })
                  : t("computers.management.officialAccount.signInAria", { label })
              }
              onPointerEnter={preloadAgentLoginTerminal}
              onFocus={preloadAgentLoginTerminal}
              onClick={() => {
                startUserLogin(method.id);
              }}
            >
              <span>
                {state.loginMethods.length > 1
                  ? t("computers.management.officialAccount.signInWithMethod", {
                      method: methodLabel(method.id),
                    })
                  : t("computers.management.officialAccount.signInPrimary")}
              </span>
              <ArrowUpRightIcon aria-hidden size={13} />
            </Button>
          ))}
        </span>
      ) : null;

    const panelPlanSummary = formattedPlan
      ? t("computers.management.officialAccount.planActive", { plan: formattedPlan })
      : accountName
        ? t("computers.management.officialAccount.signedInBadge")
        : "";

    return (
      <section
        className="dokod-official-panel"
        data-model-source-card="account"
        data-model-source-variant="official-account-panel"
        data-active={signedIn ? "true" : undefined}
        aria-label={t("computers.management.officialAccount.title")}
      >
        {credentialSafetyNotice}

        {isInProgress ? (
          !showLoginPanel ? (
            <div className="dokod-official-panel__progress-head">
              <span role="status" className="dokod-source-status" data-tone="brand">
                <StatusDot tone="blue" size="xs" pulse />
                <span>{status}</span>
              </span>
              {state.busy === "login" ? (
                <Button
                  variant="ghost"
                  size="xs"
                  className="shrink-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                  disabled={Boolean(state.cancelPendingStart)}
                  onClick={() => void service.cancelLogin()}
                >
                  {state.cancelPendingStart
                    ? t("computers.management.officialAccount.cancellingLogin")
                    : t("computers.management.officialAccount.cancelLogin")}
                </Button>
              ) : null}
            </div>
          ) : null
        ) : signedIn ? (
          <div className="dokod-official-panel__account">
            <div className="dokod-official-panel__identity">
              <span className="dokod-official-panel__email">
                {accountName || t("computers.management.officialAccount.signedInBadge")}
              </span>
              {panelPlanSummary ? (
                <span className="dokod-official-panel__plan">{panelPlanSummary}</span>
              ) : null}
              {offlineNote ? (
                <span className="dokod-official-panel__offline">{offlineNote}</span>
              ) : null}
            </div>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={busy || !!confirmation}
              aria-label={t("computers.management.officialAccount.signOutAria", { label })}
              className="shrink-0"
              onClick={() => setConfirmation({ kind: "logout" })}
            >
              {t("common.actions.signOut")}
            </Button>
          </div>
        ) : !state.unsupported ? (
          <div
            className="dokod-source-empty-box"
            data-multi-actions={state.loginMethods.length > 1 ? "true" : undefined}
          >
            <div className="dokod-source-empty-box__copy">
              {state.status !== "signed_out" ? (
                <p role="status" className="dokod-source-empty-box__title">
                  {status}
                </p>
              ) : null}
              <p className="dokod-source-empty-box__desc">
                {t("computers.management.officialAccount.signedOutDescription", { label })}
              </p>
              {offlineNote ? (
                <p className="dokod-official-panel__offline">{offlineNote}</p>
              ) : null}
            </div>
            {panelLoginButtons ? (
              <div className="dokod-source-empty-box__actions">{panelLoginButtons}</div>
            ) : null}
          </div>
        ) : null}

        {feedbackContent ? (
          <div className="dokod-official-panel__feedback">{feedbackContent}</div>
        ) : null}

        {showUsageWell ? (
          <AgentUsageLimits
            key={JSON.stringify([state.accountLabel, state.plan])}
            service={service}
            agentKey={agentKey}
            online={online}
            resetKey={usageLimitsResetKey}
            layout="flat"
          />
        ) : null}

        {logoutDialog}
      </section>
    );
  }

  return (
    <section
      className="dokod-official-card"
      data-model-source-card="account"
      data-model-source-variant="official-account"
      data-active={signedIn ? "true" : undefined}
      data-has-body={hasBelowContent ? "true" : undefined}
      aria-label={t("computers.management.officialAccount.title")}
    >
      <div className="dokod-official-card__main">
        <div className="dokod-source-row__leading">
          <span className="dokod-source-row__icon" data-kind="account" aria-hidden="true">
            {glyph ?? <UserLinedIcon aria-hidden size={18} />}
          </span>
          <div className="dokod-source-row__text">
            <div className="dokod-source-row__title-line">
              <strong className="dokod-source-row__title">
                {t("computers.management.officialAccount.title")}
              </strong>
              {titleBadgeNode}
            </div>
            {descriptionNode ? (
              <div className="dokod-source-row__desc">{descriptionNode}</div>
            ) : null}
          </div>
        </div>
        {action ? (
          <div className="dokod-source-row__actions">
            {signedIn ? (
              action
            ) : (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                {action}
              </span>
            )}
          </div>
        ) : null}
      </div>

      {feedbackContent || credentialSafetyNotice ? (
        <div className="dokod-official-card__feedback">
          {credentialSafetyNotice}
          {feedbackContent}
        </div>
      ) : null}

      {showUsageWell ? (
        <AgentUsageLimits
          key={JSON.stringify([state.accountLabel, state.plan])}
          service={service}
          agentKey={agentKey}
          online={online}
          resetKey={usageLimitsResetKey}
        />
      ) : null}

      {logoutDialog}
    </section>
  );
}

function AgentAccountLogin({
  agentKey,
  service,
  login,
  online,
  suppressOffline = false,
}: {
  agentKey: string;
  service: AgentAccountService;
  login: AgentLogin;
  online: boolean;
  suppressOffline?: boolean;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store);
  const [code, setCode] = useState("");
  const [copyFailed, setCopyFailed] = useState(false);
  const { copied, copy: copyWithFeedback } = useCopyFeedback({
    failedLabel: t("computers.management.officialAccount.copyFailed"),
  });
  const { copied: copiedUri, copy: copyUriWithFeedback } = useCopyFeedback({
    failedLabel: t("computers.management.officialAccount.copyFailed"),
  });
  const input = useRef<HTMLInputElement>(null);
  const needsCode = login.phase === "waiting_code";
  const reporting = login.phase === "reporting";
  const verifying = login.phase === "verifying" || reporting;
  // The sign-in program has exited once the sign-in succeeded.
  const terminal = login.methodKind === "terminal" && !reporting;
  useEffect(() => {
    if (needsCode) input.current?.focus();
    else setCode("");
  }, [needsCode]);
  const copyUserCode = (anchor?: HTMLElement | null) => {
    if (!login.userCode) return;
    void copyWithFeedback(login.userCode, { anchor }).then((ok) => {
      setCopyFailed(!ok);
    });
  };
  const pendingLabel = verifying
    ? t("computers.management.officialAccount.pendingVerifying")
    : state.busy === "code"
      ? t("computers.management.officialAccount.pendingSubmittingCode")
      : t("computers.management.officialAccount.pendingBrowser");
  const copyLinkLabel = copiedUri
    ? t("common.actions.copied")
    : t("computers.management.officialAccount.copyAuthLink");
  return (
    <div
      aria-label={t("computers.management.officialAccount.loginPanelAria")}
      className="flex min-w-0 flex-col gap-2.5 rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-inset)] p-3"
    >
      {!online && !suppressOffline ? (
        <p role="status" className="m-0 type-meta text-[var(--text-tertiary)]">
          {t("computers.management.officialAccount.computerOffline")}
        </p>
      ) : null}
      {terminal ? (
        <SurfaceErrorBoundary>
          <Suspense
            fallback={
              <PanelLoadingSkeleton
                label={t("computers.management.officialAccount.preparingTerminal")}
                className="max-w-md"
                rows={2}
              />
            }
          >
            <loginTerminal.Component
              service={service.terminal}
              command={officialLoginCommand(agentKey, login)}
            />
          </Suspense>
        </SurfaceErrorBoundary>
      ) : null}
      {!verifying && isSafeAuthHttpUrl(login.verificationUri) ? (
        <div className="flex flex-wrap items-center justify-between gap-2 type-meta">
          <div className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 text-[var(--text-secondary)]">
              {t("computers.management.officialAccount.completeInBrowser")}
            </span>
            <QuickTooltip label={copyLinkLabel}>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={copyLinkLabel}
                className="shrink-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                onClick={(event) => {
                  void copyUriWithFeedback(login.verificationUri, {
                    anchor: event.currentTarget,
                  });
                }}
              >
                <CopyStateIcon
                  copied={copiedUri}
                  idleIcon={<CopyIcon aria-hidden className="size-3" />}
                  copiedIcon={<CheckIcon aria-hidden className="size-3" />}
                />
              </Button>
            </QuickTooltip>
          </div>
          <Button
            asChild
            variant={needsCode ? "outline" : "default"}
            size="xs"
            className="shrink-0"
          >
            <a
              href={login.verificationUri}
              target="_blank"
              rel="noopener noreferrer"
              data-open-external
              onClick={(event) => {
                if (login.userCode) copyUserCode(event.currentTarget);
              }}
            >
              <OpenLinkLinedIcon aria-hidden className="size-3" />
              <span>
                {login.userCode
                  ? t("computers.management.officialAccount.copyAndOpenAuthPage")
                  : t("computers.management.officialAccount.openAuthPage")}
              </span>
            </a>
          </Button>
        </div>
      ) : null}
      {!verifying && login.userCode ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="type-meta text-[var(--text-secondary)]">
              {t("computers.management.officialAccount.enterCodeHint")}
            </span>
            {copyFailed ? (
              <span role="alert" className="type-meta text-[var(--state-danger)]">
                {t("computers.management.officialAccount.copyFailed")}
              </span>
            ) : null}
          </div>
          <QuickTooltip label={t("computers.management.officialAccount.copyCodeTitle")}>
            <button
              type="button"
              onClick={(event) => copyUserCode(event.currentTarget)}
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-control)] border border-dashed border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-left transition-colors hover:border-[var(--border-focus)]"
            >
              <code className="select-all font-mono text-[13px] font-semibold tracking-[0.16em] text-[var(--text-primary)]">
                {login.userCode}
              </code>
              <span
                className={`inline-flex items-center gap-1 type-meta ${
                  copied
                    ? "font-medium text-[var(--state-success)]"
                    : "text-[var(--text-tertiary)]"
                }`}
              >
                <CopyStateIcon
                  copied={copied}
                  idleIcon={<CopyIcon aria-hidden size={13} />}
                  copiedIcon={<CheckIcon aria-hidden size={13} />}
                />
                {copied
                  ? t("common.actions.copied")
                  : t("computers.management.officialAccount.clickToCopy")}
              </span>
            </button>
          </QuickTooltip>
        </div>
      ) : null}
      {needsCode ? (
        <form
          className="flex min-w-0 items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const submitted = extractSubmittedCode(code);
            if (state.busy || !submitted) return;
            void service.submitCode(submitted).then((accepted) => {
              if (accepted) setCode("");
            });
          }}
        >
          <Input
            ref={input}
            aria-label={t("computers.management.officialAccount.codeInputAria")}
            autoComplete="off"
            spellCheck={false}
            maxLength={4096}
            placeholder={t("computers.management.officialAccount.codeInputPlaceholder")}
            className="min-w-0 flex-1 font-mono"
            size="sm"
            disabled={!!state.busy}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            onKeyDown={preventImeSubmit}
          />
          <Button
            variant={!state.busy && Boolean(extractSubmittedCode(code)) ? "default" : "outline"}
            size="sm"
            type="submit"
            disabled={!!state.busy || !extractSubmittedCode(code)}
          >
            {t("computers.management.officialAccount.submitCode")}
          </Button>
        </form>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-1)] pt-2.5 first:border-t-0 first:pt-0 sm:flex-nowrap">
        <div role="status" className="flex min-w-0 flex-1 items-center gap-1.5">
          <Spinner size={13} />
          <span className="min-w-0 type-meta text-[var(--text-secondary)]">
            {pendingLabel}
          </span>
        </div>
        {!reporting ? (
          <Button
            variant="ghost"
            size="xs"
            className="shrink-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
            disabled={!!state.busy}
            onClick={() => void service.cancelLogin()}
          >
            {state.busy === "cancel"
              ? t("computers.management.officialAccount.cancellingLogin")
              : t("computers.management.officialAccount.cancelLogin")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
