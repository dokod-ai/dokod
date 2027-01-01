import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import {
  inlineHtmlHostContextMessage,
  inlineHtmlMeasureMessage,
  inlineHtmlPointerUpMessage,
  inlineHtmlReplyResultMessage,
  inlineHtmlResultMessage,
  inlineHtmlScrollPolicyMessage,
  inlineHtmlShortcutsMessage,
  parseInlineHtmlBridgeMessage,
  type InlineHtmlBackdrop,
  type InlineHtmlImage,
  type InlineHtmlReplyFailure,
  type InlineHtmlReplyResult,
  type InlineHtmlTheme,
} from "@dokod/html-preview";
import {
  useHtmlPreviewTransport,
  type HtmlPreviewTransportEvent,
} from "@dokod/file-viewer/html-preview-transport";
import { toast } from "@dokod/ui-system/components/sonner";
import { useDokodI18n } from "../../../i18n";
import type { InlineHtmlReplyHandlers } from "../markdown/context";
import { useTranscriptSelectionAction } from "../quoteSelection";
import { sanitizePlainFeedbackText } from "../plainFeedbackText";
import { InlineHtmlQuoteToolbar, type InlineHtmlQuoteSelection } from "./InlineHtmlQuoteToolbar";
import type { ForwardedShortcut } from "./shortcuts";
import { INLINE_HTML_INITIAL_HEIGHT } from "./inlineHtmlLayout";
import {
  canAcceptInlineHtmlWheel,
  createInlineHtmlScrollContainerCache,
  forwardInlineHtmlWheel,
  observeHostPointerPosition,
  observeHostScrollPassthrough,
  type HostPointerPosition,
} from "./inlineHtmlScroll";

const READY_TIMEOUT_MS = 15_000;
// Brief grace period after DOMContentLoaded so the initial ResizeObserver height
// arrives before the frame fades in, avoiding a clipped 120px flash.
const SIZE_READY_GRACE_MS = 150;
// Allow latched trackpad momentum wheel events to finish briefly after the
// scrolled iframe moves out from under a stationary pointer.
const WHEEL_CONTINUATION_MS = 250;
// One click gives one reply: a page cannot fire a burst from it, and an
// accidental double click does not send twice.
const REPLY_COOLDOWN_MS = 400;

const REPLY_FAILURE_TEXT = {
  invalid: "common.chat.markdown.inlineHtmlReplyFailed",
  too_long: "common.chat.markdown.inlineHtmlReplyTooLong",
  command: "common.chat.markdown.inlineHtmlReplyCommand",
  no_click: "common.chat.markdown.inlineHtmlReplyFailed",
  unavailable: "common.chat.markdown.inlineHtmlReplyUnavailable",
  failed: "common.chat.markdown.inlineHtmlReplyFailed",
  unconfirmed: "common.chat.markdown.inlineHtmlReplyUnconfirmed",
} as const satisfies Record<InlineHtmlReplyFailure, string>;

function isForwarded(
  message: { key: string; code: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean },
  shortcuts: readonly ForwardedShortcut[],
): boolean {
  return shortcuts.some(
    ({ binding: shortcut, code }) =>
      (!code || code === message.code) &&
      shortcut.key.toLowerCase() === message.key.toLowerCase() &&
      shortcut.metaKey === message.metaKey &&
      shortcut.ctrlKey === message.ctrlKey &&
      shortcut.shiftKey === message.shiftKey &&
      shortcut.altKey === message.altKey,
  );
}

/**
 * The sandboxed frame of one inline HTML page and the host side of its bridge:
 * pushes the theme and the forwarded shortcuts, sizes itself to the reported
 * content height (capped by `maxHeight`; the page scrolls inside beyond it),
 * opens links, shows images and re-dispatches forwarded shortcuts. It only
 * acts on messages from its own frame, and opens links and images only for a
 * click the viewer just made inside it. Such a click may also send a message or
 * fill the composer; the page is told how that ended, and a reply that does not
 * go out is explained here. Text selected in the page gets a quote
 * toolbar next to the frame, so only a click in the host inserts a quote. A
 * page that is not ready within the deadline is an error; script errors on a
 * page that rendered are not.
 */
