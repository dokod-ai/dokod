import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { useSnapshot } from "valtio";
import { Avatar } from "@dokod/ui-system/components/avatar";
import { Button } from "@dokod/ui-system/components/button";
import { CameraIcon } from "@dokod/ui-system/icons";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import type { AccountProfileService } from "../contract";
import { parseBareLoginProvider } from "../domain/accountIdentifier";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";

const BARE_PROVIDER_NAMES = {
  github: "GitHub",
  google: "Google",
  apple: "Apple",
} as const;

function formatAccountIdentifier(
  raw: string,
  t: ReturnType<typeof useDokodI18n>["t"],
): string {
  const bareProvider = parseBareLoginProvider(raw);
  if (!bareProvider) return raw;
  if (bareProvider === "wechat") return t("common.account.signedInWithWeChat");
  return t("common.account.signedInWithProvider", {
    provider: BARE_PROVIDER_NAMES[bareProvider],
  });
}

export function AccountProfileAvatar({ service, size = 28 }: { service: AccountProfileService; size?: 28 | 32 | 40 }) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store);
  const showSavingSpinner = useDelayedLoading(state.saving && Boolean(state.source), 150);
  return <span className="relative inline-flex shrink-0">
    <Avatar label={state.account.displayName || t("common.account.defaultName")} src={state.account.avatarUrl || undefined} size={size} />
    {showSavingSpinner ? <span role="status" aria-label={t("common.profile.savingAvatarAriaLabel")} className="absolute inset-0 flex items-center justify-center rounded-full bg-[var(--background-fronted)]/80"><Spinner size={14} /></span> : null}
  </span>;
}

/** The account's name over the email or provider it signs in with. */
function AccountIdentity({ service }: { service: AccountProfileService }) {
  const { t } = useDokodI18n();
  const { account, accountName } = useSnapshot(service.store);
  const identifier = accountName ? formatAccountIdentifier(accountName, t) : "";
  return <div className="min-w-0 flex-1">
    <p className="truncate type-body-strong">{account.displayName || t("common.account.defaultName")}</p>
    {identifier ? (
      <OverflowTooltip label={identifier}>
        <p className="truncate type-meta text-[var(--text-tertiary)]" data-testid="account-profile-identifier">
          {identifier}
        </p>
      </OverflowTooltip>
    ) : null}
  </div>;
}

export function AccountProfileHeader({ service, onChoose, onAvatarContextMenu, trailingAction }: {
  service: AccountProfileService;
  onChoose(): void;
  onAvatarContextMenu?(event: ReactMouseEvent<HTMLElement>): void;
  trailingAction?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store);
  const showReadingSkeleton = useDelayedLoading(state.reading, 120);
  return <>
    <div className="dokod-account-profile-row flex items-center gap-3 px-3 py-3">
      <QuickTooltip label={t("common.profile.changeAvatarAriaLabel")}>
        <Button variant="ghost" size="icon" aria-label={t("common.profile.changeAvatarAriaLabel")} aria-haspopup="dialog" disabled={state.saving || state.reading} onClick={onChoose} onContextMenu={onAvatarContextMenu} className="group/avatar relative size-10 shrink-0 overflow-hidden rounded-full p-0 hover:bg-transparent">
          <AccountProfileAvatar service={service} size={40} />
          <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity group-hover/avatar:opacity-100 group-focus-visible/avatar:opacity-100"><CameraIcon className="size-4" /></span>
        </Button>
      </QuickTooltip>
      <AccountIdentity service={service} />
      {trailingAction}
    </div>
    {showReadingSkeleton ? <div role="status" aria-label={t("common.profile.readingImageAriaLabel")} className="px-3 pb-2"><Skeleton className="h-3 w-24" /></div> : null}
    {state.error && !state.source ? <WorkbenchError layout="compact" className="px-3 pb-2" message={state.error} /> : null}
  </>;
}
