import { Suspense, useEffect, useState, type RefObject } from "react";
import { useSnapshot } from "valtio";
import type { AccountProfileService } from "../contract";
import { useDokodI18n } from "../../../i18n";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";

const cropDialog = preloadableLazy(() =>
  import("./AvatarCropDialog").then(({ AvatarCropDialog }) => ({ default: AvatarCropDialog })),
);

export function AccountAvatarEditor({ service, input, onCropOpen }: {
  service: AccountProfileService;
  input: RefObject<HTMLInputElement | null>;
  onCropOpen(): void;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store);
  const open = !!state.source;
  // Loaded on the first image and kept mounted for the close animation.
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  useEffect(() => { if (open) onCropOpen(); }, [open, onCropOpen]);
  return <>
    <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" aria-label={t("common.profile.chooseImageAriaLabel")} className="hidden" onClick={() => void cropDialog.preload().catch(() => undefined)} onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file) void service.select(file);
    }} />
    <span role="status" className="sr-only">{t(state.message)}</span>
    {opened ? (
      <OverlayErrorBoundary open={open} onDismiss={() => service.cancel()}>
        <Suspense fallback={null}>
          <cropDialog.Component service={service} />
        </Suspense>
      </OverlayErrorBoundary>
    ) : null}
  </>;
}
