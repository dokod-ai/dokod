import { Suspense, useCallback, useState, type ComponentProps } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { boostSurfaceStaticAssets } from "../../../shared/surfaceAssetPrefetch";
import { ILocalGitDiffDrawer } from "../contract";
import type { LocalGitDiffDrawer as LocalGitDiffDrawerImpl } from "./LocalGitDiffDrawer";

const localGitDiffDrawer = preloadableLazy(() =>
  import("./LocalGitDiffDrawer").then(({ LocalGitDiffDrawer }) => ({
    default: LocalGitDiffDrawer,
  })),
  "localGitDiffDrawer",
);
const LazyLocalGitDiffDrawer = localGitDiffDrawer.Component;

export function preloadLocalGitDiffDrawer(): void {
  void boostSurfaceStaticAssets("localGitDiffDrawer").catch(() => undefined);
  void localGitDiffDrawer.preload().catch(() => undefined);
}

/** Loads the local branch Diff drawer chunk on first open and keeps it mounted for close animations. */
export function LocalGitDiffDrawerGate(
  props: ComponentProps<typeof LocalGitDiffDrawerImpl>,
) {
  const localGitDiff = useService(ILocalGitDiffDrawer);
  const { open } = useSnapshot(localGitDiff.store);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) {
    setMounted(true);
  }

  const handleDismiss = useCallback(() => {
    localGitDiff.close();
  }, [localGitDiff]);

  if (!mounted && !open) return null;
  return (
    <OverlayErrorBoundary open={open} onDismiss={handleDismiss}>
      <Suspense fallback={null}>
        <LazyLocalGitDiffDrawer {...props} />
      </Suspense>
    </OverlayErrorBoundary>
  );
}