export function InlineHtmlFrame({
  source,
  title,
  endpoint,
  previewId,
  theme,
  backdrop,
  shortcuts,
  initialHeight = INLINE_HTML_INITIAL_HEIGHT,
  maxHeight,
  allowRootScroll = false,
  interactive = true,
  visible = true,
  className,
  style,
  onReady,
  onError,
  onHeight,
  onOpenLink,
  onOpenImage,
  replyHandlers,
  onReplied,
  onEscape,
  quoteSource,
  onQuoted,
}: {
  source: string;
  title: string;
  endpoint: string;
  previewId: string;
  theme: InlineHtmlTheme;
  /** What the caller paints behind the frame. */
  backdrop: InlineHtmlBackdrop;
  shortcuts: readonly ForwardedShortcut[];
  /** The height to hold until the page reports its own, e.g. a remembered one. */
  initialHeight?: number;
  maxHeight: number;
  /** Whether the frame's own root document may consume vertical wheel scrolls before chaining to the host. */
  allowRootScroll?: boolean;
  /** False while hidden before ready so the frame cannot capture Tab focus. */
  interactive?: boolean;
  /** False while offscreen or inside a hidden container. */
  visible?: boolean;
  className?: string;
  style?: CSSProperties;
  onReady?(): void;
  onError?(): void;
  onHeight?(height: number): void;
  onOpenLink(url: string): void;
  onOpenImage(images: readonly InlineHtmlImage[], index: number): void;
  replyHandlers?: InlineHtmlReplyHandlers;
  /** A click in the page sent its message or filled the composer. */
  onReplied?(): void;
  onEscape?(): void;
  /** The element in the transcript whose message a quote from this page names. */
  quoteSource: RefObject<HTMLElement | null>;
  onQuoted?(): void;
}) {
  const { t } = useDokodI18n();
  const translate = useRef(t);
  translate.current = t;
  const frame = useRef<HTMLIFrameElement>(null);
  const quoteToolbar = useRef<HTMLSpanElement>(null);
  const quoteAction = useTranscriptSelectionAction();
  const [quoteSelection, setQuoteSelection] = useState<InlineHtmlQuoteSelection | null>(null);
  const name = useId();
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);
  const height = measuredHeight ?? initialHeight;
  const [transportReady, setTransportReady] = useState(false);
  const [sized, setSized] = useState(false);
  const transportReadyRef = useRef(false);
  const pendingHeightRef = useRef<number | null>(null);
  const readyNotified = useRef(false);
  const callbacks = useRef({
    onReady,
    onError,
    onHeight,
    onOpenLink,
    onOpenImage,
    onReplied,
    onEscape,
  });
  callbacks.current = {
    onReady,
    onError,
    onHeight,
    onOpenLink,
    onOpenImage,
    onReplied,
    onEscape,
  };
  const replyHandlersRef = useRef(replyHandlers);
  replyHandlersRef.current = replyHandlers;
  const lastReplyAt = useRef(-Infinity);
  const quote = useRef({ action: quoteAction, source: quoteSource, shown: false });
  quote.current = {
    action: quoteAction,
    source: quoteSource,
    shown: quoteAction !== null && quoteSelection !== null,
  };
  const allowed = useRef(shortcuts);
  allowed.current = shortcuts;
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  const lastWheelAt = useRef(-Infinity);
  const pointerPositionRef = useRef<(() => HostPointerPosition) | null>(null);
  const scrollCacheRef = useRef<ReturnType<typeof createInlineHtmlScrollContainerCache> | null>(
    null,
  );
  scrollCacheRef.current ??= createInlineHtmlScrollContainerCache(() => frame.current);

  useEffect(() => {
    const cache = scrollCacheRef.current;
    const element = frame.current;
    if (!cache || !element || !visible) return undefined;

    const pointerObserver = observeHostPointerPosition(element.ownerDocument ?? document);
    pointerPositionRef.current = pointerObserver.getPosition;

    const inSurface = element.closest("[data-inline-html-surface]") !== null;
    let activeTargets: HTMLElement[] = [];
    let usingRootTarget = false;
    let passthroughCleanups: Array<() => void> = [];

    const detachPassthrough = () => {
      for (const cleanup of passthroughCleanups) cleanup();
      passthroughCleanups = [];
      activeTargets = [];
      usingRootTarget = false;
    };

    const syncPassthrough = () => {
      if (!inSurface) return;
      const nextTargets = cache.getContainers().map((entry) => entry.element);
      if (nextTargets.length > 0) {
        if (
          !usingRootTarget &&
          passthroughCleanups.length > 0 &&
          nextTargets.length === activeTargets.length &&
          nextTargets.every((node, index) => node === activeTargets[index])
        ) {
          return;
        }
        detachPassthrough();
        activeTargets = nextTargets;
        passthroughCleanups = nextTargets.map((container) =>
          observeHostScrollPassthrough(container, container),
        );
        return;
      }
      if (usingRootTarget && passthroughCleanups.length > 0) return;
      detachPassthrough();
      if (document.documentElement) {
        usingRootTarget = true;
        passthroughCleanups = [
          observeHostScrollPassthrough(window, document.documentElement),
        ];
      }
    };

    cache.invalidate();
    syncPassthrough();

    const handleResize = () => {
      cache.invalidate();
      syncPassthrough();
    };
    window.addEventListener("resize", handleResize, { passive: true });
    return () => {
      window.removeEventListener("resize", handleResize);
      detachPassthrough();
      pointerObserver.dispose();
      if (pointerPositionRef.current === pointerObserver.getPosition) {
        pointerPositionRef.current = null;
      }
      cache.invalidate();
    };
  }, [visible]);

  const post = useCallback((message: unknown) => {
    frame.current?.contentWindow?.postMessage(message, "*");
  }, []);

  const commitReady = useCallback((measuredHeight?: number) => {
    if (readyNotified.current) return;
    readyNotified.current = true;
    const resolved = measuredHeight ?? pendingHeightRef.current;
    pendingHeightRef.current = null;
    if (resolved !== null) {
      setMeasuredHeight(resolved);
      callbacks.current.onHeight?.(resolved);
    }
    callbacks.current.onReady?.();
  }, []);

  const onTransportEvent = useCallback(
    (event: HtmlPreviewTransportEvent) => {
      if (event.kind !== "ready") return;
      transportReadyRef.current = true;
      setTransportReady(true);
      if (pendingHeightRef.current !== null) {
        commitReady(pendingHeightRef.current);
      }
    },
    [commitReady],
  );

  useHtmlPreviewTransport({
    frame,
    source,
    endpoint,
    previewId,
    timeoutMs: READY_TIMEOUT_MS,
    onEvent: onTransportEvent,
  });

  useEffect(() => {
    transportReadyRef.current = false;
    pendingHeightRef.current = null;
    readyNotified.current = false;
    setMeasuredHeight(null);
    setTransportReady(false);
    setSized(false);
    setQuoteSelection(null);
  }, [source, previewId]);

  useEffect(() => {
    if (transportReady || !visible) return undefined;
    const timeout = setTimeout(() => callbacks.current.onError?.(), READY_TIMEOUT_MS);
    return () => clearTimeout(timeout);
  }, [transportReady, visible, source, previewId]);

  useEffect(() => {
    if (!transportReady || sized || !visible || readyNotified.current) return undefined;
    const timeout = setTimeout(() => commitReady(), SIZE_READY_GRACE_MS);
    return () => clearTimeout(timeout);
  }, [commitReady, transportReady, sized, visible, source, previewId]);

  useEffect(() => {
    if (transportReady && visible) post(inlineHtmlMeasureMessage());
  }, [post, transportReady, visible]);

  useEffect(() => {
    if (transportReady) post(inlineHtmlHostContextMessage({ theme, backdrop }));
  }, [post, transportReady, theme, backdrop]);

  useEffect(() => {
    if (transportReady) post(inlineHtmlShortcutsMessage(shortcuts.map(({ binding }) => binding)));
  }, [post, transportReady, shortcuts]);

  useEffect(() => {
    if (transportReady) post(inlineHtmlScrollPolicyMessage(allowRootScroll));
  }, [post, transportReady, allowRootScroll]);

  useEffect(() => {
    if (!visible) return undefined;
    const forwardPointerEnd = (event: PointerEvent) => {
      if (!interactiveRef.current) return;
      const element = frame.current;
      if (!element || document.activeElement !== element) return;
      if (event.target instanceof Node && quoteToolbar.current?.contains(event.target)) return;
      if (event.type === "pointerup") {
        if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
      } else if (event.isPrimary === false) {
        return;
      }
      post(
        inlineHtmlPointerUpMessage({
          pointerType: typeof event.pointerType === "string" ? event.pointerType : undefined,
          at: Date.now(),
        }),
      );
    };
    window.addEventListener("pointerup", forwardPointerEnd, { capture: true, passive: true });
    window.addEventListener("pointercancel", forwardPointerEnd, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerup", forwardPointerEnd, { capture: true });
      window.removeEventListener("pointercancel", forwardPointerEnd, { capture: true });
    };
  }, [post, visible]);

  useEffect(() => {
    const engaged = (element: HTMLIFrameElement) =>
      document.activeElement === element && navigator.userActivation?.isActive !== false;
    // Reply feedback requires explicit browser user-activation evidence (`=== true`);
    // missing userActivation never defaults to authorized.
    const replyEngaged = (element: HTMLIFrameElement) =>
      document.activeElement === element && navigator.userActivation?.isActive === true;
    const receive = (event: MessageEvent) => {
      const element = frame.current;
      if (!element || event.source !== element.contentWindow) return;
      const message = parseInlineHtmlBridgeMessage(event.data);
      if (!message) return;
      switch (message.kind) {
        case "size":
          setSized(true);
          if (readyNotified.current) {
            setMeasuredHeight(message.height);
            callbacks.current.onHeight?.(message.height);
          } else if (transportReadyRef.current) {
            commitReady(message.height);
          } else {
            // Defer growing the hidden frame until transportReady arrives so
            // the loading placeholder never stretches before the page is ready.
            pendingHeightRef.current = message.height;
          }
          return;
        case "open-link":
          if (!engaged(element)) return;
          callbacks.current.onOpenLink(message.url);
          post(inlineHtmlResultMessage(message.id));
          return;
        case "open-image":
          if (!engaged(element)) return;
          callbacks.current.onOpenImage(message.images, message.index);
          return;
        case "reply-refused":
        case "reply": {
          const { id } = message;
          const answer = (result: InlineHtmlReplyResult) => {
            if (frame.current !== element) return;
            post(inlineHtmlReplyResultMessage(id, result));
            if (result.ok) callbacks.current.onReplied?.();
          };
          const refuse = (reason: InlineHtmlReplyFailure) => {
            const text = translate.current(REPLY_FAILURE_TEXT[reason]);
            // The owner did not ask for a reply that no click of theirs started.
            if (reason !== "no_click") toast.error(text);
            answer({ ok: false, reason, message: text });
          };
          const now = performance.now();
          if (
            !interactiveRef.current ||
            !replyEngaged(element) ||
            now - lastReplyAt.current < REPLY_COOLDOWN_MS
          ) {
            refuse("no_click");
            return;
          }
          lastReplyAt.current = now;
          if (message.kind === "reply-refused") {
            refuse(message.reason);
            return;
          }
          const text = sanitizePlainFeedbackText(message.reply.text);
          if (!text || text.startsWith("/")) {
            refuse(text ? "command" : "invalid");
            return;
          }
          const handlers = replyHandlersRef.current;
          // Without the focus, the rest of this click's activation starts nothing more.
          element.blur();
          if (message.reply.mode === "prefill") {
            if (handlers?.prefill?.(text)) answer({ ok: true });
            else refuse("unavailable");
            return;
          }
          const sending = handlers?.send?.(text, {
            onSettled: (result) =>
              answer(
                result.ok || result.message
                  ? result
                  : { ...result, message: translate.current(REPLY_FAILURE_TEXT[result.reason]) },
              ),
          });
          if (!sending) refuse("unavailable");
          return;
        }
        case "keydown": {
          if (document.activeElement !== element) return;
          if (message.key === "Escape") {
            if (quote.current.shown) {
              setQuoteSelection(null);
              return;
            }
            callbacks.current.onEscape?.();
            return;
          }
          // Only the shortcuts this frame forwards reach the host.
          if (message.repeat || !isForwarded(message, allowed.current)) return;
          const { key, code, metaKey, ctrlKey, shiftKey, altKey } = message;
          element.dispatchEvent(
            new KeyboardEvent("keydown", {
              key,
              code,
              metaKey,
              ctrlKey,
              shiftKey,
              altKey,
              bubbles: true,
              cancelable: true,
            }),
          );
          return;
        }
        case "selection": {
          const active = document.activeElement;
          if (!message.selection) {
            // Pressing the toolbar takes the focus, and the page reports that it lost it.
            if (!quoteToolbar.current?.contains(active)) setQuoteSelection(null);
            return;
          }
          if (!interactiveRef.current || active !== element) return;
          const { action, source } = quote.current;
          const command =
            source.current &&
            action?.captureText({ sourceElement: source.current, text: message.selection.text });
          // The conversation keeps its own selection when the focus enters a frame.
          if (command) window.getSelection()?.removeAllRanges();
          setQuoteSelection(command ? { command, rect: message.selection.rect, pointer: message.selection.pointer } : null);
          return;
        }
        case "wheel": {
          if (!interactiveRef.current) return;
          const now = performance.now();
          if (
            !canAcceptInlineHtmlWheel(
              element,
              now,
              lastWheelAt.current,
              WHEEL_CONTINUATION_MS,
              pointerPositionRef.current?.(),
            )
          ) {
            return;
          }
          lastWheelAt.current = now;
          const containers = scrollCacheRef.current?.getContainers() ?? [];
          forwardInlineHtmlWheel(
            element,
            containers,
            message.deltaX,
            message.deltaY,
            message.deltaMode,
          );
          return;
        }
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [commitReady, post]);

  return (
    <>
      <iframe
        ref={frame}
        name={name}
        title={title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        tabIndex={interactive ? undefined : -1}
        aria-hidden={!interactive || undefined}
        className={className}
        style={{
          display: "block",
          width: "100%",
          height: Math.min(height, maxHeight),
          border: 0,
          // Matching the page's scheme keeps the browser from painting an
          // opaque backdrop behind the frame.
          colorScheme: theme,
          ...style,
        }}
      />
      {quoteAction && quoteSelection ? (
        <InlineHtmlQuoteToolbar
          ref={quoteToolbar}
          frame={frame}
          action={quoteAction}
          selection={quoteSelection}
          onDismiss={() => setQuoteSelection(null)}
          onQuoted={onQuoted}
        />
      ) : null}
    </>
  );
}
