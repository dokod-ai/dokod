import {
  drawingMlPresetGeometrySvgPath,
  drawingMlSupportsSvgPresetGeometry
} from "../shared/drawingml-preset-geometry";

export function supportsSvgPresetGeometry(preset: string | undefined): boolean {
  return drawingMlSupportsSvgPresetGeometry(preset);
}

export function presetGeometryPathD(
  preset: string | undefined,
  width: number,
  height: number
): string | undefined {
  return drawingMlPresetGeometrySvgPath(preset, width, height);
}
