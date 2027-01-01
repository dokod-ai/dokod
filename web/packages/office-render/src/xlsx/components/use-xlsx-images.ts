import { useEffect, useState } from "react";
import type {
  SpreadsheetRenderImageObject,
  SpreadsheetRenderShapeObject,
  SpreadsheetRenderSheet
} from "../model";
import type { XlsxCanvasImages } from "../render/draw-extras";

export function useXlsxImages(sheet: SpreadsheetRenderSheet): XlsxCanvasImages {
  const [images, setImages] = useState<XlsxCanvasImages>({});

  useEffect(() => {
    let cancelled = false;
    const imageObjects = sheet.objects.filter(
      (object): object is SpreadsheetRenderImageObject =>
        object.kind === "image" && Boolean(object.src)
    );
    const imageFillShapes = sheet.objects.filter(
      (object): object is SpreadsheetRenderShapeObject =>
        object.kind === "shape" && Boolean(object.fillImageSrc)
    );
    const imageEntries = [
      ...imageObjects.map((object) => ({
        id: object.id,
        src: object.src ?? ""
      })),
      ...imageFillShapes.map((object) => ({
        id: object.id,
        src: object.fillImageSrc ?? ""
      }))
    ];
    if (imageEntries.length === 0) {
      setImages({});
      return;
    }

    const nextImages: XlsxCanvasImages = {};
    let remaining = imageEntries.length;
    for (const object of imageEntries) {
      const image = new Image();
      image.onload = () => {
        nextImages[object.id] = image;
        remaining -= 1;
        if (!cancelled && remaining === 0) {
          setImages(nextImages);
        }
      };
      image.onerror = () => {
        remaining -= 1;
        if (!cancelled && remaining === 0) {
          setImages(nextImages);
        }
      };
      image.src = object.src;
    }

    return () => {
      cancelled = true;
    };
  }, [sheet]);

  return images;
}
