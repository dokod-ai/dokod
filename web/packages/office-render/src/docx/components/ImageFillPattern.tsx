import type { DrawingMlVisualImageCrop } from "../../shared/drawingml-visual";

interface ImageFillPatternProps {
  crop?: DrawingMlVisualImageCrop;
  id: string;
  src: string;
}

export function ImageFillPattern({ crop, id, src }: ImageFillPatternProps) {
  const placement = crop
    ? {
        height: 1 / crop.visibleHeight,
        preserveAspectRatio: "none",
        width: 1 / crop.visibleWidth,
        x: -crop.left / crop.visibleWidth,
        y: -crop.top / crop.visibleHeight
      }
    : { height: 1, preserveAspectRatio: "none", width: 1, x: 0, y: 0 };

  return (
    <pattern
      data-tsh-docx-fill="image"
      height="1"
      id={id}
      patternContentUnits="objectBoundingBox"
      width="1"
    >
      <image
        height={placement.height}
        href={src}
        preserveAspectRatio={placement.preserveAspectRatio}
        width={placement.width}
        x={placement.x}
        y={placement.y}
      />
    </pattern>
  );
}
