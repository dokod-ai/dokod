function externalImageUrl(
  targetMode: string | undefined,
  target: string | undefined
): string | undefined {
  const value = target?.trim();
  if (targetMode !== "External" || !value) {
    return undefined;
  }

  return /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif);/iu.test(value)
    ? value
    : undefined;
}

export function docxImageSourceUrl(
  resolvedTarget: string | undefined,
  target: string | undefined,
  targetMode: string | undefined,
  contentType: string | undefined,
  resolveResourceUrl:
    | ((partPath: string, contentType?: string) => string | undefined)
    | undefined
): string | undefined {
  const internalTarget =
    resolvedTarget ?? (targetMode === "External" ? undefined : target);
  return (
    externalImageUrl(targetMode, target) ??
    (internalTarget
      ? resolveResourceUrl?.(internalTarget, contentType)
      : undefined)
  );
}
