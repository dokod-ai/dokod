import { useCallback, useEffect, useState } from "react";
import type { AuthorizationReturnTarget, CustomMCPServer } from "@dokod/sdk";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../i18n";
import { ICustomMCP } from "../contract";
import { customMCPOAuthChannelName } from "../application/customMcpService";
import { AuthCallbackCard } from "../../../shared/AuthCallbackCard";
import { errorMessage } from "../../../shared/errors";
import type { MCPOAuthCallbackInput } from "../../../shared/mcpOAuthCallback";

export function CustomMCPCallbackPage({ input }: { input: MCPOAuthCallbackInput }) {
  const { t } = useDokodI18n();
  const service = useService(ICustomMCP);
  const [status, setStatus] = useState<"running" | "ok" | "error">("running");
  const [message, setMessage] = useState("");
  const [retryable, setRetryable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [server, setServer] = useState<CustomMCPServer | undefined>(undefined);
  const [returnTarget, setReturnTarget] = useState<AuthorizationReturnTarget>("");

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!input.state) {
        setStatus("error");
        setRetryable(false);
        setMessage(t("computers.customMcp.callback.missingState"));
        return;
      }
      setStatus("running");
      setMessage("");
      setRetryable(false);
      try {
        const res = await service.completeAuthorization(input.state, input.code, input.error);
        if (!active) return;
        setStatus(res.ok ? "ok" : "error");
        setServer(res.server);
        setReturnTarget(res.returnTarget);
        setMessage(res.message);
        setRetryable(false);
        if (res.ok && typeof BroadcastChannel !== "undefined") {
          const ch = new BroadcastChannel(customMCPOAuthChannelName(input.state));
          ch.onmessage = ({ data }) => {
            if (data === "received") {
              ch.close();
              window.close();
            }
          };
          ch.postMessage("completed");
          window.setTimeout(() => ch.close(), 5000);
        }
      } catch (err: unknown) {
        if (!active) return;
        setStatus("error");
        setMessage(errorMessage(err));
        setRetryable(true);
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [attempt, input.code, input.error, input.state, service, t]);

  const handleRetry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  const title =
    status === "ok"
      ? server?.displayName
        ? t("computers.customMcp.callback.titleConnectedWithName", { name: server.displayName })
        : t("computers.customMcp.callback.titleConnected")
      : status === "error"
        ? t("computers.customMcp.callback.titleError")
        : t("computers.customMcp.callback.titleRunning");

  const description =
    status === "ok" && server
      ? t("computers.customMcp.callback.successDescription")
      : message || t("computers.customMcp.callback.runningMessage");

  return (
    <AuthCallbackCard
      eyebrow={t("computers.customMcp.callback.eyebrow")}
      title={title}
      status={status}
      meta={
        status === "ok" && server
          ? t("computers.customMcp.callback.toolsFound", { count: server.toolCount })
          : undefined
      }
      track={{
        leftLabel: server?.displayName || t("computers.customMcp.callback.leftLabelFallback"),
        rightLabel: t("computers.customMcp.callback.rightLabel"),
        state: status === "running" ? "testing" : status,
        badge:
          status === "ok"
            ? t("computers.customMcp.callback.badgeOk")
            : status === "error"
              ? t("computers.customMcp.callback.badgeError")
              : t("computers.customMcp.callback.badgeRunning"),
      }}
      message={description}
      allowClose={status !== "running"}
      onRetry={retryable ? handleRetry : undefined}
      returnTarget={returnTarget}
    />
  );
}
