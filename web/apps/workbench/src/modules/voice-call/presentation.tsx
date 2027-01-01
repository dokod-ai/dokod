import { useEffect, useRef, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { toast } from "@dokod/ui-system/components/sonner";
import { PhoneLinedIcon } from "@dokod/ui-system/icons";

import { useDokodI18n } from "../../i18n";
import { preloadableLazy, retryDynamicImport } from "../../shared/preloadableLazy";
import { QuickTooltip } from "../../shared/QuickTooltip";
import { usePaneSnapshot, useVisibleSnapshot } from "../../shared/useVisibleSnapshot";
import type { CatHeadset } from "../assistant/domain/assistant-avatar/catHeadset";
import { IVoiceCall } from "./contract";

const controls = preloadableLazy(() => import("./presentation/VoiceCallControls"));
const panel = preloadableLazy(() => import("./presentation/VoiceCallPanel"));
const loadHeadset = () => import("../assistant/domain/assistant-avatar/catHeadset");
let headset: CatHeadset | undefined;

async function getHeadset() {
  const { createCatHeadset } = await retryDynamicImport(loadHeadset);
  headset ??= createCatHeadset();
}

function loadCall(onHeadsetReady?: () => void) {
  return Promise.all([getHeadset().then(onHeadsetReady), controls.preload(), panel.preload()]);
}

/**
 * Calls doko: beside the settings in the corner of the right rail, or in the topbar while the
 * rail is out of sight. A button until the call starts, then the controls of that call.
 */
export function VoiceCall({ placement }: { readonly placement: "rail" | "topbar" }) {
  const { t } = useDokodI18n();
  const call = useService(IVoiceCall);
  const { active } = usePaneSnapshot(call.store);
  const slot = useRef<HTMLSpanElement>(null);
  const pressedByKey = useRef(false);
  // The panel outlasts the call, to close the room it took.
  const [called, setCalled] = useState(active);
  if (active && !called) setCalled(true);

  // Dialing and hanging up replace the pressed button, so keyboard focus moves to what took its place.
  useEffect(() => {
    if (pressedByKey.current && document.activeElement === document.body) {
      slot.current?.querySelector("button")?.focus({ preventScroll: true });
    }
    pressedByKey.current = false;
  }, [active]);

  const pointAtEntry = (button: HTMLButtonElement) => {
    const hovered = button.matches(":hover");
    call.pointAtEntry(hovered || button.matches(":focus-visible"), hovered && placement === "rail" && !!headset);
  };
  useEffect(() => () => call.pointAtEntry(false), [call]);

  // The call starts once its controls are here: a call without a way to hang up is no use.
  const dial = () =>
    loadCall().then(
      () => call.start(),
      () => toast.error(t("common.voiceCall.loadFailed"), { id: "voice-call" }),
    );

  return (
    <>
      <span
        ref={slot}
        data-slot="voice-call"
        data-placement={placement}
        data-active={active || undefined}
        onClickCapture={(event) => {
          pressedByKey.current = event.detail === 0;
        }}
        className={
          placement === "rail"
            ? // The topbar covers this spot while the rail is open as an overlay, and has the entry itself.
              // The entry also goes as the rail closes: a collapse button then moves the settings into its place.
              "absolute end-[calc(var(--assistant-rail-gutter,16px)+28px+var(--space-1))] top-[6px] z-[3] inline-flex in-data-[overlay=open]:hidden not-data-active:in-data-[overlay]:hidden data-active:inset-x-0 data-active:top-[152px] data-active:justify-center"
            : "inline-flex not-last:me-[5px] data-active:order-1 data-active:not-first:ms-[7px] data-active:me-0"
        }
      >
        {active ? (
          <controls.Component placement={placement} />
        ) : (
          // In the rail the label starts at the button, moved left only as far as it has to, to stay clear of doko.
          <QuickTooltip label={t("common.voiceCall.label")} align={placement === "rail" ? "start" : "center"}>
            <BareIconButton
              aria-label={t("common.voiceCall.label")}
              className={`text-[var(--text-secondary)] hover:text-[var(--text-primary)] ${
                placement === "rail" ? "size-7 rounded-full" : "size-[26px] rounded-[var(--radius-control)]"
              }`}
              onPointerLeave={(event) => call.pointAtEntry(event.currentTarget.matches(":focus-visible"))}
              onFocus={(event) => {
                if (event.currentTarget.matches(":focus-visible")) pointAtEntry(event.currentTarget);
              }}
              onBlur={(event) => pointAtEntry(event.currentTarget)}
              onPointerEnter={(event) => {
                const button = event.currentTarget;
                call.pointAtEntry(true, placement === "rail" && !!headset);
                void loadCall(() => {
                  if (placement === "rail" && button.isConnected && button.matches(":hover")) {
                    call.pointAtEntry(true, true);
                  }
                }).catch(() => undefined);
              }}
              onClick={() => void dial()}
            >
              {placement === "rail" ? (
                <PhoneLinedIcon aria-hidden size={15} strokeWidth={1.15} className="size-[15px]" />
              ) : (
                <PhoneLinedIcon aria-hidden size={17} className="size-[17px]" />
              )}
            </BareIconButton>
          </QuickTooltip>
        )}
      </span>
      {called && placement === "rail" ? <panel.Component /> : null}
    </>
  );
}

/** Whether the topbar shows the call, or where `withEntry` is set the button that starts one, because the rail does not. */
export function useTopbarVoiceCall({ inRail, withEntry }: { inRail: boolean; withEntry: boolean }): boolean {
  const { active } = useSnapshot(useService(IVoiceCall).store);
  return !inRail && (active || withEntry);
}

/** The button can catch the cat’s attention. The rail previews the headset without starting a call. */
export function useVoiceCallAvatar(visible: boolean) {
  const store = useService(IVoiceCall).store;
  const { active: calling } = useSnapshot(store);
  const { entryPointed, previewHeadset, active, connectedAt, speaking } = useVisibleSnapshot(
    store,
    visible,
  );
  const call = active
    ? { headset, activity: !connectedAt ? "idle" : speaking ? "speaking" : "listening" } as const
    : undefined;
  return { entryPointed, call, calling, previewHeadset: previewHeadset ? headset : undefined };
}
