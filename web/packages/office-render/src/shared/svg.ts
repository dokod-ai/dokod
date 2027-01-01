export function svgColor(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  if (!normalized) {
    return undefined;
  }
  if (/^[0-9a-f]{6}$/iu.test(normalized)) {
    return `#${normalized}`;
  }
  return normalized;
}

export function svgNumber(value: string | undefined): number | undefined {
  if (!value?.trim()) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function svgOpacity(value: string | undefined): number | undefined {
  const parsed = svgNumber(value);
  return parsed === undefined
    ? undefined
    : Math.max(0, Math.min(1, parsed / 100000));
}

export function svgLineWidth(value: string | undefined): number | undefined {
  const parsed = svgNumber(value);
  return parsed === undefined ? undefined : Math.max(1, parsed / 9525);
}

export function svgDashArray(values: number[] | undefined): string | undefined {
  return values?.length ? values.join(" ") : undefined;
}

export function safeSvgId(value: string | undefined): string {
  return (value || "shape").replace(/[^a-z0-9_-]+/giu, "-");
}
