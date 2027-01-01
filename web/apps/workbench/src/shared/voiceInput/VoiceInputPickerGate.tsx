import { Suspense, useState, type ComponentProps } from "react";
import { preloadableLazy } from "../preloadableLazy";
import { OverlayErrorBoundary } from "../SurfaceErrorBoundary";
import type { VoiceInputPicker } from "./VoiceInputPicker";

const picker = preloadableLazy(() =>
  import("./VoiceInputPicker").then(({ VoiceInputPicker }) => ({ default: VoiceInputPicker })),
);

export function preloadVoiceInputPicker(): void {
  void picker.preload().catch(() => undefined);
}

/** Loads the language picker on first open and keeps it mounted for its close animation. */
export function VoiceInputPickerGate(props: ComponentProps<typeof VoiceInputPicker>) {
  const { open, onOpenChange } = props;
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  if (!opened) return null;
  return (
    <OverlayErrorBoundary open={open} onDismiss={() => onOpenChange(false)}>
      <Suspense fallback={null}>
        <picker.Component {...props} />
      </Suspense>
    </OverlayErrorBoundary>
  );
}
