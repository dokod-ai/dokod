import { useEffect } from "react";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { Checkbox } from "@dokod/ui-system/components/checkbox";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { ArrowRightIcon, AskLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import type { IAssistantService } from "../contract";

const HINT_TOOLTIP_CLASS = "rounded-[var(--radius-card)] px-2.5 py-1.5 leading-relaxed";
const HINT_ICON_CLASS =
  "inline-flex shrink-0 cursor-help items-center text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-secondary)] focus-visible:text-[var(--text-primary)] focus-visible:outline-none";

export function GuestConversationSettings({
  service,
  connectionId,
  allowGuests = true,
  onUseOwnSlackApp,
  variant = "inline",
}: {
  service: IAssistantService;
  connectionId: string;
  allowGuests?: boolean;
  onUseOwnSlackApp?: () => void;
  /** "section" renders inside a channel management dialog without a top divider. */
  variant?: "inline" | "section";
}) {
  const { t } = useDokodI18n();
  const settings = useSnapshot(service.store).guestSettings[connectionId];
  const value = settings?.value;
  useEffect(() => { void service.loadGuestSettings(connectionId); }, [connectionId, service]);
  const fieldsetClass =
    variant === "section"
      ? "grid gap-2.5 border-0 p-0 m-0"
      : "mt-1 grid gap-2 border-t border-[var(--border-1)] pt-3";
  return <fieldset className={fieldsetClass}>
    <label className="flex items-center gap-2 type-small">
      <Checkbox aria-label={t("assistant.guest.requireGroupMention")} checked={value?.requireGroupMention ?? true} disabled={!value}
        onCheckedChange={required => { if (value) void service.saveGuestSettings(connectionId, { ...value, requireGroupMention: required === true }); }} />
      {t("assistant.guest.requireGroupMention")}
    </label>
    {allowGuests ? <>
      <div className="flex items-center gap-1.5">
        <label className="flex items-center gap-2 type-small">
          <Checkbox aria-label={t("assistant.guest.allowOthers")} checked={value?.enabled ?? false} disabled={!value}
            onCheckedChange={enabled => { if (value) void service.saveGuestSettings(connectionId, { ...value, enabled: enabled === true, permission: enabled === true ? value.permission : "none" }); }} />
          {t("assistant.guest.allowOthers")}
        </label>
        <QuickTooltip label={t("assistant.guest.allowOthersHint")} side="top" align="start" contentClassName={HINT_TOOLTIP_CLASS}>
          <span tabIndex={0} role="img" aria-label={t("assistant.guest.allowOthersHint")} className={HINT_ICON_CLASS}>
            <AskLinedIcon aria-hidden size={14} />
          </span>
        </QuickTooltip>
      </div>
      {value?.enabled ? <div className="grid gap-2 pl-5">
        <SegmentBar
          ariaLabel={t("assistant.guest.permissionsAria")}
          size="compact"
          tooltipSide="bottom"
          value={value.permission}
          onValueChange={permission => void service.saveGuestSettings(connectionId, { ...value, permission })}
          segments={[
            { value: "none", label: t("assistant.guest.permissionChatOnly"), ariaLabel: t("assistant.guest.permissionChatOnly"), tooltip: t("assistant.guest.permissionChatOnlyTooltip") },
            { value: "router", label: t("assistant.guest.permissionFullAccess"), ariaLabel: t("assistant.guest.permissionFullAccess"), tooltip: t("assistant.guest.fullAccessWarning") },
          ]}
        />
        <p className="m-0 type-meta leading-relaxed text-[var(--text-secondary)]">
          {t("assistant.guest.fullAccessSummary")}
        </p>
      </div> : null}
    </> : (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <QuickTooltip label={t("assistant.guest.customSlackAppOnlyTooltip")} align="start">
          <span
            tabIndex={0}
            className="inline-flex cursor-not-allowed items-center gap-2 type-small text-[var(--text-tertiary)]"
          >
            <Checkbox
              aria-label={t("assistant.guest.allowOthers")}
              checked={false}
              disabled
              className="pointer-events-none"
            />
            <span>{t("assistant.guest.allowOthers")}</span>
          </span>
        </QuickTooltip>
        {onUseOwnSlackApp ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="shrink-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
            onClick={onUseOwnSlackApp}
          >
            {t("assistant.guest.useOwnSlackApp")}
            <ArrowRightIcon aria-hidden size={13} />
          </Button>
        ) : null}
      </div>
    )}
    {settings?.error ? <div className="flex items-center gap-2">
      <span className="dokod-alert" role="alert">{settings.error}</span>
      <Button variant="ghost" size="sm" onClick={() => void service.loadGuestSettings(connectionId)}>{t("assistant.guest.reloadSettings")}</Button>
    </div> : null}
  </fieldset>;
}
