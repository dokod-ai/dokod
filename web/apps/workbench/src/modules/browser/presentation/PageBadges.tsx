import { Badge } from "@dokod/ui-system/components/badge";
import { IncognitoLinedIcon } from "@dokod/ui-system/icons/system-icons";

import { useDokodI18n } from "../../../i18n";
import { isMacPlatform } from "../../../shared/platformShortcut";
import { QuickTooltip } from "../../../shared/QuickTooltip";

/**
 * What the address bar says about the page on screen: whether it is private, and which browser has it.
 * The address bar is the `@container`. When it gets narrow, the icon goes first and then the word "private",
 * so that the address keeps its room.
 */
export function PageBadges({
  cloud,
  isPrivate,
  clearsSignIn = false,
}: {
  readonly cloud: boolean;
  readonly isPrivate: boolean;
  /** Closing the tab clears what it is signed in to. */
  readonly clearsSignIn?: boolean;
}) {
  const { t } = useDokodI18n();
  const place = cloud
    ? t("workspaces.common.cloud")
    : t(isMacPlatform() ? "workspaces.preview.desktopBrowserOnMac" : "workspaces.preview.desktopBrowserOnComputer");
  return (
    <>
      {isPrivate ? (
        <QuickTooltip label={t("workspaces.preview.desktopBrowserPrivateTab")} side="left" disabled={!clearsSignIn}>
          <Badge
            variant="outline"
            data-slot="browser-private-badge"
            className="border-[color-mix(in_srgb,var(--brand-primary)_28%,transparent)] bg-[var(--dokod-brand-soft)] text-[var(--brand-ink)] @max-[240px]:hidden"
          >
            <IncognitoLinedIcon aria-hidden className="@max-[320px]:hidden" />
            {t("workspaces.preview.desktopBrowserTabPrivate")}
          </Badge>
        </QuickTooltip>
      ) : null}
      <Badge variant="outline" data-slot="browser-place-badge">
        {place}
      </Badge>
    </>
  );
}
