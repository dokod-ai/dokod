import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { toast } from "@dokod/ui-system/components/sonner";
import { MicIcon } from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { onFirstScreenReady } from "../../host/bootLoader";
import { useDokodI18n } from "../../i18n";
import { shouldSkipBackgroundPreload } from "../backgroundPreloadPolicy";
import { QuickTooltip } from "../QuickTooltip";
import { useShortcuts } from "../useShortcuts";
import { usePaneVisibility } from "../useVisibleSnapshot";
import { useMicrophoneHeld } from "./microphoneHold";
import { useVoiceInput } from "./useVoiceInput";
import { useVoiceInputCatalog, useVoiceInputLanguage, useVoiceInputSelection } from "./useVoiceInputLanguage";
import { useVoiceInputShortcutTarget } from "./useVoiceInputShortcutTarget";
import type { VoiceInputNotice } from "./voiceInputController";
import {
  getSelectedVoiceInputPackage,
  getVoiceInputModelLoad,
  getVoiceInputPackageState,
  isVoiceInputPackageReady,
  loadVoiceInputCatalog,
  prefetchVoiceInputRuntime,
  prewarmVoiceInput,
  selectVoiceInputPackage,
  subscribeVoiceInputModelLoad,
} from "./voiceInputEngine";
import { preloadVoiceInputPicker, VoiceInputPickerGate } from "./VoiceInputPickerGate";
import { VoiceInputButtonLevel, VoiceInputCapsule } from "./VoiceInputRecording";
import { otherVoiceInputFocused } from "./voiceInputShortcuts";

const VOICE_INPUT_NOTICE_KEYS = {
  "microphone-denied": "common.chat.composer.voice.notice.microphoneDenied",
  "microphone-missing": "common.chat.composer.voice.notice.microphoneMissing",
  "microphone-failed": "common.chat.composer.voice.notice.microphoneFailed",
  "recognizer-unavailable": "common.chat.composer.voice.notice.recognizerUnavailable",
  "nothing-heard": "common.chat.composer.voice.notice.nothingHeard",
  "limit-reached": "common.chat.composer.voice.notice.limitReached",
} as const satisfies Record<VoiceInputNotice, string>;

/** The text field that voice input writes into. */
interface VoiceInputField {
  /** Whether this field offers voice input at all. */
  readonly enabled: boolean;
  /** True while the field cannot be edited; listening ends then. */
  readonly disabled: boolean;
  /** The element around the field and its buttons: focus inside it makes it the shortcut target. */
  element(): HTMLElement | null;
  focus(): void;
  /** An utterance starts: its words go where the field takes them now, whatever the user types later. */
  begin(): void;
  /**
   * Writes what has been heard of the utterance so far in place of what it wrote before; empty
   * takes that back. Without `takeFocus` the user is typing in another field, which must keep
   * the keyboard.
   */
  write(heard: string, takeFocus: boolean): void;
  /** The utterance is over; what it wrote is ordinary text from now on. */
  end(): void;
  /** Runs `action` once all that was written is in the field; an input method composing holds it back. */
  whenWritten(action: () => void): void;
}

