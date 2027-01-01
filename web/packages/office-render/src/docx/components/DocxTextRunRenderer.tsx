import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import type { DocxRenderTextStyle } from "../model";
import { textRunStyle } from "../styles/to-css";

export function scaledTextRunOuterStyle(
  widthPx: number | undefined
): CSSProperties {
  return {
    display: "inline-block",
    overflow: "visible",
    verticalAlign: "baseline",
    whiteSpace: "pre",
    width: widthPx === undefined ? undefined : `${Number(widthPx.toFixed(4))}px`
  };
}

export function scaledTextRunInnerStyle(
  style: CSSProperties,
  scaleX: number,
  characterSpacingPx?: number
): CSSProperties {
  const scaledLetterSpacing =
    characterSpacingPx !== undefined &&
    Number.isFinite(characterSpacingPx) &&
    Number.isFinite(scaleX) &&
    scaleX > 0
      ? `${Number((characterSpacingPx / scaleX).toFixed(4))}px`
      : undefined;

  return {
    ...style,
    display: "inline-block",
    ...(scaledLetterSpacing === undefined
      ? {}
      : { letterSpacing: scaledLetterSpacing }),
    transform: `scaleX(${Number(scaleX.toFixed(4))})`,
    transformOrigin: "left center",
    whiteSpace: "pre"
  };
}

export function scaledTextRunMeasuredWidthPx(
  layoutWidthPx: number,
  scaleX: number
): number {
  return layoutWidthPx * scaleX;
}

export function measuredTextRunRenderedWidthPx(
  element: Pick<HTMLElement, "getBoundingClientRect" | "offsetWidth"> | null,
  scaleX: number
): number | undefined {
  if (element === null) {
    return undefined;
  }

  const rectWidth = element.getBoundingClientRect().width;
  if (Number.isFinite(rectWidth) && rectWidth > 0) {
    return rectWidth;
  }

  return element.offsetWidth > 0
    ? scaledTextRunMeasuredWidthPx(element.offsetWidth, scaleX)
    : undefined;
}

export function shouldScaleTextRun(
  text: string,
  style: DocxRenderTextStyle
): boolean {
  return Boolean(
    text.length > 0 &&
    style.hidden !== true &&
    style.fontScaleX !== undefined &&
    Number.isFinite(style.fontScaleX) &&
    style.fontScaleX > 0 &&
    Math.abs(style.fontScaleX - 1) > 0.001
  );
}

export function scaledTextRunSegments(text: string): string[] {
  return text
    .split(/(\s+|[./@:_-])/u)
    .filter((segment) => segment.length > 0)
    .flatMap((segment) => {
      if (/^(\s+|[./@:_-])$/u.test(segment)) {
        return [segment];
      }

      const characters = Array.from(segment);
      if (characters.length <= 16) {
        return [segment];
      }

      const chunks: string[] = [];
      for (let offset = 0; offset < characters.length; offset += 8) {
        chunks.push(characters.slice(offset, offset + 8).join(""));
      }
      return chunks;
    });
}

interface DocxTextRunRendererProps {
  metadataProps?: Record<string, string | undefined>;
  scaleMode?: "measured" | "nativeFlow";
  style: DocxRenderTextStyle;
  text: string;
}

interface ScaledTextRunSegmentProps {
  metadataProps?: Record<string, string | undefined>;
  style: DocxRenderTextStyle;
  text: string;
}

function ScaledTextRunSegment({
  metadataProps,
  style,
  text
}: ScaledTextRunSegmentProps) {
  const css = textRunStyle(text, style);
  const scaleX = style.fontScaleX;
  const innerRef = useRef<HTMLSpanElement | null>(null);
  const [scaledWidthPx, setScaledWidthPx] = useState<number | undefined>(
    undefined
  );

  useLayoutEffect(() => {
    if (!shouldScaleTextRun(text, style) || scaleX === undefined) {
      setScaledWidthPx(undefined);
      return;
    }

    const updateWidth = () => {
      const renderedWidth = measuredTextRunRenderedWidthPx(
        innerRef.current,
        scaleX
      );
      setScaledWidthPx(
        renderedWidth === undefined || renderedWidth <= 0
          ? undefined
          : renderedWidth
      );
    };

    updateWidth();
    void document.fonts?.ready.then(updateWidth);
  }, [scaleX, style, text]);

  if (!shouldScaleTextRun(text, style) || scaleX === undefined) {
    return (
      <span style={css} {...metadataProps}>
        {text}
      </span>
    );
  }

  return (
    <span style={scaledTextRunOuterStyle(scaledWidthPx)} {...metadataProps}>
      <span
        ref={innerRef}
        style={scaledTextRunInnerStyle(css, scaleX, style.characterSpacingPx)}
      >
        {text}
      </span>
    </span>
  );
}

export function nativeFlowTextRunStyle(
  _text: string,
  style: DocxRenderTextStyle
): CSSProperties {
  return textRunStyle(_text, style);
}

export function DocxTextRunRenderer({
  metadataProps,
  scaleMode = "measured",
  style,
  text
}: DocxTextRunRendererProps) {
  if (scaleMode === "nativeFlow") {
    return (
      <span style={nativeFlowTextRunStyle(text, style)} {...metadataProps}>
        {text}
      </span>
    );
  }

  if (!shouldScaleTextRun(text, style)) {
    return (
      <span style={textRunStyle(text, style)} {...metadataProps}>
        {text}
      </span>
    );
  }

  const segments = scaledTextRunSegments(text);
  if (segments.length === 1) {
    return (
      <ScaledTextRunSegment
        metadataProps={metadataProps}
        style={style}
        text={text}
      />
    );
  }
  let segmentOffset = 0;
  const keyedSegments = segments.map((segment) => {
    const key = `${segmentOffset}-${segment}`;
    segmentOffset += segment.length;
    return { key, segment };
  });

  return (
    <span {...metadataProps}>
      {keyedSegments.map(({ key, segment }) =>
        shouldScaleTextRun(segment, style) ? (
          <ScaledTextRunSegment key={key} style={style} text={segment} />
        ) : (
          <span key={key} style={textRunStyle(segment, style)}>
            {segment}
          </span>
        )
      )}
    </span>
  );
}
