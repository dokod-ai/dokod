import { useCallback, useEffect, useRef, useState } from "react";
import type { AuthorizationReturnTarget } from "@dokod/sdk";
import { useDokodI18n } from "../../../i18n";
import { AuthCallbackCard } from "../../../shared/AuthCallbackCard";
import { errorMessage } from "../../../shared/errors";
import type { MCPOAuthCallbackInput } from "../../../shared/mcpOAuthCallback";
import type { CompleteConnectorMCPAuthorization } from "../contract";
import { signalConnectorMCPReturn } from "../infrastructure/web/connectorMCPReturn";

interface CallbackOutcome {
  readonly ok: boolean;
  readonly message: string;
  readonly retryable: boolean;
  readonly returnTarget: AuthorizationReturnTarget;
}

export function ConnectorMCPCallbackPage({
  input,
  complete,
}: {
  input: MCPOAuthCallbackInput;
  complete: CompleteConnectorMCPAuthorization;
}) {
  const { t } = useDokodI18n();
  const [result, setResult] = useState<CallbackOutcome>();
  const [attempt, setAttempt] = useState(0);
  const inFlightRef = useRef<{
    attempt: number;
    promise: ReturnType<CompleteConnectorMCPAuthorization>;
  } | null>(null);
  const completedRef = useRef(false);
  const signaledReturnRef = useRef(false);
  const { code, state, error } = input;

  const notifyOpenerIfPending = useCallback(() => {
    if (!state || completedRef.current || signaledReturnRef.current) return;
    signaledReturnRef.current = true;
    signalConnectorMCPReturn(state);
  }, [state]);

  useEffect(() => {
    if (!state) return;
    const onPageHide = () => {
      notifyOpenerIfPending();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [notifyOpenerIfPending, state]);

  useEffect(() => {
    if (!state) return;
    let active = true;
    if (!inFlightRef.current || inFlightRef.current.attempt !== attempt) {
      inFlightRef.current = {
        attempt,
        promise: Promise.resolve().then(() => complete({ state, code, error })),
      };
    }
    const current = inFlightRef.current;
    void current.promise.then(
      (value) => {
        completedRef.current = true;
        if (active) {
          setResult({ ok: value.ok, message: value.message, retryable: false, returnTarget: value.returnTarget });
        }
      },
      (err: unknown) => {
        if (inFlightRef.current === current) {
          inFlightRef.current = null;
        }
        if (active) {
          setResult({
            ok: false,
            message: errorMessage(err),
            retryable: true,
            returnTarget: "",
          });
        }
      },
    );
    return () => {
      active = false;
    };
  }, [attempt, complete, state, code, error]);

  const handleRetry = useCallback(() => {
    inFlightRef.current = null;
    setResult(undefined);
    setAttempt((n) => n + 1);
  }, []);

  const status = !state ? "error" : !result ? "running" : result.ok ? "ok" : "error";
  const title = t(
    status === "ok"
      ? "computers.customMcp.callback.titleConnected"
      : status === "error"
        ? "computers.customMcp.callback.titleError"
        : "computers.customMcp.callback.titleRunning",
  );
  const message = !state
    ? t("computers.customMcp.callback.missingState")
    : status === "ok"
      ? t("computers.customMcp.callback.successDescription")
      : result?.message || t("computers.customMcp.callback.runningMessage");

  return (
    <AuthCallbackCard
      eyebrow={t("common.authCallback.connectorEyebrow")}
      title={title}
      status={status}
      track={{
        leftLabel: t("common.authCallback.connectorLeftLabel"),
        rightLabel: t("common.nav.workbenchLabel"),
        state: status === "running" ? "testing" : status,
        badge: t(
          status === "ok"
            ? "computers.customMcp.callback.badgeOk"
            : status === "error"
              ? "computers.customMcp.callback.badgeError"
              : "computers.customMcp.callback.badgeRunning",
        ),
      }}
      message={message}
      allowClose={status !== "running"}
      onRetry={result?.retryable ? handleRetry : undefined}
      onActionClick={notifyOpenerIfPending}
      onClose={notifyOpenerIfPending}
      returnTarget={result?.returnTarget}
    />
  );
}
