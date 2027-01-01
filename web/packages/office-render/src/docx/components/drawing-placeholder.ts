import type { DocxRenderDrawingMetadata } from "../model";

function firstText(...values: (string | undefined)[]): string | undefined {
  for (const value of values) {
    const text = value?.trim();
    if (text) {
      return text;
    }
  }

  return undefined;
}

export function drawingPlaceholderLabel(
  metadata: DocxRenderDrawingMetadata | undefined,
  fallback?: string
): string | undefined {
  const chartRef = firstText(
    metadata?.chartResolvedTarget,
    metadata?.chartTarget,
    metadata?.chartRelationshipId
  );
  if (chartRef) {
    return `Chart: ${chartRef}`;
  }

  const oleRef = firstText(
    metadata?.oleProgId,
    metadata?.oleResolvedTarget,
    metadata?.oleTarget,
    metadata?.oleRelationshipId
  );
  if (oleRef) {
    return `Embedded object: ${oleRef}`;
  }

  return firstText(fallback);
}