/** Voice input for one text field; render `VoiceInputControl` and `VoiceInputLanguagePrompt` with it. */
export function useVoiceInputControl(field: VoiceInputField) {
  const { t } = useDokodI18n();
  const { disabled } = field;
  // A call has the microphone, so voice input cannot start until it is over.
  const inCall = useMicrophoneHeld();
  // Switching tasks or pages keeps the pane mounted but hidden; nobody is speaking to it then.
  const visible = usePaneVisibility();
  const latestField = useRef(field);
  latestField.current = field;
  // Bumped when the utterance is dropped or fails, so what waits for its words does not happen.
  const settleAttempt = useRef(0);
  /** The attempt whose words an action already waits for. */
  const settling = useRef(-1);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  // The first click on the microphone asks for a language first; once a package is installed,
  // picking it starts listening right away. Reopening the picker later only changes the language.
  const voiceStartAfterPick = useRef(false);
  // The language is chosen in Settings → General; the picker here is only the first-run prompt.
  const voice = useVoiceInput({
    onBegin: () => field.begin(),
    onDraft: (heard) => field.write(heard, visible && !otherVoiceInputFocused(field.element())),
    whenWritten: (action) => field.whenWritten(action),
    onEnd: () => field.end(),
    onNotice: (notice) => {
      const message = t(VOICE_INPUT_NOTICE_KEYS[notice]);
      if (notice === "nothing-heard" || notice === "limit-reached") {
        toast.info(message);
        return;
      }
      settleAttempt.current += 1;
      const selected = getSelectedVoiceInputPackage();
      if (notice === "recognizer-unavailable" && selected) {
        // A package the app no longer offers (an upgrade retired it) or that is no longer
        // installed (the browser dropped it from its cache) is replaced by asking the user
        // again rather than failing the microphone every time.
        const attempt = settleAttempt.current;
        void loadVoiceInputCatalog(true).then((entries) => {
          // The user has left this field meanwhile.
          if (attempt !== settleAttempt.current) return;
          const entry = entries.find((pkg) => pkg.id === selected);
          const live = getVoiceInputPackageState(selected);
          const installed = live ? live.status === "ready" : entry?.installed === true;
          if (entry && installed) {
            toast.error(message);
            return;
          }
          selectVoiceInputPackage(null);
          voiceStartAfterPick.current = true;
          setVoicePickerOpen(true);
        });
        return;
      }
      toast.error(message);
    },
  });
  const voiceOffered = field.enabled && voice.supported;
  const voiceActive = voiceOffered && voice.phase !== "idle";
  const modelLoad = useSyncExternalStore(subscribeVoiceInputModelLoad, getVoiceInputModelLoad);
  const voiceSelection = useVoiceInputSelection();
  const voicePackages = useVoiceInputCatalog(voiceOffered && Boolean(voiceSelection?.packageId));
  const { currentLabel: voiceLanguageName, selected: voicePackage } = useVoiceInputLanguage(voicePackages);
  // Offline models answer once the utterance is over, so they record in a capsule; streaming
  // models write as the user speaks and only the microphone button changes.
  const voiceRecordsFirst =
    voice.phase === "transcribing" || (voice.session?.kind ?? voicePackage?.kind) === "offline";
  const voiceEndLabel = t("common.chat.composer.voice.end");
  const voiceStartLabel = t("common.chat.composer.voice.start");
  // The words belong on the button, not in the composer: while the model is still arriving the
  // button says so, and nothing is written into the draft until the recognizer can answer.
  const voiceButtonLabel =
    modelLoad.state === "loading"
      ? t("common.chat.composer.voice.loadingModel", {
          percent: Math.floor(modelLoad.progress * 100),
        })
      : voiceActive
        ? voiceEndLabel
        : voiceStartLabel;
  const shortcuts = useShortcuts();
  const voiceToggleKey = shortcuts.label("voiceInput");
  const voiceHoldKey = shortcuts.label("voiceInputHold");
  const voiceShortcutHint =
    voiceToggleKey && voiceHoldKey
      ? t("common.chat.composer.voice.shortcutHint", { toggle: voiceToggleKey, key: voiceHoldKey })
      : voiceHoldKey
        ? t("common.shortcuts.holdKey", { key: voiceHoldKey })
        : voiceToggleKey;
  // Hovering the microphone names the language it will listen for.
  const voiceTooltipLabel = voiceLanguageName ? `${voiceButtonLabel} - ${voiceLanguageName}` : voiceButtonLabel;
  const voiceStartTooltip =
    voiceShortcutHint && voiceButtonLabel === voiceStartLabel ? (
      <>
        <span>{voiceTooltipLabel}</span>
        <span className="ms-1 opacity-60">{voiceShortcutHint}</span>
      </>
    ) : (
      voiceTooltipLabel
    );
  const voiceTooltip = inCall ? t("common.voiceCall.voiceInputUnavailable") : voiceStartTooltip;
  const cancelVoice = voice.cancel;
  const cancelVoiceInput = useCallback(() => {
    settleAttempt.current += 1;
    cancelVoice();
  }, [cancelVoice]);
  // The close button ends listening with the text; before or after that it just leaves.
  const endVoiceInput = voice.phase === "listening" ? voice.finish : cancelVoiceInput;
  const openVoicePickerToStart = () => {
    voiceStartAfterPick.current = true;
    setVoicePickerOpen(true);
  };
  // A shortcut press supersedes the one before it, and letting go of Option drops a start that
  // is still checking the model.
  const voiceShortcutAttempt = useRef(0);
  const voiceHeldByShortcut = useRef(false);
  useEffect(() => () => {
    voiceShortcutAttempt.current += 1;
    settleAttempt.current += 1;
  }, []);
  // A shortcut has no click behind it, and the shell downloads a model only inside one. An
  // installed model starts listening right away; otherwise the user picks the language again
  // and that click downloads it.
  const startVoiceFromShortcut = async () => {
    const attempt = ++voiceShortcutAttempt.current;
    field.focus();
    const selected = getSelectedVoiceInputPackage();
    const ready = selected ? await isVoiceInputPackageReady(selected) : false;
    if (attempt !== voiceShortcutAttempt.current) return;
    if (ready && getSelectedVoiceInputPackage() === selected) voice.start();
    else openVoicePickerToStart();
  };
  useVoiceInputShortcutTarget(
    voiceOffered,
    {
      element: () => field.element(),
      available: () => !disabled && !inCall,
      toggle: () => {
        const phase = voice.currentPhase();
        if (phase === "idle") {
          void startVoiceFromShortcut();
          return;
        }
        voiceShortcutAttempt.current += 1;
        if (phase === "listening") voice.finish();
        else cancelVoiceInput();
      },
      holdStart: () => {
        if (voice.currentPhase() !== "idle") return;
        voiceHeldByShortcut.current = true;
        void startVoiceFromShortcut();
      },
      holdEnd: () => {
        if (!voiceHeldByShortcut.current) return;
        voiceHeldByShortcut.current = false;
        voiceShortcutAttempt.current += 1;
        voice.release();
      },
    },
    shortcuts,
  );
  // On the Web the recognizer runtime is fetched into the browser's cache in the background
  // once the first screen is ready and the browser is idle, skipping Save-Data / slow networks;
  // language packages are still downloaded only when the user picks one in the picker.
  useEffect(() => {
    if (!voiceOffered || shouldSkipBackgroundPreload()) return;
    let cancelled = false;
    let cancelIdle: (() => void) | null = null;
    let fallbackTimer: number | undefined;
    const run = () => {
      if (cancelled || shouldSkipBackgroundPreload()) return;
      prefetchVoiceInputRuntime();
    };
    const scheduleIdle = () => {
      if (cancelled || cancelIdle) return;
      if (fallbackTimer !== undefined) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = undefined;
      }
      if (typeof window.requestIdleCallback === "function") {
        const id = window.requestIdleCallback(run, { timeout: 5000 });
        cancelIdle = () => window.cancelIdleCallback(id);
      } else {
        const timer = window.setTimeout(run, 1500);
        cancelIdle = () => window.clearTimeout(timer);
      }
    };
    const releaseReady = onFirstScreenReady(scheduleIdle);
    if (!cancelIdle) {
      fallbackTimer = window.setTimeout(scheduleIdle, 4500);
    }
    return () => {
      cancelled = true;
      releaseReady();
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer);
      cancelIdle?.();
    };
  }, [voiceOffered]);
  useEffect(() => {
    if (!voiceActive) return;
    const { element, focus } = latestField.current;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (isImeKeyboardEvent(event)) {
        // Let the IME handle Escape, but don't send the draft it is still editing.
        const inField = event.target instanceof Node && element()?.contains(event.target);
        if (inField && settling.current === settleAttempt.current) {
          settleAttempt.current += 1;
        }
        return;
      }
      // Escape belongs to the field the user is in, such as a comment opened over this one.
      if (otherVoiceInputFocused(element())) return;
      event.preventDefault();
      event.stopPropagation();
      cancelVoiceInput();
      // The capsule goes away with whichever of its buttons had the focus.
      if (voiceRecordsFirst) focus();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [cancelVoiceInput, voiceActive, voiceRecordsFirst]);
  useEffect(() => {
    if (visible) return;
    voiceStartAfterPick.current = false;
    setVoicePickerOpen(false);
  }, [visible]);
  useEffect(() => {
    if (!disabled && visible) return;
    voiceShortcutAttempt.current += 1;
    cancelVoiceInput();
  }, [cancelVoiceInput, disabled, visible]);
  // Calling doko ends listening and keeps the words.
  const releaseVoice = voice.release;
  useEffect(() => {
    if (!inCall) return;
    voiceShortcutAttempt.current += 1;
    voiceStartAfterPick.current = false;
    setVoicePickerOpen(false);
    releaseVoice();
  }, [inCall, releaseVoice]);
  /** Runs `action` once the words heard so far are in the field; a dropped or failed utterance stops it. */
  const settleThen = (action: () => void) => {
    if (settling.current === settleAttempt.current) return;
    // The microphone is still opening: nothing was heard yet.
    if (voice.currentPhase() === "starting") voice.release();
    const attempt = settleAttempt.current;
    settling.current = attempt;
    void voice.finish().then(() => {
      latestField.current.whenWritten(() => {
        if (attempt !== settleAttempt.current) return;
        settling.current = -1;
        action();
      });
    });
  };
  return {
    offered: voiceOffered,
    active: voiceActive,
    recordsFirst: voiceRecordsFirst,
    phase: voice.phase,
    session: voice.session,
    disabled,
    unavailable: inCall && !voiceActive,
    settleThen,
    needsSettlement: () => voice.currentPhase() !== "idle" || settling.current === settleAttempt.current,
    cancel: cancelVoiceInput,
    buttonLabel: voiceButtonLabel,
    tooltip: voiceTooltip,
    finishLabel: voiceEndLabel,
    finishShortcut: voiceToggleKey,
    onCapsuleCancel: () => {
      cancelVoiceInput();
      field.focus();
    },
    onCapsuleFinish: () => {
      void voice.finish();
      field.focus();
    },
    onButtonClick: () => {
      if (voiceActive) void endVoiceInput();
      else if (!getSelectedVoiceInputPackage()) openVoicePickerToStart();
      else voice.start();
    },
    pickerOpen: voicePickerOpen,
    onPickerOpenChange: (open: boolean) => {
      setVoicePickerOpen(open);
      if (!open) voiceStartAfterPick.current = false;
    },
    onPickerReady: () => {
      const start = voiceStartAfterPick.current;
      voiceStartAfterPick.current = false;
      setVoicePickerOpen(false);
      if (start) voice.start();
    },
  };
}

