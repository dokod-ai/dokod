import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../../../i18n";
import { registerConversationPane } from "../../../shared/conversationFindTarget";
import { useShortcuts } from "../../../shared/useShortcuts";
import type { ConversationFindLiveContext, ConversationFindService, ThreadService } from "../contract";
import { preloadConversationFindBar } from "./conversationFindLazy";

/** Opens the find of the conversation that answers the shortcut, and ends it when the reader leaves. */
export function useConversationFindShortcut({ service, visible, viewportRef, liveContext }: {
  readonly service: ThreadService;
  readonly visible: boolean;
  readonly viewportRef: RefObject<HTMLElement | null>;
  readonly liveContext?: () => ConversationFindLiveContext;
}) {
  const shortcuts = useShortcuts();
  const inputRef = useRef<HTMLInputElement>(null);
  const liveContextRef = useRef(liveContext);
  liveContextRef.current = liveContext;
  const [find, setFind] = useState<ConversationFindService | null>(null);

  useEffect(() => {
    const element = visible ? viewportRef.current?.closest<HTMLElement>(".chat-pane") : null;
    if (!element) return;
    let left = false;
    const pane = registerConversationPane(element);
    const onKeyDown = (event: KeyboardEvent) => {
      if (shortcuts.action(event) !== "findInConversation" || !pane.answersFind(event.target)) return;
      const input = inputRef.current;
      // Pressed again in the find box, it is the browser's own find the reader wants.
      if (input && document.activeElement === input) return;
      event.preventDefault();
      if (input) {
        input.focus();
        input.select();
        return;
      }
      preloadConversationFindBar().then(() => service.startFind(() => liveContextRef.current?.() ?? {})).then(
        (started) => {
          if (!left) setFind((current) => current ?? started);
        },
        () => {
          if (!left) toast.error(t("agent.conversation.find.failed"));
        },
      );
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      left = true;
      window.removeEventListener("keydown", onKeyDown);
      pane.release();
      setFind(null);
    };
  }, [service, shortcuts, viewportRef, visible]);

  useEffect(() => () => find?.close(), [find]);

  return { find: visible ? find : null, inputRef, close: useCallback(() => setFind(null), []) };
}
