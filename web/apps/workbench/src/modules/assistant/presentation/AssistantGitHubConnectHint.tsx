import { toast } from "@dokod/ui-system/components/sonner";
import { playUiSound } from "@dokod/ui-system/sound";
import type { DokodTranslateFn } from "../../../i18n";
import type { ComputersService } from "../../computers/contract";

function notifyOnPageReturn(callback: () => void): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    callback();
    return;
  }
  const isPageActive =
    document.visibilityState === "visible" &&
    (typeof document.hasFocus !== "function" || document.hasFocus());
  if (isPageActive) {
    callback();
    return;
  }
  let fired = false;
  const cleanup = () => {
    document.removeEventListener("visibilitychange", onReturn);
    window.removeEventListener("focus", onReturn);
  };
  const onReturn = () => {
    if (fired || document.visibilityState !== "visible") return;
    fired = true;
    cleanup();
    callback();
  };
  document.addEventListener("visibilitychange", onReturn);
  window.addEventListener("focus", onReturn);
}

export interface AuthorizeGitHubFeedbackOptions {
  readonly nextStep?: {
    readonly description: string;
    readonly actionLabel: string;
    readonly onAction: () => void;
  };
  readonly onConnected?: (login: string) => void;
}

export async function authorizeGitHubWithFeedback(
  computers: ComputersService,
  t: DokodTranslateFn,
  options?: AuthorizeGitHubFeedbackOptions,
): Promise<boolean> {
  let connected = false;
  await computers.authorizeGitHubConnection({
    onConnected: () => {
      connected = true;
      const login = computers.store.githubConnection.connection?.login?.trim() ?? "";
      const message = login
        ? t("assistant.composer.githubHint.connectedToastWithLogin", { login })
        : t("assistant.composer.githubHint.connectedToast");
      const nextStep = options?.nextStep;
      notifyOnPageReturn(() => {
        playUiSound("tick");
        toast.success(
          message,
          nextStep
            ? {
                description: nextStep.description,
                duration: 8000,
                action: {
                  label: nextStep.actionLabel,
                  onClick: nextStep.onAction,
                },
              }
            : undefined,
        );
        options?.onConnected?.(login);
      });
    },
  });
  const error = computers.store.githubConnection.error;
  if (error) {
    toast.error(error);
  }
  return connected;
}
