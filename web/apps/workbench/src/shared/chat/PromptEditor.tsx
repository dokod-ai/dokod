import { SettingsIcon } from "@dokod/ui-system/icons/system-icons";
import { ComposerSetupHint } from "./ComposerSetupHint";
import "./chat.css";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { AtLinedIcon, DollarLinedIcon, PaperclipIcon, SlashSquareLinedIcon, StopIcon } from "@dokod/ui-system/icons/system-icons";
import { ComposerAttachmentCard } from "@dokod/ui-system/components/composer-attachment-card";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import {
  planComposerPaletteTriggerAction,
  resolveComposerShellPresentation,
  type ComposerPaletteTriggerKind,
} from "./composerPaletteTrigger";
import { ComposerPreviewLayer } from "./ComposerPreviewLayer";
import { DraftInput, type DraftInputHandle } from "./DraftInput";
import { createPastedTextFile } from "./pastedText";
import { shouldBlockComposerEnterSend } from "./promptSlashCommands";
import { syncChatComposerDockHeight } from "./ChatLayout";
import { mentionedComputerIds } from "./mentions";
import type { PromptFolder } from "./promptFolders";
import { usePromptPalettes } from "./usePromptPalettes";
import {
  clearPendingOpenWorkflowPalette,
  hasPendingOpenWorkflowPalette,
  subscribeOpenWorkflowPalette,
} from "./workflowPaletteIntent";
import { markRecentUserSend } from "./sendMotion";
import { QuickTooltip } from "../QuickTooltip";
import { useVoiceInputControl, VoiceInputControl, VoiceInputLanguagePrompt } from "../voiceInput/VoiceInputControl";
import { useDokodI18n } from "../../i18n";
import type { AgentPromptComposerProps } from "./promptTypes";
export type * from "./promptTypes";

/** `detail` counts consecutive presses at one spot; moving to another card or pausing restarts it. */
function isSecondOfDoubleClick(event: ReactMouseEvent): boolean {
  return event.detail > 0 && event.detail % 2 === 0;
}

function ComposerAttachmentImage({
  src,
  fallbackSrc,
}: {
  src: string;
  fallbackSrc?: string;
}) {
  const [failedSrc, setFailedSrc] = useState("");
  const activeSrc = fallbackSrc && failedSrc === src ? fallbackSrc : src;
  return (
    <img
      alt=""
      src={activeSrc}
      referrerPolicy="no-referrer"
      onError={() => {
        if (fallbackSrc && activeSrc !== fallbackSrc) {
          setFailedSrc(src);
        }
      }}
    />
  );
}

export function AgentPromptComposer(props: AgentPromptComposerProps) {
  return <PromptEditor key={props.contentScopeKey} {...props} />;
}

// The send button becomes Stop in place before a double click has finished.
const SEND_DOUBLE_CLICK_MS = 500;
const COMPOSER_ACTION_ICON_STROKE_WIDTH = 1.15;

/** Browsers repeat `dragover` every few hundred milliseconds at most, even while the pointer rests. */
const FILE_DRAG_IDLE_MS = 1000;

const PROMPT_MORPH_TIMING: KeyframeAnimationOptions = {
  duration: 180,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
};

interface PromptMorphSnapshot {
  shell: DOMRect;
  start: DOMRect | null;
  draft: DOMRect | null;
  leading: DOMRect | null;
  toolbar: DOMRect | null;
  end: DOMRect | null;
  withAccessories: boolean;
}

function shouldAnimatePromptMorph(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof Element === "undefined" || typeof Element.prototype.animate !== "function") return false;
  return !prefersReducedMotion();
}

const MULTILINE_COLLAPSE_HYSTERESIS_PX = 16;
const SINGLE_LINE_LEADING_MAX_RATIO = 0.45;
const SINGLE_LINE_TOOLBAR_MAX_RATIO = 0.5;

let textMeasureContext: CanvasRenderingContext2D | null | undefined;

