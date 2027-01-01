import { useEffect } from "react";
import { useService } from "@dokod/infra/di";
import { observeDocumentVisibility } from "../../../shared/useVisibleInterval";
import { useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { IUnreadRecaps, type UnreadRecap, type UnreadRecapsService } from "../contract";

/** The recap of the main conversation while it is on screen, read again when the page returns to the foreground. */
export function useUnreadRecap(routerConversationId: string, visible: boolean): {
  readonly recap: UnreadRecap | undefined;
  readonly service: UnreadRecapsService;
} {
  const service = useService(IUnreadRecaps);
  const { recaps } = useVisibleSnapshot(service.store, visible);
  useEffect(() => {
    if (!visible || !routerConversationId) return;
    const refresh = () => void service.refresh(routerConversationId);
    if (document.visibilityState === "visible") refresh();
    return observeDocumentVisibility((shown) => {
      if (shown) refresh();
    });
  }, [routerConversationId, service, visible]);
  return { recap: routerConversationId ? recaps[routerConversationId] : undefined, service };
}
