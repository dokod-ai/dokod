import type { BrowserSignInRequest } from "@dokod/sdk";
import { useEffect, useState } from "react";

import { useDokodI18n } from "../../../i18n";
import { desktopBrowserBridge } from "../contract";
import { browserImportStrings } from "./browserPanelMenu";

/**
 * Imports the user's sign-in for the page of `request`, and says whether they did. `null` when
 * there is nothing to import: outside the desktop client, or when no other browser of this Mac
 * knows the website. An empty `url` asks for nothing.
 */
export function useSignInImport(
  { id, local, tabId }: Pick<BrowserSignInRequest, "id" | "local" | "tabId">,
  url: string,
): (() => Promise<boolean>) | null {
  const { t, locale } = useDokodI18n();
  const bridge = desktopBrowserBridge();
  const [found, setFound] = useState<{ readonly url: string; readonly site: string } | null>(null);
  useEffect(() => {
    if (!url || !bridge?.signInSource) return undefined;
    let active = true;
    void bridge.signInSource(url).then(
      (source) => active && setFound(source && { url, site: source.site }),
      () => {},
    );
    return () => {
      active = false;
    };
  }, [bridge, url]);

  if (!url || found?.url !== url || !bridge?.importSignIn) return null;
  const { site } = found;
  const strings = { ...browserImportStrings(t, locale), confirm: t("workspaces.preview.importSignInConfirm") };
  if (local) return () => bridge.importSignIn!(strings, { tabId, url });
  return () =>
    bridge.importSignIn!(
      {
        ...strings,
        title: t("workspaces.preview.importSignInTitle", { site }),
        subtitle: t("workspaces.preview.importSignInCloudDescription", { site }),
        done: t("workspaces.preview.importSignInDone", { site }),
        errorSourceMissing: t("workspaces.preview.importSignInMissing", { site }),
      },
      { tabId, url, cloudRequestId: id },
    );
}
