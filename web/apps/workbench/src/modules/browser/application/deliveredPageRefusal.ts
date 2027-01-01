import { toast } from "@dokod/ui-system/components/sonner";

import { ensureI18nNamespaces, t } from "../../../i18n";

/** Says why the desktop client did not open a page that an Agent left. */
export async function showDeliveredPageRefusal(reason: string | undefined): Promise<void> {
  await ensureI18nNamespaces(["workspaces"]);
  toast.error(t(`workspaces.preview.deliveredPage.${reason === "proxy_ended" ? "ended" : "failed"}`));
}
