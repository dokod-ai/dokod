import {
  createContext,
  useContext,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
export interface RevealMessageOptions {
  /** Wait until a collapsible assistant reply clears its collapsed state before aligning and highlighting. */
  readonly waitForExpanded?: boolean;
  /** Wait until a server-truncated message commits its hydrated full body before aligning and highlighting. */
  readonly waitForBodyHydrated?: boolean;
  /** Scroll motion mode; defaults to "smooth" for interactive in-conversation jumps. */
  readonly behavior?: "smooth" | "instant";
  /** Alignment mode inside the effective (dock-trimmed) viewport; defaults to "center". */
  readonly align?: "center" | "top";
  /** Preferred top inset (px) when `align === "top"` (automatically clamped to fit). */
  readonly topOffset?: number;
  /** Space (px) kept free below the target when `align` is "center", if it fits. */
  readonly bottomClearance?: number;
  /** Suppresses re-triggering the reveal highlight sheen (e.g. post-hydration alignment pass). */
  readonly skipHighlight?: boolean;
}
type Reveal = (
  id: string,
  signal: AbortSignal,
  locate?: (el: HTMLElement) => HTMLElement | Range | null,
  options?: RevealMessageOptions,
) => Promise<HTMLElement | null>;
type Navigation = {
  register(threadId: string, handler: Reveal): () => void;
  revealMessage: (
    threadId: string,
    ...args: Parameters<Reveal>
  ) => ReturnType<Reveal>;
};
const Context = createContext<Navigation | null>(null);
export const useAgentTranscriptNavigation = () => useContext(Context);
export function AgentTranscriptNavigationProvider({
  children,
}: {
  children: ReactNode;
}) {
  const current = useRef<{ threadId: string; handler: Reveal } | null>(null);
  const value = useMemo<Navigation>(
    () => ({
      register(threadId, handler) {
        current.current = { threadId, handler };
        return () => {
          if (current.current?.handler === handler) current.current = null;
        };
      },
      async revealMessage(threadId, ...args) {
        if (current.current?.threadId !== threadId) return null;
        return current.current.handler(...args);
      },
    }),
    [],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
