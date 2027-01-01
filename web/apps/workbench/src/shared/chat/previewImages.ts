import { createContext, useContext, useEffect } from "react";
import { cachedImage, type AssistantLastScreenPreview, type PreviewImageMetrics } from "../assistantLastScreenCacheSchema";
import { ChatMessageScopeContext } from "./expansionState";

export type PreviewImages = {
  read(): AssistantLastScreenPreview | null;
  record?(preview: AssistantLastScreenPreview, id: string, runId: string, src: string, metrics: PreviewImageMetrics): void;
};

export const PreviewImagesContext = createContext<PreviewImages | null>(null);

export function usePreviewImage(
  src: string,
  runId: string | undefined,
  width?: number,
  height?: number,
  sizeBytes?: string,
) {
  const images = useContext(PreviewImagesContext);
  const id = useContext(ChatMessageScopeContext);
  useEffect(() => {
    if (!images?.record || !id || !src || (!width && !sizeBytes)) return;
    const preview = images.read();
    if (preview) images.record(preview, id, runId ?? "", src, { width, height, sizeBytes: sizeBytes ? Number(sizeBytes) : undefined });
  }, [images, id, runId, src, width, height, sizeBytes]);
  if (!images || !id || !src) return undefined;
  const preview = images.read();
  return preview && cachedImage(preview, id, runId ?? "", src);
}
