import { useLayoutEffect, useRef } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { DownloadIcon, LoadingIcon, RestartLinedIcon, RetryLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { IDesktopUpdate } from "./contract";

export function DesktopUpdateButton({ collapsed }: { collapsed: boolean }) {
  const service = useService(IDesktopUpdate);
  const { state, pending } = useSnapshot(service.store);
  const { t } = useDokodI18n();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const action =
    pending ? null
    : state.status === "available" ? t("common.desktopUpdate.availableAction")
    : state.status === "ready" ? t("common.desktopUpdate.readyAction")
    : null;

  // The pill shows its text only where the account row has room for it. A pill that makes the
  // row wrap falls back to the icon, whatever the rail width and language.
  useLayoutEffect(() => {
    const button = buttonRef.current;
    const row = button?.closest<HTMLElement>(".dokod-navigation-account");
    if (!action || !button || !row) return;
    const fit = () => {
      button.dataset.update = "icon";
      if (collapsed) return;
      const height = row.offsetHeight;
      button.dataset.update = "pill";
      if (row.offsetHeight > height) button.dataset.update = "icon";
    };
    fit();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    return () => observer.disconnect();
  }, [action, collapsed]);

  if (state.status === "idle") return null;

  const downloading = state.status === "downloading";
  const percent = downloading ? state.percent : 0;
  const label = t(`common.desktopUpdate.${state.status}`, {
    version: state.version,
    percent: Math.floor(percent),
  });
  const busy = pending || downloading || state.status === "preparing" || state.status === "installing";
  const Icon = state.status === "ready" ? RestartLinedIcon : state.status === "error" ? RetryLinedIcon : DownloadIcon;

  return (
    <QuickTooltip label={label} onceKey={false} side={collapsed ? "right" : "top"} sideOffset={collapsed ? 10 : 8}>
      {busy ? (
        <span
          className="dokod-navigation-tool-progress"
          role="progressbar"
          aria-label={label}
          aria-valuenow={downloading ? percent : undefined}
          tabIndex={0}
        >
          {downloading ? (
            <LoadingIcon
              size={30}
              strokeWidth={1.6}
              progress={percent / 100}
              className="col-start-1 row-start-1 text-[var(--status-running)] [&_circle]:transition-[stroke-dasharray] [&_circle]:duration-200"
            />
          ) : (
            <Spinner size={30} strokeWidth={1.6} className="col-start-1 row-start-1" />
          )}
          <DownloadIcon aria-hidden="true" size={14} className="col-start-1 row-start-1" />
        </span>
      ) : (
        <Button
          ref={buttonRef}
          type="button"
          variant="ghost"
          size="icon"
          aria-label={label}
          className="dokod-navigation-tool-btn"
          data-update={action ? "icon" : undefined}
          onClick={() => void service.activate()}
        >
          <Icon aria-hidden="true" size={18} />
          {action && <span>{action}</span>}
        </Button>
      )}
    </QuickTooltip>
  );
}
