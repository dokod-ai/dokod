import { useCallback, useContext, useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { ChatMessageScopeContext } from "../expansionState";
import {
  AgentMarkdownArtifactContext,
  AgentMarkdownStaticPreviewContext,
  AgentMarkdownWorkspaceFileContext,
  MarkdownStreamingContext,
  type MarkdownRunOutputFile,
} from "./context";

/**
 * The file a reply cites. On the Mac that holds it, the local copy shows while there is no upload
 * and stays for as long as the card does; its upload goes unmentioned. A file that was uploaded
 * before the card showed anything is shown as that upload, for which this Mac's copy stands in only
 * once it was compared.
 */
export function useDeliveredFile({
  path,
  enabled,
  target,
  published,
  answered,
}: {
  readonly path: string;
  readonly enabled: boolean;
  readonly target?: { readonly threadId?: string; readonly runId?: string };
  readonly published: MarkdownRunOutputFile | null;
  /** Until then a missing upload may only be one not heard of yet. */
  readonly answered: boolean;
}): MarkdownRunOutputFile | null {
  const files = useContext(AgentMarkdownArtifactContext);
  const at = useContext(AgentMarkdownWorkspaceFileContext);
  const messageId = useContext(ChatMessageScopeContext);
  const streaming = useContext(MarkdownStreamingContext);
  const staticPreview = useContext(AgentMarkdownStaticPreviewContext);
  const threadId = at?.threadId;
  const elsewhere = Boolean(
    target?.threadId && target.runId && (target.threadId !== threadId || target.runId !== at?.runId),
  );
  const localFiles =
    enabled && threadId && messageId && !elsewhere && !streaming && !staticPreview
      ? files?.localFiles
      : undefined;
  const subscribe = useCallback(
    (listener: () => void) => localFiles?.subscribe(listener) ?? (() => {}),
    [localFiles],
  );
  const local = useSyncExternalStore(subscribe, () =>
    localFiles && threadId ? localFiles.file(threadId, messageId, path) : null,
  );

  const computerId = published && at?.runId ? files?.runComputerId?.(at.runId) : undefined;
  // Noted while rendering: the first thing the card draws has to know of it.
  if (localFiles && published && threadId && computerId) {
    localFiles.link(published, { computerId, threadId, messageId, path });
  }

  const publishedId = published?.attachmentId;
  useLayoutEffect(
    () => (publishedId ? localFiles?.holdUpload(publishedId) : undefined),
    [localFiles, publishedId],
  );

  const [decided, setDecided] = useState<"local" | "upload" | null>(null);
  let shows = decided;
  if (!shows || (shows === "local" && !local)) {
    shows = published ? "upload" : local && answered ? "local" : null;
  }
  if (shows !== decided) setDecided(shows);
  const uploadShown = shows === "upload";

  useEffect(() => {
    if (!localFiles || !threadId || uploadShown) return undefined;
    return localFiles.watch(threadId, messageId, path);
  }, [localFiles, messageId, path, threadId, uploadShown]);

  return uploadShown ? (published ?? local) : shows && local;
}
