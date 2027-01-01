import { Suspense, useCallback, useEffect, useState, type ComponentProps } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { ensureI18nNamespaces } from "../../../i18n";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { IAssistantInbox, IPullRequestViewerService } from "../contract";
import type { InboxItemDetailDrawer as InboxItemDetailDrawerImpl } from "./InboxItemDetailDrawer";

const inboxItemDetailDrawer = preloadableLazy(async () => {
  const [{ InboxItemDetailDrawer }] = await Promise.all([
    import("./InboxItemDetailDrawer"),
    ensureI18nNamespaces(["drive"]),
  ]);
  return { default: InboxItemDetailDrawer };
}, "inboxDetailDrawer");
const LazyInboxItemDetailDrawer = inboxItemDetailDrawer.Component;

export function preloadInboxItemDetailDrawer(): Promise<void> {
  return inboxItemDetailDrawer.preload();
}

/** Loads the inbox/PR detail drawer on first open and keeps it mounted so close animations finish. */
export function InboxItemDetailDrawerGate(
  props: ComponentProps<typeof InboxItemDetailDrawerImpl>,
) {
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const { selectedId, preview, byId, items } = useSnapshot(inbox.store);
  const { active: activePullRequest } = useSnapshot(pullRequestViewer.store);
  const selectedItem = selectedId
    ? byId[selectedId]?.item ?? items.find(item => item.id === selectedId)
    : undefined;
  const hasActive = Boolean(selectedId || preview || activePullRequest);
  const [mounted, setMounted] = useState(hasActive);
  if (hasActive && !mounted) {
    setMounted(true);
  }

  // An item opened from a mention can turn out to be a pull request once it has loaded.
  useEffect(() => {
    if (selectedItem?.facts.pullRequest) inbox.select(selectedItem.id);
  }, [inbox, selectedItem]);

  const handleDismiss = useCallback(() => {
    inbox.select(null);
    inbox.closePreview();
    pullRequestViewer.close();
  }, [inbox, pullRequestViewer]);

  if (!mounted && !hasActive) return null;
  const resetKey = `${selectedId ?? ""}:${preview?.asset.id ?? ""}:${activePullRequest?.key ?? ""}`;
  return (
    <OverlayErrorBoundary open={hasActive} resetKey={resetKey} onDismiss={handleDismiss}>
      <Suspense fallback={null}>
        <LazyInboxItemDetailDrawer {...props} />
      </Suspense>
    </OverlayErrorBoundary>
  );
}