type VoiceInputControlState = ReturnType<typeof useVoiceInputControl>;

/** The microphone button, or the recording capsule in its place. */
export function VoiceInputControl({ voice }: { voice: VoiceInputControlState }) {
  if (!voice.offered) return null;
  if (voice.phase !== "idle" && voice.recordsFirst) {
    return (
      <VoiceInputCapsule
        phase={voice.phase}
        session={voice.session}
        finishLabel={voice.finishLabel}
        finishShortcut={voice.finishShortcut}
        onCancel={voice.onCapsuleCancel}
        onFinish={voice.onCapsuleFinish}
      />
    );
  }
  return (
    <QuickTooltip label={voice.tooltip} onceKey={voice.buttonLabel} side="top">
      <BareIconButton
        className="size-[var(--control-sm)] rounded-full text-[var(--text-secondary)] aria-pressed:bg-[var(--dokod-brand-soft)] aria-pressed:text-[var(--text-link)] aria-disabled:cursor-default aria-disabled:bg-transparent aria-disabled:text-[var(--text-disabled)] aria-disabled:active:scale-100"
        data-testid="composer-voice-input"
        aria-pressed={voice.active}
        aria-label={voice.buttonLabel}
        disabled={voice.disabled}
        // Not `disabled`, so that hovering still tells why.
        aria-disabled={voice.unavailable || undefined}
        onPointerEnter={prewarm}
        onFocus={prewarm}
        onClick={voice.unavailable ? undefined : voice.onButtonClick}
      >
        {voice.active ? <VoiceInputButtonLevel session={voice.session} /> : <MicIcon strokeWidth={1.15} aria-hidden />}
      </BareIconButton>
    </QuickTooltip>
  );
}

function prewarm(): void {
  preloadVoiceInputPicker();
  prewarmVoiceInput();
}

/** The first-run language picker; choosing a language starts listening. */
export function VoiceInputLanguagePrompt({ voice }: { voice: VoiceInputControlState }) {
  if (!voice.offered) return null;
  return <VoiceInputPickerGate open={voice.pickerOpen} onOpenChange={voice.onPickerOpenChange} onReady={voice.onPickerReady} />;
}
