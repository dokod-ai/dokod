export interface DrawingMlGeometryPointSource {
  x?: string;
  y?: string;
}

export interface DrawingMlGeometryPathCommandSource {
  command?: string;
  heightRadius?: string;
  points?: DrawingMlGeometryPointSource[];
  startAngle?: string;
  swingAngle?: string;
  widthRadius?: string;
}

export interface DrawingMlGeometryPathSource {
  commands?: DrawingMlGeometryPathCommandSource[];
  extrusionOk?: string;
  fill?: string;
  height?: string;
  stroke?: string;
  width?: string;
}

export interface DrawingMlGeometryRect {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface DrawingMlGeometryViewBox {
  height: number;
  width: number;
}

export interface DrawingMlSvgPath {
  d: string;
  fill: boolean;
  stroke: boolean;
}

function geometryNumber(
  value: string | number | undefined
): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (!value?.trim()) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function commandPoint(
  command: DrawingMlGeometryPathCommandSource,
  index: number
): DrawingMlGeometryPointSource | undefined {
  return command.points?.[index];
}

function pathPoint(
  point: DrawingMlGeometryPointSource | undefined,
  viewBox: DrawingMlGeometryViewBox | undefined,
  target: DrawingMlGeometryRect | undefined
): [number, number] | undefined {
  const x = geometryNumber(point?.x);
  const y = geometryNumber(point?.y);
  if (x === undefined || y === undefined) {
    return undefined;
  }
  if (!viewBox || !target || viewBox.width <= 0 || viewBox.height <= 0) {
    return [x, y];
  }
  return [
    target.x + (x / viewBox.width) * target.width,
    target.y + (y / viewBox.height) * target.height
  ];
}

function pathPointPair(
  point: DrawingMlGeometryPointSource | undefined,
  viewBox: DrawingMlGeometryViewBox | undefined,
  target: DrawingMlGeometryRect | undefined
): string | undefined {
  const pair = pathPoint(point, viewBox, target);
  return pair ? `${pair[0]} ${pair[1]}` : undefined;
}

function commandSvgD(
  command: DrawingMlGeometryPathCommandSource,
  viewBox: DrawingMlGeometryViewBox | undefined,
  target: DrawingMlGeometryRect | undefined
): string {
  switch (command.command) {
    case "moveTo": {
      const point = pathPointPair(commandPoint(command, 0), viewBox, target);
      return point ? `M ${point}` : "";
    }
    case "lnTo": {
      const point = pathPointPair(commandPoint(command, 0), viewBox, target);
      return point ? `L ${point}` : "";
    }
    case "quadBezTo": {
      const control = pathPointPair(commandPoint(command, 0), viewBox, target);
      const end = pathPointPair(commandPoint(command, 1), viewBox, target);
      return control && end ? `Q ${control} ${end}` : "";
    }
    case "cubicBezTo": {
      const control1 = pathPointPair(commandPoint(command, 0), viewBox, target);
      const control2 = pathPointPair(commandPoint(command, 1), viewBox, target);
      const end = pathPointPair(commandPoint(command, 2), viewBox, target);
      return control1 && control2 && end
        ? `C ${control1} ${control2} ${end}`
        : "";
    }
    case "close":
      return "Z";
    default:
      return "";
  }
}

function pathAllowsFill(path: DrawingMlGeometryPathSource): boolean {
  const fill = path.fill?.trim();
  return fill !== "none" && fill !== "false" && fill !== "0";
}

function pathAllowsStroke(path: DrawingMlGeometryPathSource): boolean {
  const stroke = path.stroke?.trim();
  return stroke !== "false" && stroke !== "0";
}

function inferViewBoxFromPoints(
  paths: DrawingMlGeometryPathSource[]
): DrawingMlGeometryViewBox | undefined {
  const points = paths
    .flatMap((path) => path.commands ?? [])
    .flatMap((command) => command.points ?? []);
  const xs = points.flatMap((point) => {
    const value = geometryNumber(point.x);
    return value === undefined ? [] : [value];
  });
  const ys = points.flatMap((point) => {
    const value = geometryNumber(point.y);
    return value === undefined ? [] : [value];
  });
  const width = Math.max(0, ...xs);
  const height = Math.max(0, ...ys);
  return width > 0 && height > 0 ? { height, width } : undefined;
}

export function drawingMlCustomGeometryViewBox(
  paths: DrawingMlGeometryPathSource[] | undefined
): DrawingMlGeometryViewBox | undefined {
  if (!paths?.length) {
    return undefined;
  }
  const pathWithWidth = paths.find(
    (path) => geometryNumber(path.width) !== undefined
  );
  const pathWithHeight = paths.find(
    (path) => geometryNumber(path.height) !== undefined
  );
  const width = geometryNumber(pathWithWidth?.width);
  const height = geometryNumber(pathWithHeight?.height);
  return width !== undefined && height !== undefined && width > 0 && height > 0
    ? { height, width }
    : inferViewBoxFromPoints(paths);
}

export function drawingMlCustomGeometrySvgPath(
  path: DrawingMlGeometryPathSource,
  options: {
    target?: DrawingMlGeometryRect;
    viewBox?: DrawingMlGeometryViewBox;
  } = {}
): string {
  return (path.commands ?? [])
    .map((command) => commandSvgD(command, options.viewBox, options.target))
    .filter(Boolean)
    .join(" ");
}

export function drawingMlCustomGeometrySvgPaths(
  paths: DrawingMlGeometryPathSource[] | undefined,
  options: {
    target?: DrawingMlGeometryRect;
    viewBox?: DrawingMlGeometryViewBox;
  } = {}
): DrawingMlSvgPath[] {
  const viewBox = options.viewBox ?? drawingMlCustomGeometryViewBox(paths);
  return (paths ?? []).flatMap((path) => {
    const d = drawingMlCustomGeometrySvgPath(path, {
      target: options.target,
      viewBox
    });
    return d
      ? [{ d, fill: pathAllowsFill(path), stroke: pathAllowsStroke(path) }]
      : [];
  });
}

export function drawingMlDrawCustomGeometryPath(
  ctx: CanvasRenderingContext2D,
  paths: DrawingMlGeometryPathSource[] | undefined,
  rect: DrawingMlGeometryRect,
  mode: "all" | "fill" | "stroke" = "all"
): boolean {
  const viewBox = drawingMlCustomGeometryViewBox(paths);
  if (!paths?.length || !viewBox) {
    return false;
  }

  let hasPath = false;
  for (const path of paths) {
    if (
      (mode === "fill" && !pathAllowsFill(path)) ||
      (mode === "stroke" && !pathAllowsStroke(path))
    ) {
      continue;
    }
    for (const command of path.commands ?? []) {
      switch (command.command) {
        case "moveTo": {
          const point = pathPoint(commandPoint(command, 0), viewBox, rect);
          if (point) {
            ctx.moveTo(point[0], point[1]);
            hasPath = true;
          }
          break;
        }
        case "lnTo": {
          const point = pathPoint(commandPoint(command, 0), viewBox, rect);
          if (point) {
            ctx.lineTo(point[0], point[1]);
            hasPath = true;
          }
          break;
        }
        case "quadBezTo": {
          const control = pathPoint(commandPoint(command, 0), viewBox, rect);
          const end = pathPoint(commandPoint(command, 1), viewBox, rect);
          if (control && end) {
            ctx.quadraticCurveTo(control[0], control[1], end[0], end[1]);
            hasPath = true;
          }
          break;
        }
        case "cubicBezTo": {
          const control1 = pathPoint(commandPoint(command, 0), viewBox, rect);
          const control2 = pathPoint(commandPoint(command, 1), viewBox, rect);
          const end = pathPoint(commandPoint(command, 2), viewBox, rect);
          if (control1 && control2 && end) {
            ctx.bezierCurveTo(
              control1[0],
              control1[1],
              control2[0],
              control2[1],
              end[0],
              end[1]
            );
            hasPath = true;
          }
          break;
        }
        case "close":
          ctx.closePath();
          break;
        default:
          break;
      }
    }
  }

  return hasPath;
}
