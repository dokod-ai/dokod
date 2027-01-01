import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { SignInIcon } from "@dokod/ui-system/icons/system-icons";

import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { desktopBrowserBridge } from "../contract";
import { browserImportStrings } from "./browserPanelMenu";

/** Stands next to the menu until the user has imported once. Then the menu has it. */
export function BrowserImportButton() {
  const { t, locale } = useDokodI18n();
  const label = t("workspaces.preview.importBrowserDataTitle");
  return (
    <QuickTooltip label={label} side="left">
      <BareIconButton
        aria-label={label}
        title=""
        aria-haspopup="dialog"
        onClick={() => void desktopBrowserBridge()?.openImport(browserImportStrings(t, locale))}
      >
        <SignInIcon aria-hidden size={15} />
      </BareIconButton>
    </QuickTooltip>
  );
}
