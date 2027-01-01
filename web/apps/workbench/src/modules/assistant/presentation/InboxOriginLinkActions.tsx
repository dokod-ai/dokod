import { useEffect, useState } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { OpenLinkLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { canOpenInNativeApp, openInNativeAppOr } from "../../../shared/desktopNativeApps";
import { QuickTooltip } from "../../../shared/QuickTooltip";

/**
 * Opens an item where it came from. When its app is installed next to the
 * desktop client, the same ordinary open button starts that app first and
 * falls back to the browser if it does not take the link.
 */
export function InboxOriginLinkActions({ url, linkLabel, onOpenInBrowser }: {
  readonly url: string;
  readonly linkLabel: string;
  readonly onOpenInBrowser: (url: string) => void;
}) {
  const { t } = useDokodI18n();
  const [nativeUrl, setNativeUrl] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void canOpenInNativeApp(url).then(can => {
      if (current) setNativeUrl(can ? url : null);
    });
    return () => { current = false; };
  }, [url]);

  const content = (
    <>
      <OpenLinkLinedIcon aria-hidden size={14} />
      {t("assistant.inbox.openAsset")}
    </>
  );
  return (
    <QuickTooltip label={t("assistant.inbox.openLinkTooltip", { label: linkLabel })}>
      {nativeUrl === url ? (
        <Button size="sm" variant="outline" onClick={() => openInNativeAppOr(url, () => onOpenInBrowser(url))}>
          {content}
        </Button>
      ) : (
        <Button size="sm" variant="outline" asChild>
          <a href={url} target="_blank" rel="noreferrer">
            {content}
          </a>
        </Button>
      )}
    </QuickTooltip>
  );
}