function measurePlainTextWidth(text: string, element: HTMLElement): number {
  if (!text || typeof document === "undefined") return 0;
  if (textMeasureContext === undefined) {
    textMeasureContext = document.createElement("canvas").getContext("2d");
  }
  if (!textMeasureContext) return 0;
  const style = window.getComputedStyle(element);
  textMeasureContext.font =
    style.font || `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return textMeasureContext.measureText(text).width;
}

function readSingleLineDraftBudget(shell: HTMLElement): number {
  const line = shell.querySelector(".chat-input-line");
  const lineWidth = line instanceof HTMLElement ? line.clientWidth : shell.clientWidth;
  const gap =
    line instanceof HTMLElement
      ? Number.parseFloat(window.getComputedStyle(line).columnGap) || 8
      : 8;
  const startControls = shell.querySelector(".chat-add");
  const leadingControls = shell.querySelector(".chat-input-leading");
  const toolbarControls = shell.querySelector(".chat-input-toolbar");
  const endControls = shell.querySelector(".chat-input-end");
  const startWidth = startControls instanceof HTMLElement ? startControls.offsetWidth : 0;
  const rawLeadingWidth = leadingControls instanceof HTMLElement ? leadingControls.offsetWidth : 0;
  const leadingWidth = Math.min(
    rawLeadingWidth,
    Math.floor(lineWidth * SINGLE_LINE_LEADING_MAX_RATIO),
  );
  const rawToolbarWidth = toolbarControls instanceof HTMLElement ? toolbarControls.offsetWidth : 0;
  const toolbarWidth = Math.min(
    rawToolbarWidth,
    Math.floor(lineWidth * SINGLE_LINE_TOOLBAR_MAX_RATIO),
  );
  const endWidth = endControls instanceof HTMLElement ? endControls.offsetWidth : 0;
  // Without .chat-add, single-line CSS adds 8px inline-start padding to .chat-input-draft.
  const startOccupied = startWidth > 0 ? startWidth + gap : 8;
  const leadingOccupied = leadingWidth > 0 ? leadingWidth + gap : 0;
  const toolbarOccupied = toolbarWidth > 0 ? toolbarWidth + gap : 0;
  const endOccupied = endWidth > 0 ? endWidth + gap : 0;
  return (
    lineWidth -
    startOccupied -
    leadingOccupied -
    toolbarOccupied -
    endOccupied -
    MULTILINE_COLLAPSE_HYSTERESIS_PX
  );
}

function readInlineContentWidth(block: HTMLElement): number {
  if (typeof document === "undefined" || typeof document.createRange !== "function") return 0;
  const range = document.createRange();
  range.selectNodeContents(block);
  return range.getBoundingClientRect().width;
}

function readPromptMultiline({
  currentlyMultiline,
  shell,
  editor,
  cachedLineHeight,
}: {
  currentlyMultiline: boolean;
  shell: HTMLElement;
  editor: HTMLElement;
  cachedLineHeight?: number | null;
}): { multiline: boolean; lineHeight: number } {
  let lineHeight = cachedLineHeight ?? 0;
  if (editor instanceof HTMLTextAreaElement) {
    const style = window.getComputedStyle(editor);
    if (!lineHeight) {
      lineHeight = Number.parseFloat(style.lineHeight) || 22;
    }
    if (editor.value.length === 0) return { multiline: false, lineHeight };
    if (editor.value.includes("\n")) return { multiline: true, lineHeight };
    const verticalPadding =
      (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
    const prevHeight = editor.style.height;
    editor.style.height = "auto";
    const scrollHeight = editor.scrollHeight;
    editor.style.height = prevHeight;
    if (scrollHeight - verticalPadding > lineHeight * 1.5) {
      return { multiline: true, lineHeight };
    }
    if (!currentlyMultiline) return { multiline: false, lineHeight };
    const singleLineBudget = readSingleLineDraftBudget(shell);
    if (singleLineBudget <= 0) return { multiline: true, lineHeight };
    return {
      multiline: measurePlainTextWidth(editor.value, editor) > singleLineBudget,
      lineHeight,
    };
  }
  const blocks = Array.from(editor.children).filter(
    (child): child is HTMLElement => child instanceof HTMLElement,
  );
  if (blocks.length > 1) return { multiline: true, lineHeight };
  const firstBlock = blocks[0];
  if (!firstBlock) return { multiline: false, lineHeight };
  if (firstBlock.tagName !== "P") {
    return { multiline: true, lineHeight };
  }
  if (firstBlock.querySelector("br:not(.ProseMirror-trailingBreak)")) {
    return { multiline: true, lineHeight };
  }

  if (!lineHeight) {
    lineHeight = Number.parseFloat(window.getComputedStyle(editor).lineHeight) || 22;
  }
  if (firstBlock.getBoundingClientRect().height > lineHeight * 1.5) {
    return { multiline: true, lineHeight };
  }

  if (!currentlyMultiline) return { multiline: false, lineHeight };

  const isEmpty =
    (firstBlock.textContent ?? "").length === 0 && !firstBlock.querySelector(":not(br)");
  if (isEmpty) return { multiline: false, lineHeight };

  // Keep the expanded two-row layout until the single line comfortably fits
  // inside the narrower single-row editor slot, preventing soft-wrap bounce.
  const singleLineBudget = readSingleLineDraftBudget(shell);
  if (singleLineBudget <= 0) return { multiline: true, lineHeight };

  return {
    multiline: readInlineContentWidth(firstBlock) > singleLineBudget,
    lineHeight,
  };
}

function capturePromptMorphSnapshot(
  shell: HTMLElement,
  withAccessories: boolean,
): PromptMorphSnapshot | null {
  const rect = shell.getBoundingClientRect();
  if (rect.height <= 0) return null;
  const start = shell.querySelector(".chat-add");
  const draft = shell.querySelector(".chat-input-draft");
  const leading = shell.querySelector(".chat-input-leading");
  const toolbar = shell.querySelector(".chat-input-toolbar");
  const end = shell.querySelector(".chat-input-end");
  return {
    shell: rect,
    start: start instanceof HTMLElement ? start.getBoundingClientRect() : null,
    draft: draft instanceof HTMLElement ? draft.getBoundingClientRect() : null,
    leading: leading instanceof HTMLElement ? leading.getBoundingClientRect() : null,
    toolbar: toolbar instanceof HTMLElement ? toolbar.getBoundingClientRect() : null,
    end: end instanceof HTMLElement ? end.getBoundingClientRect() : null,
    withAccessories,
  };
}

function playPromptMorphAnimation(
  shell: HTMLElement,
  first: PromptMorphSnapshot,
): Animation[] {
  const animations: Animation[] = [];
  const lastShell = shell.getBoundingClientRect();
  if (lastShell.height <= 0) return animations;

  if (Math.abs(first.shell.height - lastShell.height) > 0.5) {
    animations.push(
      shell.animate(
        [{ height: `${first.shell.height}px` }, { height: `${lastShell.height}px` }],
        PROMPT_MORPH_TIMING,
      ),
    );
  }

  if (first.withAccessories) {
    const draft = shell.querySelector(".chat-input-draft");
    if (
      first.draft &&
      (first.draft.width > 0 || first.draft.height > 0) &&
      draft instanceof HTMLElement
    ) {
      const lastDraft = draft.getBoundingClientRect();
      if (lastDraft.width > 0 || lastDraft.height > 0) {
        const dx = (first.draft.left - first.shell.left) - (lastDraft.left - lastShell.left);
        const dy = (first.draft.bottom - first.shell.bottom) - (lastDraft.bottom - lastShell.bottom);
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          animations.push(
            draft.animate(
              [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0px, 0px)" }],
              PROMPT_MORPH_TIMING,
            ),
          );
        }
      }
    }
    return animations;
  }

  const animateChild = (
    selector: string,
    firstRect: DOMRect | null,
    verticalAnchor: "top" | "bottom",
  ) => {
    if (!firstRect || (firstRect.width === 0 && firstRect.height === 0)) return;
    const node = shell.querySelector(selector);
    if (!(node instanceof HTMLElement)) return;
    const lastRect = node.getBoundingClientRect();
    if (lastRect.width === 0 && lastRect.height === 0) return;
    const dx = (firstRect.left - first.shell.left) - (lastRect.left - lastShell.left);
    const dy =
      verticalAnchor === "bottom"
        ? (firstRect.bottom - first.shell.bottom) - (lastRect.bottom - lastShell.bottom)
        : (firstRect.top - first.shell.bottom) - (lastRect.top - lastShell.bottom);
    if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) return;
    animations.push(
      node.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0px, 0px)" }],
        PROMPT_MORPH_TIMING,
      ),
    );
  };

  animateChild(".chat-add", first.start, "bottom");
  animateChild(".chat-input-draft", first.draft, "top");
  animateChild(".chat-input-leading", first.leading, "bottom");
  animateChild(".chat-input-toolbar", first.toolbar, "bottom");
  animateChild(".chat-input-end", first.end, "bottom");
  return animations;
}

function PromptEditor(p: AgentPromptComposerProps) {
  const { t } = useDokodI18n();
  const editorRef = useRef<HTMLDivElement>(null);
  const input = useRef<DraftInputHandle>(null);
  const picker = useRef<HTMLInputElement>(null);
  const replacementPicker = useRef<HTMLInputElement>(null);
  const replacingAttachmentIdRef = useRef("");
  const shellRef = useRef<HTMLDivElement>(null);
  const prevPropValueRef = useRef(p.value);
  const liveValueRef = useRef(p.value);
  if (p.value !== prevPropValueRef.current) {
    prevPropValueRef.current = p.value;
    liveValueRef.current = p.value;
  }
  const sentResetRef = useRef(false);
  const sentNeedsDockSyncRef = useRef(false);
  const dockSyncedOnSendCommitRef = useRef(false);
  const multilineRef = useRef(false);
  const hasMeasuredRef = useRef(false);
  const prevValueLenRef = useRef(p.value.length);
  const lineHeightRef = useRef<number | null>(null);
  const pendingMorphRef = useRef<PromptMorphSnapshot | null>(null);
  const morphAnimationsRef = useRef<Animation[]>([]);
  const multilineRafRef = useRef<number | null>(null);
  const [multiline, setMultiline] = useState(false);
  const [draftElementRevision, setDraftElementRevision] = useState(0);
  const [beforeCursor, setBeforeCursor] = useState("");
  const [fileDragActive, setFileDragActive] = useState(false);
  const [replyPreviewing, setReplyPreviewing] = useState(false);
  const historyListRef = useRef<readonly string[]>([]);
  const historyIndexRef = useRef(-1);
  const historyValueRef = useRef<string | null>(null);
  const palettesOpenRef = useRef(false);
  const enterConsumedByPaletteRef = useRef(false);
  const disabled = !!p.disabled;
  const hasSlash = Boolean(p.slashCommands);
  const hasComputers = Boolean(p.computerCatalog?.items.length);
  const {
    persistentTwoRow,
    morphSingleLine,
    showMentionTrigger,
    showWorkflowTrigger,
    showSlashTrigger,
  } = resolveComposerShellPresentation({
    controlsPlacement: p.controlsPlacement,
    composerLayout: p.composerLayout,
    showPaletteTriggers: p.showPaletteTriggers,
    hasMentions: hasSlash,
    hasWorkflows: Boolean(p.slashCommands?.supportsInlineSkills),
    hasSlash,
    hasComputers,
  });
  const hasAttachments = p.attachments.length > 0;
  const showSubmitDisabledReason = Boolean(
    p.submitDisabledReason && p.submitDisabledReason !== p.disabledReason,
  );
  const hasAccessories = Boolean(
    p.replyPreview || p.draftReferences || hasAttachments || showSubmitDisabledReason,
  );
  const hasAccessoriesRef = useRef(hasAccessories);
  hasAccessoriesRef.current = hasAccessories;
  const accessoriesRef = useRef<HTMLDivElement>(null);
  const prevAttachmentIdsRef = useRef<Set<string>>(
    new Set(p.attachments.map((item) => item.id)),
  );
  const prevHasAttachmentsRef = useRef(hasAttachments);
  const labels = p.labels;

  const cancelMorphAnimations = useCallback(() => {
    for (const animation of morphAnimationsRef.current) animation.cancel();
    morphAnimationsRef.current = [];
    if (shellRef.current) {
      delete shellRef.current.dataset.morphing;
      delete shellRef.current.dataset.morphAnchor;
    }
  }, []);

  const syncMultiline = useCallback(
    (invalidateLineHeight = false, captureMorph = true) => {
      if (multilineRafRef.current !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(multilineRafRef.current);
        multilineRafRef.current = null;
      }
      const shell = shellRef.current;
      if (!morphSingleLine || !shell) {
        pendingMorphRef.current = null;
        if (multilineRef.current) {
          multilineRef.current = false;
          setMultiline(false);
        }
        return;
      }
      const editor = shell.querySelector(".chat-draft");
      if (!(editor instanceof HTMLElement)) return;
      if (invalidateLineHeight) lineHeightRef.current = null;
      const { multiline: next, lineHeight } = readPromptMultiline({
        currentlyMultiline: multilineRef.current,
        shell,
        editor,
        cachedLineHeight: lineHeightRef.current,
      });
      if (lineHeight) lineHeightRef.current = lineHeight;
      if (next !== multilineRef.current) {
        if (
          captureMorph &&
          !pendingMorphRef.current &&
          hasMeasuredRef.current &&
          shouldAnimatePromptMorph()
        ) {
          pendingMorphRef.current = capturePromptMorphSnapshot(shell, hasAccessoriesRef.current);
        }
        multilineRef.current = next;
        setMultiline(next);
      }
      hasMeasuredRef.current = true;
    },
    [morphSingleLine],
  );

  useLayoutEffect(() => {
    const prevLen = prevValueLenRef.current;
    prevValueLenRef.current = p.value.length;
    if (!morphSingleLine) {
      sentResetRef.current = false;
      sentNeedsDockSyncRef.current = false;
      return;
    }
    if (p.value.length === 0 && sentResetRef.current) {
      sentResetRef.current = false;
      const shouldSyncDock = sentNeedsDockSyncRef.current;
      sentNeedsDockSyncRef.current = false;
      cancelMorphAnimations();
      if (shouldSyncDock && !pendingMorphRef.current) {
        dockSyncedOnSendCommitRef.current = true;
        syncChatComposerDockHeight(shellRef.current);
      }
      return;
    }
    if (p.value.length > 0 && sentResetRef.current) {
      sentResetRef.current = false;
      sentNeedsDockSyncRef.current = false;
    }
    const delta = p.value.length - prevLen;
    // When already single-line with ordinary typing or CJK IME phrase commits
    // (no hard line break or rich block prefix), ResizeObserver handles
    // wrap-to-multiline without per-keystroke/per-commit forced reflow;
    // large pastes or rich block prefixes still measure synchronously before paint
    // to avoid a one-frame squashed wrap flash.
    const hasBlockPrefix =
      /^ {0,3}(?:#{1,6}[ \t]|[-+*][ \t]|\d{1,9}\.[ \t]|> ?|`{3,}|~{3,}|(?:-[ \t]*){3,}$)/m.test(
        p.value,
      );
    if (
      hasMeasuredRef.current &&
      !multilineRef.current &&
      !p.value.includes("\n") &&
      !hasBlockPrefix &&
      delta >= 0 &&
      delta <= 32
    ) {
      return;
    }
    // When already multiline and growing longer, it cannot collapse back to single-line.
    if (hasMeasuredRef.current && multilineRef.current && p.value.length >= prevLen) {
      return;
    }
    // Coalesce shrinking multiline edits (e.g. Backspace/Delete) into rAF to avoid synchronous forced reflows.
    if (
      hasMeasuredRef.current &&
      multilineRef.current &&
      p.value.length > 0 &&
      typeof requestAnimationFrame === "function"
    ) {
      if (multilineRafRef.current !== null) cancelAnimationFrame(multilineRafRef.current);
      multilineRafRef.current = requestAnimationFrame(() => {
        multilineRafRef.current = null;
        syncMultiline();
      });
      return;
    }
    syncMultiline();
  }, [cancelMorphAnimations, morphSingleLine, p.value, syncMultiline]);

  useLayoutEffect(
    () => () => {
      if (multilineRafRef.current !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(multilineRafRef.current);
        multilineRafRef.current = null;
      }
    },
    [],
  );

  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!morphSingleLine || !shell) return;
    const editor = shell.querySelector(".chat-draft");
    let lastShellWidth = shell.clientWidth;
    let widthResizeTimerId: number | null = null;
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver((entries) => {
            const widthChanged = Math.abs(shell.clientWidth - lastShellWidth) > 0.5;
            lastShellWidth = shell.clientWidth;
            const editorResized =
              editor instanceof HTMLElement &&
              entries.some((entry) => entry.target === editor);
            // Ignore shell-height-only notifications emitted by our own morph height animation.
            if (!widthChanged && !editorResized) return;
            if (widthChanged) {
              // Width transitions (sidebar/drawer animations) should not force synchronous
              // getComputedStyle + range measurements on every animation frame.
              if (widthResizeTimerId !== null) window.clearTimeout(widthResizeTimerId);
              widthResizeTimerId = window.setTimeout(() => {
                widthResizeTimerId = null;
                syncMultiline(false, false);
              }, 100);
              return;
            }
            syncMultiline(false);
          })
        : null;
    observer?.observe(shell);
    if (editor instanceof HTMLElement) observer?.observe(editor);
    syncMultiline(true);
    return () => {
      if (widthResizeTimerId !== null) window.clearTimeout(widthResizeTimerId);
      observer?.disconnect();
    };
  }, [draftElementRevision, morphSingleLine, syncMultiline]);

  useLayoutEffect(() => {
    const prevIds = prevAttachmentIdsRef.current;
    const lastId = p.attachments.length > 0 ? p.attachments[p.attachments.length - 1]!.id : null;
    const appended = lastId !== null && !prevIds.has(lastId);
    prevAttachmentIdsRef.current = new Set(p.attachments.map((item) => item.id));
    if (!appended) return;
    const accessories = accessoriesRef.current;
    if (!accessories) return;
    accessories.scrollTop = accessories.scrollHeight;
  }, [p.attachments]);

  useLayoutEffect(() => {
    const prevHasAttachments = prevHasAttachmentsRef.current;
    prevHasAttachmentsRef.current = hasAttachments;
    if (!morphSingleLine) return;
    if (prevHasAttachments && !hasAttachments && hasMeasuredRef.current) {
      syncMultiline(false, false);
    }
  }, [morphSingleLine, hasAttachments, syncMultiline]);

  useLayoutEffect(() => {
    if (!morphSingleLine) {
      pendingMorphRef.current = null;
      dockSyncedOnSendCommitRef.current = false;
      return;
    }
    if (multilineRef.current !== multiline) return;
    const first = pendingMorphRef.current;
    pendingMorphRef.current = null;
    const shell = shellRef.current;
    if (first && shell) {
      dockSyncedOnSendCommitRef.current = false;
      cancelMorphAnimations();
      // Commit the settled target dock height once before the height morph starts
      // so ResizeObserver doesn't thrash --chat-dock-height / scrollTop every frame.
      syncChatComposerDockHeight(shell);
      const animations = playPromptMorphAnimation(shell, first);
      morphAnimationsRef.current = animations;
      if (animations.length > 0) {
        shell.dataset.morphing = "true";
        if (first.withAccessories) {
          shell.dataset.morphAnchor = "bottom";
        }
        void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
          if (morphAnimationsRef.current !== animations) return;
          morphAnimationsRef.current = [];
          delete shell.dataset.morphing;
          delete shell.dataset.morphAnchor;
          syncChatComposerDockHeight(shell);
        });
      }
    } else if (shell) {
      if (dockSyncedOnSendCommitRef.current) {
        dockSyncedOnSendCommitRef.current = false;
      } else {
        syncChatComposerDockHeight(shell);
      }
    }
  }, [morphSingleLine, multiline, hasAttachments, hasAccessories, cancelMorphAnimations]);

  useLayoutEffect(() => cancelMorphAnimations, [cancelMorphAnimations]);
  const insert = (text: string, replaceBefore = 0) => {
    input.current?.insert(text, replaceBefore);
  };
  const palettes = usePromptPalettes({
    value: p.value,
    beforeCursor,
    disabled,
    threadCatalog: p.threadCatalog,
    driveCatalog: p.driveCatalog,
    extensionCatalog: p.extensionCatalog,
    slashCommands: p.slashCommands,
    computerCatalog: p.computerCatalog,
    onInsert: insert,
    onRestoreFocus: () => input.current?.focus(),
    onRestoreCaret: () =>
      input.current?.applyTriggerEdit({ text: "", replaceBefore: 0, atEndIfBlurred: false }),
  });
  palettesOpenRef.current = Boolean(palettes.open);
  const handlePaletteTriggerMouseDown = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (disabled) return;
    // Preserve editor caret and open palette state on pointer down unless IME
    // composition is active (so the browser can cleanly commit CJK input first).
    if (!input.current?.readTriggerContext().composing) {
      event.preventDefault();
    }
  };
  /** Returns whether the palette of `target` is opening. */
  const handlePaletteTrigger = (target: ComposerPaletteTriggerKind): boolean => {
    if (disabled) return false;
    const draftHandle = input.current;
    if (!draftHandle) return false;
    const context = draftHandle.readTriggerContext();
    const action = planComposerPaletteTriggerAction({
      target,
      beforeCursor: context.beforeCursor,
      activePalette: palettes.activePalette,
      composing: context.composing,
      inCode: context.inCode,
    });
    playUiSound("tick");
    if (action.type === "noop-focus") {
      if (!context.composing) {
        draftHandle.focus();
      }
      return false;
    }
    if (action.type === "dismiss") {
      palettes.dismiss();
      draftHandle.applyTriggerEdit({ text: "", replaceBefore: 0, atEndIfBlurred: false });
      return false;
    }
    setBeforeCursor(context.beforeCursor);
    if (action.type === "reopen") {
      palettes.reopen();
    } else {
      palettes.openFromButton({
        prefix: target,
        beforeCursor: context.beforeCursor,
        covers: action.covers,
      });
      // Focusing below may report the caret before the palette renders as open.
      palettesOpenRef.current = true;
    }
    draftHandle.applyTriggerEdit({ text: "", replaceBefore: 0, atEndIfBlurred: true });
    return true;
  };
  const folderSource = p.computerCatalog?.folders;
  const openFixedWorkspace = (folder?: PromptFolder) => {
    if (palettes.activePalette === "/" || handlePaletteTrigger("/")) {
      palettes.openFixedWorkspace(folder);
    }
  };
  /** Takes a single dropped folder; files and mixed drops stay attachments. */
  const takeDroppedFolderRef = useRef((_transfer: DataTransfer): boolean => false);
  takeDroppedFolderRef.current = (transfer) => {
    if (!folderSource || transfer.files.length !== 1) return false;
    const item = Array.from(transfer.items).find(({ kind }) => kind === "file");
    if (!item?.webkitGetAsEntry?.()?.isDirectory) return false;
    void folderSource.locateDropped(transfer.files[0]!).then(
      (folder) => openFixedWorkspaceRef.current(folder ?? undefined),
      () => openFixedWorkspaceRef.current(),
    );
    return true;
  };
  const openFixedWorkspaceRef = useRef(openFixedWorkspace);
  openFixedWorkspaceRef.current = openFixedWorkspace;
  const openWorkflowPaletteRef = useRef(() => {});
  openWorkflowPaletteRef.current = () => {
    if (palettes.activePalette !== "$") handlePaletteTrigger("$");
  };
  const canOpenWorkflowPalette = showWorkflowTrigger && !disabled;
  useEffect(() => {
    if (!canOpenWorkflowPalette) return;
    let frame = 0;
    const take = () => {
      if (!hasPendingOpenWorkflowPalette()) return;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        if (!input.current || !hasPendingOpenWorkflowPalette()) return;
        if (shellRef.current?.closest('[inert], [data-pane-hidden="true"], .dokod-surface-layer[data-active="false"]')) return;
        clearPendingOpenWorkflowPalette();
        openWorkflowPaletteRef.current();
      });
    };
    take();
    const unsubscribe = subscribeOpenWorkflowPalette(take);
    return () => {
      window.cancelAnimationFrame(frame);
      unsubscribe();
    };
  }, [canOpenWorkflowPalette]);
  const mentionTriggerLabel =
    labels?.mentionTrigger || t("common.chat.composer.mentionTriggerAria");
  const workflowTriggerLabel = t("common.chat.composer.workflowTriggerAria");
  // With computers to choose from, `/` opens the computer palette instead of prompts and skills.
  const slashTriggerLabel = hasComputers
    ? `${t("assistant.workspace.title")} (/)`
    : labels?.slashTrigger || t("common.chat.composer.slashTriggerAria");
  const { onCaretMoved } = palettes;
  const handleCursor = useCallback((next: string, meta?: { readonly docChanged?: boolean }) => {
    if (!meta?.docChanged) onCaretMoved(next);
    let lastWs = -1;
    for (let i = next.length - 1; i >= 0; i -= 1) {
      const ch = next.charCodeAt(i);
      if (ch === 32 || ch === 10 || ch === 9 || ch === 13 || ch === 160) {
        lastWs = i;
        break;
      }
    }
    const token = lastWs >= 0 ? next.slice(lastWs + 1) : next;
    const mayTrigger =
      palettesOpenRef.current ||
      token.startsWith("/") ||
      token.startsWith("$") ||
      token.startsWith("\u00a5") ||
      token.startsWith("\uffe5") ||
      token.includes("\ufffc/") ||
      token.includes("\ufffc$") ||
      token.includes("\ufffc\u00a5") ||
      token.includes("\ufffc\uffe5") ||
      token.includes("@");
    setBeforeCursor((prev) => {
      const target = mayTrigger ? next : "";
      return prev === target ? prev : target;
    });
  }, [onCaretMoved]);
  useEffect(() => {
    if (!p.focusRevision || disabled) return;
    const frame = window.requestAnimationFrame(() => {
      if (shellRef.current?.closest('[data-pane-hidden="true"]')) return;
      input.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [p.focusRevision, disabled]);
  const voice = useVoiceInputControl({
    enabled: Boolean(p.voiceInput) && p.showAction !== false,
    disabled,
    element: () => editorRef.current,
    focus: () => input.current?.focus(),
    begin: () => input.current?.beginDictation(),
    write: (heard, takeFocus) => input.current?.dictate(heard, takeFocus),
    end: () => input.current?.endDictation(),
    whenWritten: (action) => input.current?.whenDictated(action),
  });
  // Even a streaming model may not have returned its first words yet.
  const recordingToSend = voice.phase === "listening" || voice.phase === "transcribing";
  const showPromptSuggestion = Boolean(
    p.promptSuggestion &&
      !disabled &&
      !p.disabledReason &&
      !p.value &&
      p.attachments.length === 0 &&
      !p.replyPreview &&
      !p.hasAdditionalContent &&
      !(p.draftReferenceCount && p.draftReferenceCount > 0) &&
      !voice.active,
  );
  const acceptPromptSuggestion = () => {
    const suggestion = p.promptSuggestion;
    if (!suggestion || !showPromptSuggestion) return;
    liveValueRef.current = suggestion;
    if (input.current) {
      input.current.insertPlainText(suggestion);
    } else {
      p.onChange(suggestion, { programmatic: true });
    }
    p.onAcceptPromptSuggestion?.();
  };
  const hasSendableContent =
    !p.submitDisabledReason &&
    !p.submitLocked &&
    Boolean(
      p.value.trim() ||
      p.hasAdditionalContent ||
      p.attachments.length ||
      p.draftReferenceCount ||
      recordingToSend
    );
  const setup = !disabled && !p.submitting ? p.setupAction : undefined;
  const sendDisabled = p.showAction === false || disabled || !!p.submitting || (!setup && !hasSendableContent);
  const showStop = (p.canCancel || p.cancelling) && !hasSendableContent;
  const cancelLabel = p.cancelling
    ? labels?.cancelling || t("agent.directoryStatus.stopping")
    : labels?.cancel || t("common.chat.composer.stop");
  const onFilesRef = useRef(p.onFiles);
  onFilesRef.current = p.onFiles;

  const attachLongPaste = (text: string) =>
    p.onFiles([createPastedTextFile(text, p.attachments.map((item) => item.name))]);

  useEffect(() => {
    const editorEl = editorRef.current;
    if (!editorEl) return;
    const host = editorEl.closest<HTMLElement>(".chat-pane") ?? editorEl;

    // The element the drag is over. Moving between elements enters the next one before
    // leaving the previous one, so only leaving this element means leaving the pane.
    let dragTarget: EventTarget | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;

    const resetDrag = () => {
      clearTimeout(idleTimer);
      dragTarget = null;
      setFileDragActive(false);
    };

    const trackDrag = (event: DragEvent) => {
      if (disabled || !event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      if (!dragTarget) setFileDragActive(true);
      dragTarget = event.target;
      // A drag can end without any event here, such as when it is cancelled or its element is removed.
      clearTimeout(idleTimer);
      idleTimer = setTimeout(resetDrag, FILE_DRAG_IDLE_MS);
    };

    const onDragLeave = (event: DragEvent) => {
      if (event.target === dragTarget) resetDrag();
    };

    const onDrop = (event: DragEvent) => {
      const files = event.dataTransfer?.files;
      if (!files?.length) return;
      // Claim files before the rich editor can insert the same image's URL as text.
      event.preventDefault();
      if (disabled) return;
      if (event.dataTransfer && takeDroppedFolderRef.current(event.dataTransfer)) return;
      playUiSound("confirm", { volume: 0.72 });
      onFilesRef.current(Array.from(files));
    };

    host.addEventListener("dragenter", trackDrag);
    host.addEventListener("dragover", trackDrag);
    host.addEventListener("dragleave", onDragLeave);
    host.addEventListener("drop", onDrop, true);
    window.addEventListener("blur", resetDrag);
    window.addEventListener("dragend", resetDrag);
    window.addEventListener("drop", resetDrag, true);
    return () => {
      host.removeEventListener("dragenter", trackDrag);
      host.removeEventListener("dragover", trackDrag);
      host.removeEventListener("dragleave", onDragLeave);
      host.removeEventListener("drop", onDrop, true);
      window.removeEventListener("blur", resetDrag);
      window.removeEventListener("dragend", resetDrag);
      window.removeEventListener("drop", resetDrag, true);
      resetDrag();
    };
  }, [disabled]);

  const resetMultilineForSend = () => {
    if (multilineRafRef.current !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(multilineRafRef.current);
      multilineRafRef.current = null;
    }
    cancelMorphAnimations();
    if (morphSingleLine && multilineRef.current) {
      multilineRef.current = false;
      setMultiline(false);
    }
  };
  const readLiveValue = () =>
    historyIndexRef.current >= 0
      ? liveValueRef.current
      : (input.current?.getValue() ?? liveValueRef.current);

  const hasLiveSendableContent = () =>
    !p.submitDisabledReason &&
    !p.submitLocked &&
    Boolean(
      readLiveValue().trim() ||
      p.hasAdditionalContent ||
      p.attachments.length ||
      p.draftReferenceCount,
    );

  const stopProtectedUntil = useRef(0);
  const handleSend = () => {
    if (p.showAction === false || disabled || p.submitting || !p.onSend) return;
    if (setup) return setup.open();
    if (p.submitDisabledReason || p.submitLocked) return;
    if (voice.needsSettlement()) {
      voice.settleThen(() => submitRef.current(true));
      return;
    }
    // Recognized words may be waiting for an input method to finish; they were heard before this.
    if (input.current) input.current.whenDictated(() => submitRef.current(false));
    else submit(false);
  };
  const submit = (dictated: boolean) => {
    if (disabled || p.submitting || !p.onSend) return;
    if (!hasLiveSendableContent()) return;
    const needsDockSync = multilineRef.current || hasAccessoriesRef.current;
    // Measure before the owner clears the draft. Only animate a committed layout change.
    const beforeSend = morphSingleLine && multilineRef.current && shellRef.current && shouldAnimatePromptMorph()
      ? capturePromptMorphSnapshot(shellRef.current, hasAccessoriesRef.current)
      : null;
    const sentText = readLiveValue();
    const accepted = p.onSend({ draftContinues: dictated });
    if (accepted === false) return;
    palettes.dismiss();
    pendingMorphRef.current = beforeSend;
    historyIndexRef.current = -1;
    historyValueRef.current = null;
    liveValueRef.current = "";
    sentResetRef.current = true;
    sentNeedsDockSyncRef.current = needsDockSync;
    input.current?.clear();
    resetMultilineForSend();
    markRecentUserSend(p.contentScopeKey);
    playUiSound("press", { volume: 0.78 });
    // A message naming a computer of its own does not use the fixed workspace.
    if (folderSource?.pinned && mentionedComputerIds(sentText).size === 0) {
      folderSource.markUsed(folderSource.pinned);
    }
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;
  const handleCancel = () => {
    if (!p.onCancel) return;
    playUiSound("off", { volume: 0.78 });
    p.onCancel();
  };
  return (
    <div
      ref={editorRef}
      className={"chat-editor chat-editor-" + (p.layout || "dock")}
      data-surface={p.surface}
    >
      {p.note}
      {setup && <ComposerSetupHint action={setup} />}
      {p.toolbarPlacement === "top-start" && p.toolbar && (
        <div className="chat-toolbar">{p.toolbar}</div>
      )}
      {(() => {
        const inputShell = (
          <div
            ref={shellRef}
            className="chat-input-shell"
            data-controls={p.controlsPlacement}
            data-composer-layout={persistentTwoRow ? "two-row" : undefined}
            data-disabled={disabled || undefined}
            data-multiline={morphSingleLine && multiline ? "true" : undefined}
            data-has-attachments={hasAttachments ? "true" : undefined}
            data-has-accessories={hasAccessories || replyPreviewing ? "true" : undefined}
            data-file-drag={fileDragActive ? "true" : undefined}
            data-voice-input={voice.active ? voice.phase : undefined}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) {
                palettes.onFocusChange(false, event.relatedTarget);
                p.onFocusedChange?.(false);
              }
            }}
          >
        <div
          className="chat-input-drop-overlay"
          data-visible={fileDragActive ? "true" : "false"}
          aria-hidden="true"
        >
          <PaperclipIcon size={16} strokeWidth={COMPOSER_ACTION_ICON_STROKE_WIDTH} aria-hidden />
          <span>{t("common.chat.composer.dropFilesHint")}</span>
        </div>
        {palettes.palette}
        <ComposerPreviewLayer
          shell={shellRef}
          draft={input}
          // Only the assistant's composers keep the two rows.
          assistant={persistentTwoRow}
          value={p.value}
          blocked={disabled || voice.active || Boolean(p.submitting)}
          reply={p.replyPreview}
          onReplyPreview={setReplyPreviewing}
        />
        {(p.draftReferences || hasAttachments || showSubmitDisabledReason) && (
          <div ref={accessoriesRef} className="chat-input-accessories">
            {p.draftReferences}
            {showSubmitDisabledReason && (
              <p role="status" className="chat-submit-disabled-reason">
                {p.submitDisabledReason}
              </p>
            )}
            {p.attachments.length > 0 && (
              <ul
                className="chat-attachments"
                // Removing a card slides the next one under the pointer, so the second half of a
                // double-click must not remove, open or select text in that card.
                onMouseDownCapture={(event) => {
                  if (isSecondOfDoubleClick(event)) event.preventDefault();
                }}
                onClickCapture={(event) => {
                  if (isSecondOfDoubleClick(event)) event.stopPropagation();
                }}
              >
                {p.attachments.map((a) => {
                  const isError = Boolean(a.error || a.status === "failed" || a.status === "error");
                  const statusLabel = labels ? labels.attachmentStatus(a.status) : "";
                  // A long paste goes back into the draft as text instead.
                  const recovery = isError && p.attachmentRecovery && !a.pastedText ? a.recovery : undefined;
                  const statusContent = recovery
                    ? t("common.chat.composer.attachmentNotUploaded")
                    : isError
                    ? (a.error || statusLabel || t("agent.composer.uploadFailed"))
                    : undefined;
                  const previewSrc = a.previewUrl || a.previewFallbackUrl;
                  const canPreview = Boolean(
                    p.onPreviewAttachment &&
                      !isError &&
                      (previewSrc || p.canPreviewAttachment?.(a.id)),
                  );
                  return (
                    <li key={a.id}>
                      <ComposerAttachmentCard
                        name={a.name}
                        status={isError ? "error" : "ready"}
                        statusContent={statusContent}
                        preview={
                          previewSrc ? (
                            <ComposerAttachmentImage
                              src={previewSrc}
                              fallbackSrc={
                                a.previewFallbackUrl !== previewSrc
                                  ? a.previewFallbackUrl
                                  : undefined
                              }
                            />
                          ) : undefined
                        }
                        openLabel={
                          canPreview
                            ? previewSrc
                              ? t("common.chat.markdown.previewImageAria", {
                                  name: a.name,
                                })
                              : t("agent.historicalInput.previewAria", {
                                  name: a.name,
                                })
                            : undefined
                        }
                        onOpen={
                          canPreview
                            ? () => p.onPreviewAttachment?.(a.id)
                            : undefined
                        }
                        onOpenIntent={
                          canPreview
                            ? () => p.onPreloadAttachmentPreview?.(a.id)
                            : undefined
                        }
                        action={
                          recovery
                            ? {
                                label: t(recovery === "reupload"
                                  ? "common.chat.composer.reuploadAttachment"
                                  : "common.chat.composer.reselectAttachment"),
                                disabled: disabled || p.submitting,
                                onClick: () => {
                                  if (recovery === "reupload") {
                                    p.attachmentRecovery?.reupload(a.id);
                                    return;
                                  }
                                  replacingAttachmentIdRef.current = a.id;
                                  replacementPicker.current?.click();
                                },
                              }
                            : a.pastedText
                            ? {
                                label: t("common.chat.composer.restorePastedText"),
                                disabled: disabled || p.submitting,
                                onClick: () => {
                                  if (input.current?.pasteText(a.pastedText!)) {
                                    p.onRemoveAttachment(a.id);
                                  }
                                },
                              }
                            : undefined
                        }
                        removeAction={{
                          label:
                            labels?.removeAttachment(a.name) ||
                            t("common.chat.composer.removeAttachment", { name: a.name }),
                          disabled,
                          onClick: () => {
                            if (
                              morphSingleLine &&
                              p.attachments.length === 1 &&
                              shellRef.current &&
                              shouldAnimatePromptMorph()
                            ) {
                              pendingMorphRef.current = capturePromptMorphSnapshot(
                                shellRef.current,
                                true,
                              );
                            }
                            p.onRemoveAttachment(a.id);
                          },
                        }}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
        <div
          className="chat-input-line"
          onKeyUpCapture={(event) => {
            if (event.key === "Enter") {
              enterConsumedByPaletteRef.current = false;
            }
          }}
        >
          <DraftInput
            takePendingInsert={p.takePendingInsert}
            onMentionClick={p.onMentionClick}
            ref={input}
            disabled={disabled}
            submitOnEnter={p.submitOnEnter}
            label={labels?.input || t("common.chat.composer.inputAria")}
            placeholder={
              p.disabledReason ||
              (showPromptSuggestion
                ? ""
                : (labels?.placeholder ?? t("common.chat.composer.placeholder")))
            }
            promptSuggestion={showPromptSuggestion ? p.promptSuggestion : undefined}
            value={p.value}
            peekThreadTitle={(threadId) => p.threadCatalog?.peekTitle?.(threadId) ?? null}
            resolveThreadTitle={p.threadCatalog?.resolveTitle}
            knownSkills={p.slashCommands?.commands}
            onFocusChange={(nextFocused, relatedTarget) => {
              if (!nextFocused) {
                enterConsumedByPaletteRef.current = false;
              }
              palettes.onFocusChange(nextFocused, relatedTarget);
              p.onFocusedChange?.(nextFocused);
            }}
            onCursor={handleCursor}
            onChange={(text, meta) => {
              liveValueRef.current = text;
              if (historyIndexRef.current >= 0 && text !== historyValueRef.current) {
                historyIndexRef.current = -1;
                historyValueRef.current = null;
              }
              p.onChange(text, meta);
            }}
            onFiles={!disabled ? p.onFiles : undefined}
            onLongPaste={!disabled && !p.longPasteAsText ? attachLongPaste : undefined}
            onDraftElementChange={() => {
              setDraftElementRevision((v) => v + 1);
            }}
            onKeyDown={(e, keyContext) => {
              if (isImeKeyboardEvent(e)) return;
              if (palettes.onKeyDown(e)) {
                if (e.key === "Enter") {
                  enterConsumedByPaletteRef.current = true;
                }
                return;
              }
              if (e.key !== "Enter") {
                enterConsumedByPaletteRef.current = false;
              }
              const currentValue = readLiveValue();
              if (
                !e.shiftKey &&
                !e.metaKey &&
                !e.ctrlKey &&
                !e.altKey &&
                e.key === "Tab" &&
                !palettes.open &&
                showPromptSuggestion &&
                currentValue.length === 0
              ) {
                e.preventDefault();
                acceptPromptSuggestion();
                return;
              }
              const isCaretAtEdge = (edge: "start" | "end"): boolean => {
                if (currentValue.length === 0) return true;
                const activeEl = document.activeElement;
                if (activeEl instanceof HTMLTextAreaElement) {
                  if (activeEl.selectionStart !== activeEl.selectionEnd) return false;
                  const pos = activeEl.selectionStart ?? 0;
                  return edge === "start"
                    ? !activeEl.value.slice(0, pos).includes("\n")
                    : !activeEl.value.slice(pos).includes("\n");
                }
                const sel = window.getSelection();
                if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return false;
                const editorEl = shellRef.current?.querySelector<HTMLElement>(".chat-draft");
                if (!editorEl) return true;
                const range = sel.getRangeAt(0);
                if (!editorEl.contains(range.startContainer)) return false;
                const lh = lineHeightRef.current || 22;
                const firstBlock = editorEl.firstElementChild;
                const lastBlock = editorEl.lastElementChild;
                if (!firstBlock || !lastBlock) return true;
                if (range.startContainer === editorEl) {
                  if (edge === "start") {
                    return editorEl.scrollTop <= 1 && range.startOffset <= 0;
                  }
                  return (
                    editorEl.scrollTop + editorEl.clientHeight >= editorEl.scrollHeight - 2 &&
                    (firstBlock === lastBlock || range.startOffset >= editorEl.childNodes.length)
                  );
                }
                const caretRect = range.getClientRects()[0] ?? range.getBoundingClientRect();
                const editorRect = editorEl.getBoundingClientRect();
                if (edge === "start") {
                  if (editorEl.scrollTop > 1 || !firstBlock.contains(range.startContainer)) {
                    return false;
                  }
                  const firstRect = firstBlock.getBoundingClientRect();
                  if (caretRect.height <= 0) {
                    if (firstRect.height <= lh * 1.5) return true;
                    const prefix = document.createRange();
                    prefix.selectNodeContents(firstBlock);
                    prefix.setEnd(range.startContainer, range.startOffset);
                    return (
                      prefix.toString().length === 0 &&
                      !prefix.cloneContents().querySelector("br:not(.ProseMirror-trailingBreak)")
                    );
                  }
                  return (
                    caretRect.top <= firstRect.top + lh * 0.85 &&
                    caretRect.top <= editorRect.top + lh * 1.15
                  );
                }
                if (
                  editorEl.scrollTop + editorEl.clientHeight < editorEl.scrollHeight - 2 ||
                  !lastBlock.contains(range.startContainer)
                ) {
                  return false;
                }
                const lastRect = lastBlock.getBoundingClientRect();
                if (caretRect.height <= 0) {
                  if (lastRect.height <= lh * 1.5) return true;
                  const suffix = document.createRange();
                  suffix.selectNodeContents(lastBlock);
                  suffix.setStart(range.startContainer, range.startOffset);
                  return (
                    suffix.toString().length === 0 &&
                    !suffix.cloneContents().querySelector("br:not(.ProseMirror-trailingBreak)")
                  );
                }
                return (
                  caretRect.bottom >= lastRect.bottom - lh * 0.85 &&
                  caretRect.bottom >= editorRect.bottom - lh * 1.15
                );
              };
              if (
                !e.shiftKey &&
                !e.metaKey &&
                !e.ctrlKey &&
                !e.altKey &&
                e.key === "ArrowUp" &&
                p.getRecentSentMessages &&
                ((historyIndexRef.current === -1 && currentValue.length === 0) ||
                  (historyIndexRef.current >= 0 && currentValue === historyValueRef.current && isCaretAtEdge("start")))
              ) {
                if (historyIndexRef.current === -1) {
                  historyListRef.current = p.getRecentSentMessages();
                }
                const list = historyListRef.current;
                const nextIndex = historyIndexRef.current + 1;
                if (nextIndex < list.length) {
                  const nextValue = list[nextIndex]!;
                  e.preventDefault();
                  historyIndexRef.current = nextIndex;
                  historyValueRef.current = nextValue;
                  liveValueRef.current = nextValue;
                  playUiSound("tick", { volume: 0.45 });
                  p.onChange(nextValue);
                  return;
                }
              }
              if (
                !e.shiftKey &&
                !e.metaKey &&
                !e.ctrlKey &&
                !e.altKey &&
                e.key === "ArrowDown" &&
                historyIndexRef.current >= 0 &&
                currentValue === historyValueRef.current &&
                isCaretAtEdge("end")
              ) {
                e.preventDefault();
                const nextIndex = historyIndexRef.current - 1;
                if (nextIndex < 0) {
                  historyIndexRef.current = -1;
                  historyValueRef.current = null;
                  liveValueRef.current = "";
                  playUiSound("tick", { volume: 0.4 });
                  p.onChange("");
                } else {
                  const nextValue = historyListRef.current[nextIndex] ?? "";
                  historyIndexRef.current = nextIndex;
                  historyValueRef.current = nextValue;
                  liveValueRef.current = nextValue;
                  playUiSound("tick", { volume: 0.45 });
                  p.onChange(nextValue);
                }
                return;
              }
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.altKey &&
                (e.metaKey ||
                  e.ctrlKey ||
                  (p.submitOnEnter !== false && !keyContext?.preventSubmitOnEnter))
              ) {
                if (shouldBlockComposerEnterSend(e, enterConsumedByPaletteRef.current)) {
                  e.preventDefault();
                  return;
                }
                if (p.onSend) {
                  e.preventDefault();
                  handleSend();
                }
              } else if (e.key === "Escape") {
                if (historyIndexRef.current >= 0 && currentValue === historyValueRef.current) {
                  e.preventDefault();
                  e.stopPropagation();
                  historyIndexRef.current = -1;
                  historyValueRef.current = null;
                  liveValueRef.current = "";
                  p.onChange("");
                  return;
                }
                if (showPromptSuggestion && p.onDismissPromptSuggestion) {
                  e.preventDefault();
                  e.stopPropagation();
                  p.onDismissPromptSuggestion();
                  return;
                }
                if (p.onCancelReply) {
                  e.preventDefault();
                  e.stopPropagation();
                  p.onCancelReply();
                } else if (!e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
                  e.preventDefault();
                  e.stopPropagation();
                  input.current?.blur();
                }
              }
            }}
          />
          <footer>
            {p.leading ? <div className="chat-input-leading">{p.leading}</div> : null}
            <div className={showMentionTrigger || showSlashTrigger ? "chat-add chat-input-start-actions" : "chat-add"}>
              <input
                ref={picker}
                hidden
                multiple
                type="file"
                onChange={(e) => {
                  if (e.target.files) p.onFiles(Array.from(e.target.files));
                  e.target.value = "";
                }}
              />
              <input
                ref={replacementPicker}
                hidden
                type="file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) p.attachmentRecovery?.replace(replacingAttachmentIdRef.current, file);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={disabled}
                aria-label={
                  labels?.attach || t("common.chat.composer.attachAria")
                }
                onClick={() => {
                  playUiSound("tick");
                  picker.current?.click();
                }}
              >
                <PaperclipIcon size={16} strokeWidth={COMPOSER_ACTION_ICON_STROKE_WIDTH} aria-hidden />
              </button>
              {showMentionTrigger && (
                <QuickTooltip label={mentionTriggerLabel} side="top">
                  <button
                    type="button"
                    className="chat-palette-trigger"
                    data-composer-palette-trigger="@"
                    data-testid="composer-trigger-mention"
                    data-active={palettes.activePalette === "@" ? "true" : undefined}
                    disabled={disabled}
                    aria-label={mentionTriggerLabel}
                    aria-haspopup="listbox"
                    aria-expanded={palettes.activePalette === "@"}
                    onMouseDown={handlePaletteTriggerMouseDown}
                    onClick={() => handlePaletteTrigger("@")}
                  >
                    <AtLinedIcon size={16} strokeWidth={COMPOSER_ACTION_ICON_STROKE_WIDTH} aria-hidden />
                  </button>
                </QuickTooltip>
              )}
              {showWorkflowTrigger && (
                <QuickTooltip label={workflowTriggerLabel} side="top">
                  <button
                    type="button"
                    className="chat-palette-trigger"
                    data-composer-palette-trigger="$"
                    data-testid="composer-trigger-workflow"
                    data-active={palettes.activePalette === "$" ? "true" : undefined}
                    disabled={disabled}
                    aria-label={workflowTriggerLabel}
                    aria-haspopup="listbox"
                    aria-expanded={palettes.activePalette === "$"}
                    onMouseDown={handlePaletteTriggerMouseDown}
                    onClick={() => handlePaletteTrigger("$")}
                  >
                    <DollarLinedIcon size={16} strokeWidth={COMPOSER_ACTION_ICON_STROKE_WIDTH} aria-hidden />
                  </button>
                </QuickTooltip>
              )}
              {showSlashTrigger && (
                <QuickTooltip label={slashTriggerLabel} side="top">
                  <button
                    type="button"
                    className="chat-palette-trigger"
                    data-composer-palette-trigger="/"
                    data-testid="composer-trigger-slash"
                    data-active={palettes.activePalette === "/" ? "true" : undefined}
                    disabled={disabled}
                    aria-label={slashTriggerLabel}
                    aria-haspopup="listbox"
                    aria-expanded={palettes.activePalette === "/"}
                    onMouseDown={handlePaletteTriggerMouseDown}
                    onClick={() => handlePaletteTrigger("/")}
                  >
                    <SlashSquareLinedIcon size={16} strokeWidth={COMPOSER_ACTION_ICON_STROKE_WIDTH} aria-hidden />
                  </button>
                </QuickTooltip>
              )}
            </div>
            {p.toolbarPlacement !== "top-start" && p.toolbar ? (
              <div className="chat-input-toolbar">{p.toolbar}</div>
            ) : null}
            {p.showAction !== false && (
              <span className="chat-input-end ml-auto flex items-center gap-2">
                {folderSource ? (
                  <folderSource.Picker
                    source={folderSource}
                    computers={p.computerCatalog!.items}
                    OverloadStatus={p.computerCatalog!.OverloadStatus}
                    disabled={disabled}
                    onOpen={p.computerCatalog!.onOpen}
                    onRestoreFocus={() => input.current?.focus()}
                  />
                ) : null}
                <VoiceInputControl voice={voice} />
                {(p.canCancel || p.cancelling) && !showStop && (
                  <QuickTooltip label={cancelLabel} side="top">
                    <button
                      type="button"
                      className="chat-stop"
                      aria-busy={p.cancelling || undefined}
                      disabled={!p.canCancel || p.cancelling}
                      aria-label={cancelLabel}
                      onClick={handleCancel}
                    >
                      {p.cancelling ? (
                        <Spinner size={14} />
                      ) : (
                        <StopIcon size={14} />
                      )}
                    </button>
                  </QuickTooltip>
                )}
                <QuickTooltip
                  label={
                    showStop
                      ? cancelLabel
                      : setup?.label || p.submitDisabledReason || p.disabledReason || undefined
                  }
                  side="top"
                >
                  <button
                    type="button"
                    disabled={showStop ? !p.canCancel || p.cancelling : sendDisabled}
                    className="chat-send"
                    aria-busy={(showStop ? p.cancelling : p.submitting) || undefined}
                    aria-label={
                      showStop
                        ? cancelLabel
                        : p.submitting
                          ? labels?.sending || t("common.chat.composer.sending")
                          : setup?.label || labels?.send || t("common.chat.composer.send")
                    }
                    onClick={(event) => {
                      if (showStop) {
                        if (event.detail > 0 && performance.now() < stopProtectedUntil.current) return;
                        handleCancel();
                      } else {
                        if (event.detail > 0 && !setup) stopProtectedUntil.current = performance.now() + SEND_DOUBLE_CLICK_MS;
                        handleSend();
                      }
                    }}
                  >
                    <span
                      key={showStop ? (p.cancelling ? "cancelling" : "stop") : p.submitting ? "submitting" : "send"}
                      className="chat-send-glyph"
                    >
                      {showStop ? (
                        p.cancelling ? (
                          <Spinner size={15} />
                        ) : (
                          <StopIcon size={16} />
                        )
                      ) : p.submitting ? (
                        <Spinner size={16} />
                      ) : setup ? (
                        <SettingsIcon size={17} aria-hidden />
                      ) : (
                        <svg
                          width="20"
                          height="20"
                          viewBox="0 0 24 24"
                          fill="none"
                          aria-hidden="true"
                        >
                          <path
                            d="M2.74311 8.80587C2.84592 8.40096 3.14571 8.08844 3.54551 7.97033L18.5197 3.51569C18.9336 3.39383 19.3809 3.5054 19.6881 3.81262C19.9951 4.11984 20.1076 4.56798 19.9857 4.9817L15.5311 19.9559C15.413 20.3557 15.1005 20.6555 14.6956 20.7583C14.2895 20.8597 13.869 20.7438 13.5721 20.4469L10.455 15.1823C10.8585 14.6483 12.1563 12.9094 14.3475 9.96528C14.6086 9.70419 14.6382 9.31168 14.4138 9.08692C14.1891 8.86221 13.796 8.8913 13.5348 9.15252L8.31088 13.0423L3.05316 9.92799C2.7562 9.63104 2.64049 9.21071 2.74311 8.80587Z"
                            fill="currentColor"
                          />
                        </svg>
                      )}
                    </span>
                  </button>
                </QuickTooltip>
              </span>
            )}
          </footer>
        </div>
      </div>
        );
        return p.dockLeading ? (
          <div className="chat-editor-input-row">
            {p.dockLeading}
            {inputShell}
          </div>
        ) : (
          inputShell
        );
      })()}
      <VoiceInputLanguagePrompt voice={voice} />
    </div>
  );
}
