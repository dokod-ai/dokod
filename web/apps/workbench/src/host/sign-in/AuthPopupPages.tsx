import { useEffect, useState } from "react";
import { useLocation, useParams } from "react-router";
import {
  AccountAuthError,
  canUseSameOriginOAuth,
  createAccountAuthClient,
  prepareOAuthAuthorization,
  type OAuthProvider,
} from "@dokod/sdk/account-login";
import { AuthCallbackCard } from "../../shared/AuthCallbackCard";
import { loadWebConfig, webAccountAppId } from "../../shared/webConfig";
import { getWorkbenchFallbackTitle, useDokodI18n } from "../../i18n";
import { finishBootLoader } from "../bootLoader";
import { formatDocumentTitle, useRouteDocumentTitle } from "../documentTitle";
import {
  AUTH_POPUP_COMPLETE_PATH,
  buildAuthPopupCompleteUrl,
  parseAuthPopupCompleteParams,
  isAppleSignInUnavailable,
  parseAuthPopupStartParams,
  publishAuthPopupEvent,
} from "./oauthPopupBridge";

function providerLabel(provider: OAuthProvider): string {
  switch (provider) {
    case "google":
      return "Google";
    case "github":
      return "GitHub";
    case "apple":
      return "Apple";
  }
}

export function AuthPopupStartPage() {
  const { locale, t } = useDokodI18n();
  const location = useLocation();
  const [errorText, setErrorText] = useState("");
  const parsed = parseAuthPopupStartParams(location.search);
  const provider = parsed?.provider ?? null;
  const sessionId = parsed?.sessionId ?? null;

  useRouteDocumentTitle(
    formatDocumentTitle([t("common.signInModal.signingIn")], {
      fallback: getWorkbenchFallbackTitle(locale),
    }),
  );

  useEffect(() => {
    finishBootLoader({ immediate: true });
  }, []);

  useEffect(() => {
    if (!provider || !sessionId) {
      setErrorText(t("common.signInModal.errorOAuthFailed"));
      return;
    }

    publishAuthPopupEvent({
      type: "opened",
      sessionId,
      at: Date.now(),
    });

    const controller = new AbortController();
    let active = true;

    void (async () => {
      try {
        const config = await loadWebConfig(controller.signal);
        if (!active || controller.signal.aborted) return;
        const loginUrl = typeof config.accountLoginUrl === "string" ? config.accountLoginUrl : "";
        if (!canUseSameOriginOAuth(loginUrl, window.location.origin)) {
          throw new AccountAuthError("Cross-origin OAuth popup not supported", 400, "OAUTH_UNAVAILABLE");
        }
        const authClient = createAccountAuthClient(webAccountAppId());
        const providerConfig = await authClient.fetchOAuthProviderConfig(
          provider,
          controller.signal,
        );
        if (!active || controller.signal.aborted) return;
        const prepared = await prepareOAuthAuthorization(
          providerConfig,
          buildAuthPopupCompleteUrl(window.location.origin, sessionId),
          window.location.origin,
        );
        if (!active || controller.signal.aborted) return;
        window.sessionStorage.setItem(prepared.storageKey, JSON.stringify(prepared.record));
        window.location.replace(prepared.authorizeUrl);
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        const reason = error instanceof AccountAuthError ? error.reason : "";
        publishAuthPopupEvent({
          type: "failed",
          sessionId,
          reason,
          provider,
          at: Date.now(),
        });
        setErrorText(
          isAppleSignInUnavailable(provider, reason)
            ? t("common.signInModal.errorAppleUnavailable")
            : t("common.signInModal.errorOAuthFailed"),
        );
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [provider, sessionId, t]);

  const leftLabel = provider ? providerLabel(provider) : "dokod";

  if (errorText) {
    return (
      <AuthCallbackCard
        eyebrow={t("common.signInModal.popupEyebrow")}
        title={t("common.signInModal.popupFailedTitle")}
        status="error"
        track={{
          leftLabel,
          rightLabel: t("common.nav.workbenchLabel"),
          state: "error",
          badge: t("common.signInModal.popupFailedBadge"),
        }}
        message={errorText}
        allowClose
      />
    );
  }

  return (
    <AuthCallbackCard
      eyebrow={t("common.signInModal.popupEyebrow")}
      title={t("common.signInModal.signingIn")}
      status="running"
      track={{
        leftLabel,
        rightLabel: t("common.nav.workbenchLabel"),
        state: "testing",
        badge: t("common.authCallback.verifyingBadge"),
      }}
      message={t("common.signInModal.popupRedirectingMessage")}
    />
  );
}

export function AuthPopupCompletePage() {
  const { locale, t } = useDokodI18n();
  const location = useLocation();

  useRouteDocumentTitle(
    formatDocumentTitle([t("common.signInModal.popupCompletedTitle")], {
      fallback: getWorkbenchFallbackTitle(locale),
    }),
  );

  useEffect(() => {
    finishBootLoader({ immediate: true });
    const parsed = parseAuthPopupCompleteParams(location.search);
    if (parsed) {
      publishAuthPopupEvent({
        type: "completed",
        sessionId: parsed.sessionId,
        at: Date.now(),
      });
    }
    try {
      window.history.replaceState(window.history.state, "", AUTH_POPUP_COMPLETE_PATH);
    } catch {
      // Ignore history restrictions.
    }
    window.close();
    const retryClose = window.setTimeout(() => {
      window.close();
    }, 120);
    return () => window.clearTimeout(retryClose);
  }, [location.search]);

  return (
    <AuthCallbackCard
      eyebrow={t("common.signInModal.popupEyebrow")}
      title={t("common.signInModal.popupCompletedTitle")}
      status="ok"
      track={{
        leftLabel: t("common.account.signedOut"),
        rightLabel: t("common.nav.workbenchLabel"),
        state: "ok",
        badge: t("common.signInModal.popupCompletedBadge"),
      }}
      message={t("common.signInModal.popupCompletedMessage")}
      allowClose
    />
  );
}

export function AuthPopupPage() {
  const { step } = useParams<{ step?: string }>();
  if (step === "complete") {
    return <AuthPopupCompletePage />;
  }
  return <AuthPopupStartPage />;
}
