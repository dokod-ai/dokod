import { useEffect } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { useDokodI18n } from "../../../i18n";
import { ISettingsGitHubCallback } from "../contract";
import { AuthCallbackCard } from "../../../shared/AuthCallbackCard";

export function GitHubCallbackPage() {
  const { t } = useDokodI18n();
  const service = useService(ISettingsGitHubCallback);
  const { status, message, returnTarget } = useSnapshot(service.store);

  useEffect(() => {
    service.start();
  }, [service]);

  const title =
    status === "ok"
      ? t("settings.github.callback.titleConnected")
      : status === "error"
        ? t("settings.github.callback.titleFailed")
        : status === "info"
          ? t("settings.github.callback.titleInfo")
          : t("settings.github.callback.titleRunning");

  return (
    <AuthCallbackCard
      eyebrow={t("settings.github.callback.eyebrow")}
      title={title}
      status={status}
      track={
        status === "info"
          ? undefined
          : {
              leftLabel: t("settings.github.title"),
              rightLabel: t("settings.github.callback.rightLabel"),
              state: status === "running" ? "testing" : status,
              badge:
                status === "ok"
                  ? t("settings.github.callback.badgeOk")
                  : status === "error"
                    ? t("settings.github.callback.badgeError")
                    : t("settings.github.callback.badgeRunning"),
            }
      }
      message={message}
      allowClose={status === "ok"}
      returnTarget={returnTarget}
    />
  );
}
