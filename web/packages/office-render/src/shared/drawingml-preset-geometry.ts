export interface DrawingMlPresetGeometryRect {
  height: number;
  width: number;
  x: number;
  y: number;
}

type NormalizedPoint = [number, number];
type CornerMode = "round" | "snip" | "square";

const PRESET_POLYGONS: Record<string, NormalizedPoint[]> = {
  bevel: [
    [0.18, 0],
    [1, 0],
    [1, 0.82],
    [0.82, 1],
    [0, 1],
    [0, 0.18]
  ],
  chevron: [
    [0, 0],
    [0.72, 0],
    [1, 0.5],
    [0.72, 1],
    [0, 1],
    [0.28, 0.5]
  ],
  cube: [
    [0.22, 0],
    [1, 0],
    [1, 0.78],
    [0.78, 1],
    [0, 1],
    [0, 0.22]
  ],
  diamond: [
    [0.5, 0],
    [1, 0.5],
    [0.5, 1],
    [0, 0.5]
  ],
  downArrow: [
    [0.25, 0],
    [0.75, 0],
    [0.75, 0.62],
    [1, 0.62],
    [0.5, 1],
    [0, 0.62],
    [0.25, 0.62]
  ],
  flowChartCollate: [
    [0, 0],
    [1, 0],
    [0.5, 0.5],
    [1, 1],
    [0, 1],
    [0.5, 0.5]
  ],
  flowChartCard: [
    [0.18, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0, 0.18]
  ],
  flowChartExtract: [
    [0.5, 0],
    [1, 1],
    [0, 1]
  ],
  flowChartManualInput: [
    [0, 0.18],
    [1, 0],
    [1, 1],
    [0, 1]
  ],
  flowChartManualOperation: [
    [0, 0],
    [1, 0],
    [0.78, 1],
    [0.22, 1]
  ],
  flowChartMerge: [
    [0, 0],
    [1, 0],
    [0.5, 1]
  ],
  flowChartOffpageConnector: [
    [0, 0],
    [1, 0],
    [1, 0.72],
    [0.5, 1],
    [0, 0.72]
  ],
  flowChartOfflineStorage: [
    [0, 0],
    [1, 0],
    [0.84, 1],
    [0.16, 1]
  ],
  flowChartPunchedCard: [
    [0.16, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0, 0.22],
    [0.16, 0.22]
  ],
  flowChartSort: [
    [0.5, 0],
    [1, 0.5],
    [0.5, 1],
    [0, 0.5]
  ],
  hexagon: [
    [0.25, 0],
    [0.75, 0],
    [1, 0.5],
    [0.75, 1],
    [0.25, 1],
    [0, 0.5]
  ],
  homePlate: [
    [0, 0],
    [0.75, 0],
    [1, 0.5],
    [0.75, 1],
    [0, 1]
  ],
  leftArrow: [
    [1, 0.25],
    [0.32, 0.25],
    [0.32, 0],
    [0, 0.5],
    [0.32, 1],
    [0.32, 0.75],
    [1, 0.75]
  ],
  leftArrowCallout: [
    [0, 0.5],
    [0.28, 0],
    [0.28, 0.24],
    [1, 0.24],
    [1, 0.76],
    [0.28, 0.76],
    [0.28, 1]
  ],
  leftRightArrow: [
    [0, 0.5],
    [0.22, 0],
    [0.22, 0.3],
    [0.78, 0.3],
    [0.78, 0],
    [1, 0.5],
    [0.78, 1],
    [0.78, 0.7],
    [0.22, 0.7],
    [0.22, 1]
  ],
  leftRightArrowCallout: [
    [0, 0.5],
    [0.18, 0],
    [0.18, 0.24],
    [0.82, 0.24],
    [0.82, 0],
    [1, 0.5],
    [0.82, 1],
    [0.82, 0.76],
    [0.18, 0.76],
    [0.18, 1]
  ],
  leftRightUpArrow: [
    [0.5, 0],
    [0.72, 0.24],
    [0.6, 0.24],
    [0.6, 0.48],
    [0.78, 0.48],
    [0.78, 0.34],
    [1, 0.6],
    [0.78, 0.86],
    [0.78, 0.72],
    [0.22, 0.72],
    [0.22, 0.86],
    [0, 0.6],
    [0.22, 0.34],
    [0.22, 0.48],
    [0.4, 0.48],
    [0.4, 0.24],
    [0.28, 0.24]
  ],
  downArrowCallout: [
    [0.24, 0],
    [0.76, 0],
    [0.76, 0.72],
    [1, 0.72],
    [0.5, 1],
    [0, 0.72],
    [0.24, 0.72]
  ],
  lightningBolt: [
    [0.58, 0],
    [0.18, 0.54],
    [0.48, 0.54],
    [0.34, 1],
    [0.82, 0.38],
    [0.52, 0.38]
  ],
  mathMultiply: [
    [0.18, 0],
    [0.5, 0.32],
    [0.82, 0],
    [1, 0.18],
    [0.68, 0.5],
    [1, 0.82],
    [0.82, 1],
    [0.5, 0.68],
    [0.18, 1],
    [0, 0.82],
    [0.32, 0.5],
    [0, 0.18]
  ],
  nonIsoscelesTrapezoid: [
    [0.08, 0],
    [0.82, 0],
    [1, 1],
    [0.28, 1]
  ],
  octagon: [
    [0.3, 0],
    [0.7, 0],
    [1, 0.3],
    [1, 0.7],
    [0.7, 1],
    [0.3, 1],
    [0, 0.7],
    [0, 0.3]
  ],
  parallelogram: [
    [0.22, 0],
    [1, 0],
    [0.78, 1],
    [0, 1]
  ],
  pentagon: [
    [0.5, 0],
    [1, 0.38],
    [0.8, 1],
    [0.2, 1],
    [0, 0.38]
  ],
  plus: [
    [0.38, 0],
    [0.62, 0],
    [0.62, 0.38],
    [1, 0.38],
    [1, 0.62],
    [0.62, 0.62],
    [0.62, 1],
    [0.38, 1],
    [0.38, 0.62],
    [0, 0.62],
    [0, 0.38],
    [0.38, 0.38]
  ],
  notchedRightArrow: [
    [0, 0.22],
    [0.66, 0.22],
    [0.66, 0],
    [1, 0.5],
    [0.66, 1],
    [0.66, 0.78],
    [0, 0.78],
    [0.18, 0.5]
  ],
  quadArrow: [
    [0.5, 0],
    [0.68, 0.2],
    [0.58, 0.2],
    [0.58, 0.42],
    [0.8, 0.42],
    [0.8, 0.32],
    [1, 0.5],
    [0.8, 0.68],
    [0.8, 0.58],
    [0.58, 0.58],
    [0.58, 0.8],
    [0.68, 0.8],
    [0.5, 1],
    [0.32, 0.8],
    [0.42, 0.8],
    [0.42, 0.58],
    [0.2, 0.58],
    [0.2, 0.68],
    [0, 0.5],
    [0.2, 0.32],
    [0.2, 0.42],
    [0.42, 0.42],
    [0.42, 0.2],
    [0.32, 0.2]
  ],
  quadArrowCallout: [
    [0.5, 0],
    [0.68, 0.18],
    [0.58, 0.18],
    [0.58, 0.42],
    [0.82, 0.42],
    [0.82, 0.32],
    [1, 0.5],
    [0.82, 0.68],
    [0.82, 0.58],
    [0.58, 0.58],
    [0.58, 0.82],
    [0.68, 0.82],
    [0.5, 1],
    [0.32, 0.82],
    [0.42, 0.82],
    [0.42, 0.58],
    [0.18, 0.58],
    [0.18, 0.68],
    [0, 0.5],
    [0.18, 0.32],
    [0.18, 0.42],
    [0.42, 0.42],
    [0.42, 0.18],
    [0.32, 0.18]
  ],
  rightArrow: [
    [0, 0.25],
    [0.68, 0.25],
    [0.68, 0],
    [1, 0.5],
    [0.68, 1],
    [0.68, 0.75],
    [0, 0.75]
  ],
  rightArrowCallout: [
    [0, 0.24],
    [0.72, 0.24],
    [0.72, 0],
    [1, 0.5],
    [0.72, 1],
    [0.72, 0.76],
    [0, 0.76]
  ],
  rtTriangle: [
    [0, 0],
    [1, 1],
    [0, 1]
  ],
  trapezoid: [
    [0.2, 0],
    [0.8, 0],
    [1, 1],
    [0, 1]
  ],
  triangle: [
    [0.5, 0],
    [1, 1],
    [0, 1]
  ],
  upArrow: [
    [0.25, 1],
    [0.75, 1],
    [0.75, 0.38],
    [1, 0.38],
    [0.5, 0],
    [0, 0.38],
    [0.25, 0.38]
  ],
  upArrowCallout: [
    [0.5, 0],
    [1, 0.28],
    [0.76, 0.28],
    [0.76, 1],
    [0.24, 1],
    [0.24, 0.28],
    [0, 0.28]
  ],
  upDownArrow: [
    [0.5, 0],
    [1, 0.22],
    [0.7, 0.22],
    [0.7, 0.78],
    [1, 0.78],
    [0.5, 1],
    [0, 0.78],
    [0.3, 0.78],
    [0.3, 0.22],
    [0, 0.22]
  ],
  upDownArrowCallout: [
    [0.5, 0],
    [1, 0.18],
    [0.76, 0.18],
    [0.76, 0.82],
    [1, 0.82],
    [0.5, 1],
    [0, 0.82],
    [0.24, 0.82],
    [0.24, 0.18],
    [0, 0.18]
  ]
};

const PRESET_ALIASES: Record<string, string> = {
  flowChartAlternateProcess: "roundRect",
  flowChartData: "parallelogram",
  flowChartDecision: "diamond",
  flowChartDirectAccessStorage: "can",
  flowChartMagneticDisk: "can",
  flowChartInputOutput: "parallelogram",
  flowChartPreparation: "hexagon",
  flowChartProcess: "rect",
  flowChartTerminator: "roundRect",
  mathPlus: "plus"
};

/** Parts of a shape's width or height that its text leaves free: top, right, bottom, left. */
const PRESET_TEXT_INSETS: Record<string, [number, number, number, number]> = {
  chevron: [0, 0.28, 0, 0.28],
  cloud: [0.151, 0.209, 0.197, 0.138],
  cloudCallout: [0.151, 0.209, 0.197, 0.138],
  diamond: [0.25, 0.25, 0.25, 0.25],
  downArrow: [0, 0.25, 0.19, 0.25],
  ellipse: [0.146, 0.146, 0.146, 0.146],
  flowChartConnector: [0.146, 0.146, 0.146, 0.146],
  homePlate: [0, 0.125, 0, 0],
  leftArrow: [0.25, 0, 0.25, 0.16],
  rightArrow: [0.25, 0.16, 0.25, 0],
  triangle: [0.5, 0.25, 0, 0.25],
  upArrow: [0.19, 0.25, 0, 0.25]
};

function normalizedPreset(preset: string | undefined): string | undefined {
  return preset ? (PRESET_ALIASES[preset] ?? preset) : undefined;
}

export function drawingMlPresetTextInsets(
  preset: string | undefined
): [number, number, number, number] {
  return PRESET_TEXT_INSETS[normalizedPreset(preset) ?? ""] ?? [0, 0, 0, 0];
}

function pointsPath(points: Array<[number, number]>): string {
  const [first, ...rest] = points;
  if (!first) {
    return "";
  }
  return [
    `M ${first[0]} ${first[1]}`,
    ...rest.map(([x, y]) => `L ${x} ${y}`),
    "Z"
  ].join(" ");
}

function scaledPoints(
  points: NormalizedPoint[],
  width: number,
  height: number
): Array<[number, number]> {
  return points.map(([x, y]) => [x * width, y * height]);
}

function starPoints(pointCount: number, innerRadius = 0.21): NormalizedPoint[] {
  return Array.from({ length: pointCount * 2 }, (_, index) => {
    const radius = index % 2 === 0 ? 0.5 : innerRadius;
    const angle = -Math.PI / 2 + (index * Math.PI) / pointCount;
    return [0.5 + Math.cos(angle) * radius, 0.5 + Math.sin(angle) * radius];
  });
}

function regularPolygonPoints(sideCount: number): NormalizedPoint[] {
  return Array.from({ length: sideCount }, (_, index) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * index) / sideCount;
    return [0.5 + Math.cos(angle) * 0.5, 0.5 + Math.sin(angle) * 0.5];
  });
}

function starPointCount(preset: string): number | undefined {
  if (preset === "irregularSeal1") {
    return 16;
  }
  if (preset === "irregularSeal2") {
    return 24;
  }
  const match = /^star(\d+)$/u.exec(preset);
  return match?.[1] ? Number.parseInt(match[1], 10) : undefined;
}

function roundedRectSvgPath(
  width: number,
  height: number,
  radius = Math.min(width, height) * 0.18
): string {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  return `M ${r} 0 H ${width - r} Q ${width} 0 ${width} ${r} V ${height - r} Q ${width} ${height} ${width - r} ${height} H ${r} Q 0 ${height} 0 ${height - r} V ${r} Q 0 0 ${r} 0 Z`;
}

function ellipseSvgPath(width: number, height: number): string {
  const rx = width / 2;
  const ry = height / 2;
  return `M 0 ${ry} A ${rx} ${ry} 0 1 0 ${width} ${ry} A ${rx} ${ry} 0 1 0 0 ${ry} Z`;
}

function rectSvgPath(width: number, height: number): string {
  return `M 0 0 H ${width} V ${height} H 0 Z`;
}

function donutSvgPath(width: number, height: number): string {
  const rx = width / 2;
  const ry = height / 2;
  const thickness = Math.min(width, height) * 0.25;
  const innerRx = Math.max(0, rx - thickness);
  const innerRy = Math.max(0, ry - thickness);
  return [
    ellipseSvgPath(width, height),
    `M ${rx - innerRx} ${ry}`,
    `A ${innerRx} ${innerRy} 0 1 1 ${rx + innerRx} ${ry}`,
    `A ${innerRx} ${innerRy} 0 1 1 ${rx - innerRx} ${ry}`,
    "Z"
  ].join(" ");
}

function frameSvgPath(width: number, height: number): string {
  const inset = Math.min(width, height) * 0.125;
  return [
    rectSvgPath(width, height),
    `M ${inset} ${inset} V ${height - inset} H ${width - inset} V ${inset} Z`
  ].join(" ");
}

function noSmokingSvgPath(width: number, height: number): string {
  return [
    donutSvgPath(width, height),
    `M ${width * 0.22} ${height * 0.82}`,
    `L ${width * 0.82} ${height * 0.22}`,
    `L ${width * 0.9} ${height * 0.3}`,
    `L ${width * 0.3} ${height * 0.9}`,
    "Z"
  ].join(" ");
}

function canSvgPath(width: number, height: number): string {
  return [
    `M 0 ${height * 0.18}`,
    `C 0 0 ${width} 0 ${width} ${height * 0.18}`,
    `V ${height * 0.82}`,
    `C ${width} ${height} 0 ${height} 0 ${height * 0.82}`,
    "Z",
    `M 0 ${height * 0.18}`,
    `C 0 ${height * 0.36} ${width} ${height * 0.36} ${width} ${height * 0.18}`
  ].join(" ");
}

function internalStorageDecorationSvgPath(
  width: number,
  height: number
): string {
  return [`M ${width / 8} 0 V ${height}`, `M 0 ${height / 8} H ${width}`].join(
    " "
  );
}

function predefinedProcessDecorationSvgPath(
  width: number,
  height: number
): string {
  return [
    `M ${width / 8} 0 V ${height}`,
    `M ${(width * 7) / 8} 0 V ${height}`
  ].join(" ");
}

export function drawingMlPresetGeometryDecorationSvgPath(
  preset: string | undefined,
  width: number,
  height: number
): string | undefined {
  switch (normalizedPreset(preset)) {
    case "flowChartInternalStorage":
      return internalStorageDecorationSvgPath(width, height);
    case "flowChartPredefinedProcess":
      return predefinedProcessDecorationSvgPath(width, height);
    default:
      return undefined;
  }
}

function documentSvgPathAt(
  x: number,
  y: number,
  width: number,
  height: number
): string {
  return [
    `M ${x} ${y}`,
    `H ${x + width}`,
    `V ${y + height * 0.82}`,
    `C ${x + width * 0.76} ${y + height * 0.96} ${x + width * 0.58} ${y + height * 0.7} ${x + width * 0.36} ${y + height * 0.86}`,
    `C ${x + width * 0.18} ${y + height} ${x + width * 0.08} ${y + height * 0.9} ${x} ${y + height * 0.96}`,
    "Z"
  ].join(" ");
}

function multidocumentSvgPath(width: number, height: number): string {
  return [
    documentSvgPathAt(width * 0.18, 0, width * 0.82, height * 0.72),
    documentSvgPathAt(width * 0.09, height * 0.14, width * 0.82, height * 0.72),
    documentSvgPathAt(0, height * 0.28, width * 0.82, height * 0.72)
  ].join(" ");
}

function punchedTapeSvgPath(width: number, height: number): string {
  return [
    `M 0 ${height * 0.18}`,
    `C ${width * 0.2} ${-height * 0.02} ${width * 0.34} ${height * 0.38} ${width * 0.5} ${height * 0.18}`,
    `C ${width * 0.66} ${-height * 0.02} ${width * 0.8} ${height * 0.38} ${width} ${height * 0.18}`,
    `V ${height * 0.82}`,
    `C ${width * 0.8} ${height * 1.02} ${width * 0.66} ${height * 0.62} ${width * 0.5} ${height * 0.82}`,
    `C ${width * 0.34} ${height * 1.02} ${width * 0.2} ${height * 0.62} 0 ${height * 0.82}`,
    "Z"
  ].join(" ");
}

function storedDataSvgPath(width: number, height: number): string {
  return [
    `M ${width * 0.16} 0 H ${width}`,
    `C ${width * 0.78} ${height * 0.14} ${width * 0.78} ${height * 0.86} ${width} ${height}`,
    `H ${width * 0.16}`,
    `C ${-width * 0.05} ${height * 0.86} ${-width * 0.05} ${height * 0.14} ${width * 0.16} 0`,
    "Z"
  ].join(" ");
}

function delaySvgPath(width: number, height: number): string {
  return [
    `M 0 0 H ${width / 2}`,
    `A ${width / 2} ${height / 2} 0 0 1 ${width / 2} ${height}`,
    `H 0 Z`
  ].join(" ");
}

function displaySvgPath(width: number, height: number): string {
  return [
    `M ${width * 0.16} 0`,
    `H ${width * 0.84}`,
    `C ${width} 0 ${width} ${height} ${width * 0.84} ${height}`,
    `H ${width * 0.16}`,
    `L 0 ${height / 2}`,
    "Z"
  ].join(" ");
}

function heartSvgPath(width: number, height: number): string {
  return [
    `M ${width / 2} ${height * 0.9}`,
    `C ${width * 0.12} ${height * 0.62} 0 ${height * 0.38} ${width * 0.06} ${height * 0.2}`,
    `C ${width * 0.14} ${-height * 0.04} ${width * 0.42} ${height * 0.02} ${width / 2} ${height * 0.25}`,
    `C ${width * 0.58} ${height * 0.02} ${width * 0.86} ${-height * 0.04} ${width * 0.94} ${height * 0.2}`,
    `C ${width} ${height * 0.38} ${width * 0.88} ${height * 0.62} ${width / 2} ${height * 0.9}`,
    "Z"
  ].join(" ");
}

function smileyFaceSvgPath(width: number, height: number): string {
  const eyeRx = width * 0.055;
  const eyeRy = height * 0.075;
  return [
    ellipseSvgPath(width, height),
    `M ${width * 0.34 - eyeRx} ${height * 0.36}`,
    `A ${eyeRx} ${eyeRy} 0 1 0 ${width * 0.34 + eyeRx} ${height * 0.36}`,
    `A ${eyeRx} ${eyeRy} 0 1 0 ${width * 0.34 - eyeRx} ${height * 0.36}`,
    `M ${width * 0.66 - eyeRx} ${height * 0.36}`,
    `A ${eyeRx} ${eyeRy} 0 1 0 ${width * 0.66 + eyeRx} ${height * 0.36}`,
    `A ${eyeRx} ${eyeRy} 0 1 0 ${width * 0.66 - eyeRx} ${height * 0.36}`,
    `M ${width * 0.28} ${height * 0.62}`,
    `C ${width * 0.38} ${height * 0.82} ${width * 0.62} ${height * 0.82} ${width * 0.72} ${height * 0.62}`,
    `L ${width * 0.66} ${height * 0.62}`,
    `C ${width * 0.58} ${height * 0.72} ${width * 0.42} ${height * 0.72} ${width * 0.34} ${height * 0.62}`,
    "Z"
  ].join(" ");
}

function stripedRightArrowSvgPath(width: number, height: number): string {
  return [
    pointsPath(
      scaledPoints(
        [
          [0.24, 0.24],
          [0.68, 0.24],
          [0.68, 0],
          [1, 0.5],
          [0.68, 1],
          [0.68, 0.76],
          [0.24, 0.76]
        ],
        width,
        height
      )
    ),
    `M ${width * 0.04} ${height * 0.24} H ${width * 0.14} V ${height * 0.76} H ${width * 0.04} Z`,
    `M ${width * 0.16} ${height * 0.24} H ${width * 0.22} V ${height * 0.76} H ${width * 0.16} Z`
  ].join(" ");
}

function cornerRectSvgPath(
  width: number,
  height: number,
  corners: {
    bottomLeft: CornerMode;
    bottomRight: CornerMode;
    topLeft: CornerMode;
    topRight: CornerMode;
  }
): string {
  const cut = Math.min(width, height) * 0.2;
  const startX = corners.topLeft === "square" ? 0 : cut;
  const commands = [`M ${startX} 0`];

  if (corners.topRight === "round") {
    commands.push(`H ${width - cut}`, `Q ${width} 0 ${width} ${cut}`);
  } else if (corners.topRight === "snip") {
    commands.push(`H ${width - cut}`, `L ${width} ${cut}`);
  } else {
    commands.push(`H ${width}`);
  }

  if (corners.bottomRight === "round") {
    commands.push(
      `V ${height - cut}`,
      `Q ${width} ${height} ${width - cut} ${height}`
    );
  } else if (corners.bottomRight === "snip") {
    commands.push(`V ${height - cut}`, `L ${width - cut} ${height}`);
  } else {
    commands.push(`V ${height}`);
  }

  if (corners.bottomLeft === "round") {
    commands.push(`H ${cut}`, `Q 0 ${height} 0 ${height - cut}`);
  } else if (corners.bottomLeft === "snip") {
    commands.push(`H ${cut}`, `L 0 ${height - cut}`);
  } else {
    commands.push("H 0");
  }

  if (corners.topLeft === "round") {
    commands.push(`V ${cut}`, `Q 0 0 ${cut} 0`);
  } else if (corners.topLeft === "snip") {
    commands.push(`V ${cut}`, `L ${cut} 0`);
  } else {
    commands.push("V 0");
  }

  commands.push("Z");
  return commands.join(" ");
}

function ellipseSvgPathAt(
  x: number,
  y: number,
  width: number,
  height: number
): string {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const rx = width / 2;
  const ry = height / 2;
  return [
    `M ${cx - rx} ${cy}`,
    `A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy}`,
    `A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy}`,
    "Z"
  ].join(" ");
}

function pieSvgPath(width: number, height: number): string {
  const cx = width / 2;
  const cy = height / 2;
  return [
    `M ${cx} ${cy}`,
    `L ${width} ${cy}`,
    `A ${width / 2} ${height / 2} 0 0 1 ${cx} ${height}`,
    "Z"
  ].join(" ");
}

function chordSvgPath(width: number, height: number): string {
  const cx = width / 2;
  const cy = height / 2;
  return [
    `M 0 ${cy}`,
    `A ${width / 2} ${height / 2} 0 0 1 ${width} ${cy}`,
    `Q ${cx} ${height * 0.82} 0 ${cy}`,
    "Z"
  ].join(" ");
}

function arcSvgPath(width: number, height: number): string {
  return `M ${width * 0.12} ${height * 0.68} A ${width * 0.38} ${height * 0.38} 0 0 1 ${width * 0.88} ${height * 0.32}`;
}

function gearSvgPath(width: number, height: number, teeth: number): string {
  const centerX = width / 2;
  const centerY = height / 2;
  const outerRadiusX = width / 2;
  const outerRadiusY = height / 2;
  const innerRadiusX = outerRadiusX * 0.74;
  const innerRadiusY = outerRadiusY * 0.74;
  const vertices: Array<[number, number]> = [];
  for (let index = 0; index < teeth * 4; index += 1) {
    const angle = -Math.PI / 2 + (2 * Math.PI * index) / (teeth * 4);
    const isOuter = index % 4 === 1 || index % 4 === 2;
    const radiusX = isOuter ? outerRadiusX : innerRadiusX;
    const radiusY = isOuter ? outerRadiusY : innerRadiusY;
    vertices.push([
      centerX + Math.cos(angle) * radiusX,
      centerY + Math.sin(angle) * radiusY
    ]);
  }
  return pointsPath(vertices);
}

function tabsSvgPath(
  width: number,
  height: number,
  mode: "corner" | "plaque" | "square"
): string {
  const tabHeight = height * 0.24;
  if (mode === "corner") {
    return pointsPath(
      scaledPoints(
        [
          [0, 0],
          [0.34, 0],
          [0.34, 0.24],
          [0.66, 0.24],
          [0.66, 0],
          [1, 0],
          [1, 1],
          [0, 1]
        ],
        width,
        height
      )
    );
  }
  if (mode === "plaque") {
    const inset = Math.min(width, height) * 0.14;
    return [
      `M ${inset} 0 H ${width * 0.34} V ${tabHeight} H ${width * 0.42} V 0 H ${width * 0.58} V ${tabHeight} H ${width * 0.66} V 0 H ${width - inset}`,
      `Q ${width} 0 ${width} ${inset}`,
      `V ${height - inset} Q ${width} ${height} ${width - inset} ${height}`,
      `H ${inset} Q 0 ${height} 0 ${height - inset}`,
      `V ${inset} Q 0 0 ${inset} 0 Z`
    ].join(" ");
  }
  return pointsPath(
    scaledPoints(
      [
        [0, 0.24],
        [0.12, 0.24],
        [0.12, 0],
        [0.32, 0],
        [0.32, 0.24],
        [0.4, 0.24],
        [0.4, 0],
        [0.6, 0],
        [0.6, 0.24],
        [0.68, 0.24],
        [0.68, 0],
        [0.88, 0],
        [0.88, 0.24],
        [1, 0.24],
        [1, 1],
        [0, 1]
      ],
      width,
      height
    )
  );
}

function ellipseRibbonSvgPath(
  width: number,
  height: number,
  flipped = false
): string {
  const ribbonTop = flipped ? height * 0.12 : height * 0.58;
  const ribbonBottom = flipped ? height * 0.38 : height * 0.86;
  const ellipseTop = flipped ? height * 0.3 : height * 0.1;
  const ellipseHeight = height * 0.58;
  const ribbon = pointsPath([
    [width * 0.08, ribbonTop],
    [width * 0.35, ribbonTop],
    [width * 0.5, flipped ? height * 0.02 : height * 0.98],
    [width * 0.65, ribbonTop],
    [width * 0.92, ribbonTop],
    [width * 0.78, (ribbonTop + ribbonBottom) / 2],
    [width * 0.92, ribbonBottom],
    [width * 0.62, ribbonBottom],
    [width * 0.5, flipped ? height * 0.18 : height * 0.82],
    [width * 0.38, ribbonBottom],
    [width * 0.08, ribbonBottom],
    [width * 0.22, (ribbonTop + ribbonBottom) / 2]
  ]);
  return `${ribbon} ${ellipseSvgPathAt(width * 0.16, ellipseTop, width * 0.68, ellipseHeight)}`;
}

function actionButtonSvgPath(
  width: number,
  height: number,
  kind:
    | "back"
    | "blank"
    | "forward"
    | "help"
    | "home"
    | "information"
    | "return"
): string {
  const button = roundedRectSvgPath(
    width,
    height,
    Math.min(width, height) * 0.12
  );
  const cx = width / 2;
  const cy = height / 2;
  const size = Math.min(width, height);
  if (kind === "home") {
    return `${button} ${pointsPath([
      [width * 0.32, height * 0.52],
      [cx, height * 0.34],
      [width * 0.68, height * 0.52],
      [width * 0.62, height * 0.52],
      [width * 0.62, height * 0.68],
      [width * 0.38, height * 0.68],
      [width * 0.38, height * 0.52]
    ])}`;
  }
  if (kind === "information") {
    const r = size * 0.16;
    return `${button} M ${cx - r} ${cy - size * 0.1} A ${r} ${r} 0 1 0 ${cx + r} ${cy - size * 0.1} A ${r} ${r} 0 1 0 ${cx - r} ${cy - size * 0.1} M ${cx} ${cy + size * 0.02} V ${cy + size * 0.2}`;
  }
  if (kind === "help") {
    return `${button} M ${cx - size * 0.12} ${cy - size * 0.12} C ${cx - size * 0.12} ${cy - size * 0.28} ${cx + size * 0.16} ${cy - size * 0.28} ${cx + size * 0.16} ${cy - size * 0.08} C ${cx + size * 0.16} ${cy + size * 0.08} ${cx} ${cy + size * 0.04} ${cx} ${cy + size * 0.18} M ${cx} ${cy + size * 0.28} H ${cx + 0.01}`;
  }
  if (kind === "return") {
    return `${button} M ${width * 0.68} ${height * 0.34} H ${width * 0.36} V ${height * 0.24} L ${width * 0.18} ${height * 0.46} L ${width * 0.36} ${height * 0.68} V ${height * 0.56} H ${width * 0.68} Z`;
  }
  if (kind === "forward") {
    return `${button} ${pointsPath([
      [width * 0.34, height * 0.3],
      [width * 0.7, height / 2],
      [width * 0.34, height * 0.7]
    ])}`;
  }
  if (kind === "back") {
    return `${button} ${pointsPath([
      [width * 0.66, height * 0.3],
      [width * 0.3, height / 2],
      [width * 0.66, height * 0.7]
    ])}`;
  }
  return button;
}

function cloudSvgPath(width: number, height: number): string {
  return [
    `M ${width * 0.22} ${height * 0.72}`,
    `C ${width * 0.02} ${height * 0.72} ${width * 0.02} ${height * 0.44} ${width * 0.24} ${height * 0.42}`,
    `C ${width * 0.28} ${height * 0.16} ${width * 0.56} ${height * 0.12} ${width * 0.68} ${height * 0.34}`,
    `C ${width * 0.88} ${height * 0.28} ${width} ${height * 0.42} ${width * 0.94} ${height * 0.62}`,
    `C ${width * 0.9} ${height * 0.76} ${width * 0.76} ${height * 0.8} ${width * 0.64} ${height * 0.74}`,
    `C ${width * 0.52} ${height * 0.86} ${width * 0.34} ${height * 0.84} ${width * 0.22} ${height * 0.72}`,
    "Z"
  ].join(" ");
}

function wedgeRectCalloutSvgPath(width: number, height: number): string {
  return pointsPath([
    [0, 0],
    [width, 0],
    [width, height * 0.74],
    [width * 0.58, height * 0.74],
    [width * 0.5, height],
    [width * 0.42, height * 0.74],
    [0, height * 0.74]
  ]);
}

function wedgeRoundRectCalloutSvgPath(width: number, height: number): string {
  const radius = Math.min(width, height) * 0.16;
  const bodyBottom = height * 0.74;
  return [
    `M ${radius} 0`,
    `H ${width - radius}`,
    `Q ${width} 0 ${width} ${radius}`,
    `V ${bodyBottom - radius}`,
    `Q ${width} ${bodyBottom} ${width - radius} ${bodyBottom}`,
    `H ${width * 0.58}`,
    `L ${width * 0.5} ${height}`,
    `L ${width * 0.42} ${bodyBottom}`,
    `H ${radius}`,
    `Q 0 ${bodyBottom} 0 ${bodyBottom - radius}`,
    `V ${radius}`,
    `Q 0 0 ${radius} 0`,
    "Z"
  ].join(" ");
}

function wedgeEllipseCalloutSvgPath(width: number, height: number): string {
  return [
    `M ${width * 0.42} ${height * 0.72}`,
    `C ${width * 0.18} ${height * 0.68} 0 ${height * 0.52} 0 ${height * 0.36}`,
    `C 0 ${height * 0.12} ${width * 0.22} 0 ${width * 0.5} 0`,
    `C ${width * 0.78} 0 ${width} ${height * 0.12} ${width} ${height * 0.36}`,
    `C ${width} ${height * 0.58} ${width * 0.76} ${height * 0.72} ${width * 0.58} ${height * 0.72}`,
    `L ${width * 0.5} ${height}`,
    "Z"
  ].join(" ");
}

function calloutSvgPath(
  width: number,
  height: number,
  segments: 2 | 3
): string {
  const bodyBottom = height * 0.72;
  const leader =
    segments === 2
      ? `M ${width * 0.56} ${bodyBottom} L ${width * 0.28} ${height}`
      : `M ${width * 0.5} ${bodyBottom} L ${width * 0.36} ${height * 0.86} L ${width * 0.18} ${height}`;
  return [`M 0 0 H ${width} V ${bodyBottom} H 0 Z`, leader].join(" ");
}

function bentArrowSvgPath(width: number, height: number): string {
  return pointsPath([
    [0, height * 0.18],
    [width * 0.58, height * 0.18],
    [width * 0.58, 0],
    [width, height * 0.36],
    [width * 0.58, height * 0.72],
    [width * 0.58, height * 0.54],
    [width * 0.28, height * 0.54],
    [width * 0.28, height],
    [0, height]
  ]);
}

function uturnArrowSvgPath(width: number, height: number): string {
  return pointsPath([
    [width * 0.3, height],
    [width * 0.3, height * 0.38],
    [width * 0.32, height * 0.08],
    [width * 0.82, height * 0.08],
    [width * 0.82, 0],
    [width, height * 0.22],
    [width * 0.82, height * 0.44],
    [width * 0.82, height * 0.34],
    [width * 0.52, height * 0.34],
    [width * 0.52, height]
  ]);
}

function leftUpArrowSvgPath(width: number, height: number): string {
  return pointsPath([
    [0, height * 0.46],
    [width * 0.28, height * 0.16],
    [width * 0.28, height * 0.32],
    [width * 0.48, height * 0.32],
    [width * 0.48, 0],
    [width * 0.78, height * 0.3],
    [width * 0.64, height * 0.3],
    [width * 0.64, height * 0.6],
    [width * 0.34, height * 0.6],
    [width * 0.34, height * 0.76]
  ]);
}

function bentUpArrowSvgPath(width: number, height: number): string {
  return pointsPath([
    [0, height * 0.72],
    [width * 0.54, height * 0.72],
    [width * 0.54, height * 0.38],
    [width * 0.38, height * 0.38],
    [width * 0.72, 0],
    [width, height * 0.38],
    [width * 0.84, height * 0.38],
    [width * 0.84, height],
    [0, height]
  ]);
}

function curvedRightArrowSvgPath(width: number, height: number): string {
  return [
    `M ${width * 0.12} ${height}`,
    `C ${width * 0.12} ${height * 0.45} ${width * 0.48} ${height * 0.18} ${width * 0.7} ${height * 0.18}`,
    `V 0`,
    `L ${width} ${height * 0.34}`,
    `L ${width * 0.7} ${height * 0.68}`,
    `V ${height * 0.48}`,
    `C ${width * 0.46} ${height * 0.48} ${width * 0.36} ${height * 0.7} ${width * 0.36} ${height}`,
    "Z"
  ].join(" ");
}

function curvedLeftArrowSvgPath(width: number, height: number): string {
  return [
    `M ${width * 0.88} ${height}`,
    `C ${width * 0.88} ${height * 0.45} ${width * 0.52} ${height * 0.18} ${width * 0.3} ${height * 0.18}`,
    `V 0`,
    `L 0 ${height * 0.34}`,
    `L ${width * 0.3} ${height * 0.68}`,
    `V ${height * 0.48}`,
    `C ${width * 0.54} ${height * 0.48} ${width * 0.64} ${height * 0.7} ${width * 0.64} ${height}`,
    "Z"
  ].join(" ");
}

function curvedUpArrowSvgPath(width: number, height: number): string {
  return [
    `M 0 ${height * 0.88}`,
    `C ${width * 0.55} ${height * 0.88} ${width * 0.82} ${height * 0.52} ${width * 0.82} ${height * 0.3}`,
    `H ${width}`,
    `L ${width * 0.66} 0`,
    `L ${width * 0.32} ${height * 0.3}`,
    `H ${width * 0.52}`,
    `C ${width * 0.52} ${height * 0.54} ${width * 0.3} ${height * 0.64} 0 ${height * 0.64}`,
    "Z"
  ].join(" ");
}

function curvedDownArrowSvgPath(width: number, height: number): string {
  return [
    `M 0 ${height * 0.12}`,
    `C ${width * 0.55} ${height * 0.12} ${width * 0.82} ${height * 0.48} ${width * 0.82} ${height * 0.7}`,
    `H ${width}`,
    `L ${width * 0.66} ${height}`,
    `L ${width * 0.32} ${height * 0.7}`,
    `H ${width * 0.52}`,
    `C ${width * 0.52} ${height * 0.46} ${width * 0.3} ${height * 0.36} 0 ${height * 0.36}`,
    "Z"
  ].join(" ");
}

function circularArrowSvgPath(
  width: number,
  height: number,
  twoHeads = false
): string {
  const cx = width / 2;
  const cy = height / 2;
  const r = Math.min(width, height) * 0.34;
  const head = Math.min(width, height) * 0.16;
  const startX = cx + r * 0.84;
  const startY = cy - r * 0.54;
  const endX = cx + r * 0.84;
  const endY = cy + r * 0.54;
  return [
    `M ${startX} ${startY}`,
    `A ${r} ${r} 0 1 1 ${endX} ${endY}`,
    `L ${endX + head * 0.6} ${endY - head * 0.08}`,
    `L ${endX - head * 0.16} ${endY + head}`,
    `L ${endX - head * 0.72} ${endY - head * 0.16}`,
    ...(twoHeads
      ? [
          `M ${startX} ${startY}`,
          `L ${startX + head * 0.72} ${startY + head * 0.16}`,
          `L ${startX + head * 0.16} ${startY - head}`,
          `L ${startX - head * 0.6} ${startY + head * 0.08}`
        ]
      : []),
    "Z"
  ].join(" ");
}

function blockArcSvgPath(width: number, height: number): string {
  const cx = width / 2;
  const cy = height / 2;
  const outerRx = width * 0.45;
  const outerRy = height * 0.45;
  const innerRx = width * 0.24;
  const innerRy = height * 0.24;
  return [
    `M ${cx - outerRx} ${cy}`,
    `A ${outerRx} ${outerRy} 0 0 1 ${cx + outerRx} ${cy}`,
    `L ${cx + innerRx} ${cy}`,
    `A ${innerRx} ${innerRy} 0 0 0 ${cx - innerRx} ${cy}`,
    "Z"
  ].join(" ");
}

function waveSvgPath(width: number, height: number): string {
  return [
    `M 0 ${height * 0.28}`,
    `C ${width * 0.24} ${-height * 0.06} ${width * 0.36} ${height * 0.62} ${width * 0.58} ${height * 0.28}`,
    `C ${width * 0.76} ${height * 0.02} ${width * 0.88} ${height * 0.1} ${width} ${height * 0.28}`,
    `V ${height * 0.72}`,
    `C ${width * 0.76} ${height * 1.06} ${width * 0.64} ${height * 0.38} ${width * 0.42} ${height * 0.72}`,
    `C ${width * 0.24} ${height * 0.98} ${width * 0.12} ${height * 0.9} 0 ${height * 0.72}`,
    "Z"
  ].join(" ");
}

function doubleWaveSvgPath(width: number, height: number): string {
  return [
    `M 0 ${height * 0.24}`,
    `C ${width * 0.16} ${height * 0.04} ${width * 0.34} ${height * 0.44} ${width * 0.5} ${height * 0.24}`,
    `C ${width * 0.66} ${height * 0.04} ${width * 0.84} ${height * 0.44} ${width} ${height * 0.24}`,
    `V ${height * 0.76}`,
    `C ${width * 0.84} ${height * 0.96} ${width * 0.66} ${height * 0.56} ${width * 0.5} ${height * 0.76}`,
    `C ${width * 0.34} ${height * 0.96} ${width * 0.16} ${height * 0.56} 0 ${height * 0.76}`,
    "Z"
  ].join(" ");
}

function ribbonSvgPath(width: number, height: number, reverse = false): string {
  const topInset = reverse ? height * 0.22 : 0;
  const bottomInset = reverse ? height : height * 0.78;
  const notchY = height * 0.5;
  return pointsPath([
    [0, topInset],
    [width * 0.2, notchY],
    [0, bottomInset],
    [width, bottomInset],
    [width * 0.8, notchY],
    [width, topInset]
  ]);
}

function scrollSvgPath(
  width: number,
  height: number,
  vertical = false
): string {
  if (vertical) {
    return [
      `M ${width * 0.22} 0 H ${width * 0.9}`,
      `C ${width} 0 ${width} ${height * 0.18} ${width * 0.9} ${height * 0.18}`,
      `H ${width * 0.78} V ${height}`,
      `H ${width * 0.1}`,
      `C 0 ${height} 0 ${height * 0.82} ${width * 0.1} ${height * 0.82}`,
      `H ${width * 0.22} Z`
    ].join(" ");
  }
  return [
    `M 0 ${height * 0.22} V ${height * 0.9}`,
    `C 0 ${height} ${width * 0.18} ${height} ${width * 0.18} ${height * 0.9}`,
    `V ${height * 0.78} H ${width}`,
    `V ${height * 0.1}`,
    `C ${width} 0 ${width * 0.82} 0 ${width * 0.82} ${height * 0.1}`,
    `V ${height * 0.22} Z`
  ].join(" ");
}

function plaqueSvgPath(width: number, height: number): string {
  return [
    `M ${width * 0.2} 0`,
    `C ${width * 0.3} ${height * 0.16} ${width * 0.7} ${height * 0.16} ${width * 0.8} 0`,
    `C ${width * 0.84} ${height * 0.3} ${width * 0.84} ${height * 0.7} ${width} ${height * 0.8}`,
    `C ${width * 0.7} ${height * 0.84} ${width * 0.3} ${height * 0.84} ${width * 0.2} ${height}`,
    `C ${width * 0.16} ${height * 0.7} ${width * 0.16} ${height * 0.3} 0 ${height * 0.2}`,
    `C ${width * 0.3} ${height * 0.16} ${width * 0.7} ${height * 0.16} ${width * 0.2} 0`,
    "Z"
  ].join(" ");
}

function foldedCornerSvgPath(width: number, height: number): string {
  const fold = Math.min(width, height) * 0.28;
  return [
    `M 0 0 H ${width - fold} L ${width} ${fold} V ${height} H 0 Z`,
    `M ${width - fold} 0 V ${fold} H ${width}`
  ].join(" ");
}

function teardropSvgPath(width: number, height: number): string {
  return [
    `M ${width * 0.12} ${height * 0.12}`,
    `C ${width * 0.52} ${-height * 0.08} ${width} ${height * 0.22} ${width * 0.86} ${height * 0.62}`,
    `C ${width * 0.74} ${height * 0.94} ${width * 0.34} ${height} ${width * 0.12} ${height * 0.76}`,
    `C ${-width * 0.08} ${height * 0.54} ${-width * 0.06} ${height * 0.22} ${width * 0.12} ${height * 0.12}`,
    "Z"
  ].join(" ");
}

function bracePairSvgPath(width: number, height: number): string {
  return [
    `M ${width * 0.48} 0 C ${width * 0.2} 0 ${width * 0.32} ${height * 0.34} ${width * 0.12} ${height * 0.44} C 0 ${height * 0.5} 0 ${height * 0.5} ${width * 0.12} ${height * 0.56} C ${width * 0.32} ${height * 0.66} ${width * 0.2} ${height} ${width * 0.48} ${height}`,
    `M ${width * 0.52} 0 C ${width * 0.8} 0 ${width * 0.68} ${height * 0.34} ${width * 0.88} ${height * 0.44} C ${width} ${height * 0.5} ${width} ${height * 0.5} ${width * 0.88} ${height * 0.56} C ${width * 0.68} ${height * 0.66} ${width * 0.8} ${height} ${width * 0.52} ${height}`
  ].join(" ");
}

function bracketPairSvgPath(width: number, height: number): string {
  const inset = width * 0.42;
  return [
    `M ${inset} 0 H 0 V ${height} H ${inset}`,
    `M ${width - inset} 0 H ${width} V ${height} H ${width - inset}`
  ].join(" ");
}

function mathDivideSvgPath(width: number, height: number): string {
  const dotRadiusX = width * 0.08;
  const dotRadiusY = height * 0.08;
  const cx = width / 2;
  return [
    `M ${width * 0.12} ${height * 0.44} H ${width * 0.88} V ${height * 0.56} H ${width * 0.12} Z`,
    `M ${cx - dotRadiusX} ${height * 0.22}`,
    `A ${dotRadiusX} ${dotRadiusY} 0 1 0 ${cx + dotRadiusX} ${height * 0.22}`,
    `A ${dotRadiusX} ${dotRadiusY} 0 1 0 ${cx - dotRadiusX} ${height * 0.22}`,
    `M ${cx - dotRadiusX} ${height * 0.78}`,
    `A ${dotRadiusX} ${dotRadiusY} 0 1 0 ${cx + dotRadiusX} ${height * 0.78}`,
    `A ${dotRadiusX} ${dotRadiusY} 0 1 0 ${cx - dotRadiusX} ${height * 0.78}`
  ].join(" ");
}

function moonSvgPath(width: number, height: number): string {
  return [
    `M ${width * 0.78} ${height * 0.08}`,
    `A ${width * 0.42} ${height * 0.42} 0 1 0 ${width * 0.78} ${height * 0.92}`,
    `A ${width * 0.32} ${height * 0.42} 0 1 1 ${width * 0.78} ${height * 0.08}`,
    "Z"
  ].join(" ");
}

function mathEqualSvgPath(width: number, height: number): string {
  return [
    `M ${width * 0.12} ${height * 0.28} H ${width * 0.88} V ${height * 0.42} H ${width * 0.12} Z`,
    `M ${width * 0.12} ${height * 0.58} H ${width * 0.88} V ${height * 0.72} H ${width * 0.12} Z`
  ].join(" ");
}

function straightConnectorSvgPath(
  width: number,
  height: number,
  rawWidth = width,
  rawHeight = height
): string {
  if (rawHeight === 0) {
    return `M 0 ${height / 2} L ${width} ${height / 2}`;
  }
  if (rawWidth === 0) {
    return `M ${width / 2} 0 L ${width / 2} ${height}`;
  }
  return `M 0 0 L ${width} ${height}`;
}

export function drawingMlIsConnectorPreset(
  preset: string | undefined
): boolean {
  switch (preset) {
    case "line":
    case "straightConnector1":
    case "bentConnector2":
    case "bentConnector3":
    case "bentConnector4":
    case "bentConnector5":
    case "curvedConnector2":
    case "curvedConnector3":
    case "curvedConnector4":
    case "curvedConnector5":
      return true;
    default:
      return false;
  }
}

export function drawingMlPresetConnectorSvgPath(
  preset: string | undefined,
  width: number,
  height: number,
  rawWidth = width,
  rawHeight = height
): string | undefined {
  switch (preset) {
    case "line":
    case "straightConnector1":
    case "bentConnector2":
      return straightConnectorSvgPath(width, height, rawWidth, rawHeight);
    case "bentConnector3":
      return `M 0 0 L ${width / 2} 0 L ${width / 2} ${height} L ${width} ${height}`;
    case "bentConnector4":
      return `M 0 0 L ${width * 0.42} 0 L ${width * 0.42} ${height * 0.58} L ${width} ${height * 0.58} L ${width} ${height}`;
    case "bentConnector5":
      return `M 0 0 L ${width * 0.32} 0 L ${width * 0.32} ${height * 0.5} L ${width * 0.68} ${height * 0.5} L ${width * 0.68} ${height} L ${width} ${height}`;
    case "curvedConnector2":
      return `M 0 0 Q ${width * 0.5} ${height * 0.1} ${width} ${height}`;
    case "curvedConnector3":
      return `M 0 0 C ${width * 0.5} 0 ${width * 0.5} ${height} ${width} ${height}`;
    case "curvedConnector4":
      return `M 0 0 C ${width * 0.38} 0 ${width * 0.38} ${height * 0.58} ${width * 0.62} ${height * 0.58} S ${width} ${height * 0.7} ${width} ${height}`;
    case "curvedConnector5":
      return `M 0 0 C ${width * 0.3} 0 ${width * 0.3} ${height * 0.5} ${width * 0.5} ${height * 0.5} S ${width * 0.7} ${height} ${width} ${height}`;
    default:
      return undefined;
  }
}

export function drawingMlPresetGeometrySvgPath(
  preset: string | undefined,
  width: number,
  height: number
): string | undefined {
  const normalized = normalizedPreset(preset);
  if (!normalized) {
    return undefined;
  }
  if (normalized === "rect") {
    return rectSvgPath(width, height);
  }
  if (normalized === "roundRect") {
    return roundedRectSvgPath(width, height);
  }
  if (
    normalized === "ellipse" ||
    normalized === "flowChartConnector" ||
    normalized === "flowChartOr" ||
    normalized === "flowChartSummingJunction"
  ) {
    return ellipseSvgPath(width, height);
  }
  const starCount = starPointCount(normalized);
  if (starCount) {
    return pointsPath(scaledPoints(starPoints(starCount), width, height));
  }
  switch (normalized) {
    case "accentBorderCallout1":
    case "borderCallout1":
    case "callout1":
      return `${rectSvgPath(width, height * 0.72)} M ${width * 0.56} ${height * 0.72} L ${width * 0.28} ${height}`;
    case "accentBorderCallout2":
    case "borderCallout2":
    case "callout2":
      return calloutSvgPath(width, height, 2);
    case "accentBorderCallout3":
    case "borderCallout3":
    case "callout3":
      return calloutSvgPath(width, height, 3);
    case "actionButtonBlank":
      return actionButtonSvgPath(width, height, "blank");
    case "actionButtonBackPrevious":
      return actionButtonSvgPath(width, height, "back");
    case "actionButtonForwardNext":
      return actionButtonSvgPath(width, height, "forward");
    case "actionButtonHelp":
      return actionButtonSvgPath(width, height, "help");
    case "actionButtonHome":
      return actionButtonSvgPath(width, height, "home");
    case "actionButtonInformation":
      return actionButtonSvgPath(width, height, "information");
    case "actionButtonReturn":
      return actionButtonSvgPath(width, height, "return");
    case "arc":
      return arcSvgPath(width, height);
    case "bentArrow":
      return bentArrowSvgPath(width, height);
    case "bentUpArrow":
      return bentUpArrowSvgPath(width, height);
    case "blockArc":
      return blockArcSvgPath(width, height);
    case "bracePair":
      return bracePairSvgPath(width, height);
    case "bracketPair":
      return bracketPairSvgPath(width, height);
    case "chord":
      return chordSvgPath(width, height);
    case "circularArrow":
    case "leftCircularArrow":
      return circularArrowSvgPath(width, height);
    case "cloud":
    case "cloudCallout":
      return cloudSvgPath(width, height);
    case "corner":
      return pointsPath(
        scaledPoints(
          [
            [0, 0],
            [1, 0],
            [1, 0.34],
            [0.34, 0.34],
            [0.34, 1],
            [0, 1]
          ],
          width,
          height
        )
      );
    case "cornerTabs":
      return tabsSvgPath(width, height, "corner");
    case "curvedDownArrow":
      return curvedDownArrowSvgPath(width, height);
    case "curvedLeftArrow":
      return curvedLeftArrowSvgPath(width, height);
    case "curvedRightArrow":
      return curvedRightArrowSvgPath(width, height);
    case "curvedUpArrow":
      return curvedUpArrowSvgPath(width, height);
    case "decagon":
      return pointsPath(scaledPoints(regularPolygonPoints(10), width, height));
    case "diagStripe":
      return pointsPath(
        scaledPoints(
          [
            [0.32, 0],
            [1, 0],
            [0.68, 1],
            [0, 1]
          ],
          width,
          height
        )
      );
    case "dodecagon":
      return pointsPath(scaledPoints(regularPolygonPoints(12), width, height));
    case "doubleWave":
      return doubleWaveSvgPath(width, height);
    case "ellipseRibbon":
      return ellipseRibbonSvgPath(width, height);
    case "ellipseRibbon2":
      return ellipseRibbonSvgPath(width, height, true);
    case "foldedCorner":
      return foldedCornerSvgPath(width, height);
    case "funnel":
      return pointsPath(
        scaledPoints(
          [
            [0, 0],
            [1, 0],
            [0.62, 0.56],
            [0.62, 1],
            [0.38, 1],
            [0.38, 0.56]
          ],
          width,
          height
        )
      );
    case "gear6":
      return gearSvgPath(width, height, 6);
    case "gear9":
      return gearSvgPath(width, height, 9);
    case "halfFrame":
      return pointsPath(
        scaledPoints(
          [
            [0, 0],
            [1, 0],
            [1, 0.28],
            [0.28, 0.28],
            [0.28, 1],
            [0, 1]
          ],
          width,
          height
        )
      );
    case "horizontalScroll":
      return scrollSvgPath(width, height);
    case "leftBrace":
      return `M ${width} 0 C ${width * 0.28} 0 ${width * 0.42} ${height * 0.32} ${width * 0.24} ${height * 0.43} C ${width * 0.12} ${height * 0.5} ${width * 0.12} ${height * 0.5} ${width * 0.24} ${height * 0.57} C ${width * 0.42} ${height * 0.68} ${width * 0.28} ${height} ${width} ${height}`;
    case "leftBracket":
      return `M ${width} 0 H 0 V ${height} H ${width}`;
    case "leftRightCircularArrow":
      return circularArrowSvgPath(width, height, true);
    case "leftRightRibbon":
    case "ribbon":
      return ribbonSvgPath(width, height);
    case "leftUpArrow":
      return leftUpArrowSvgPath(width, height);
    case "mathDivide":
      return mathDivideSvgPath(width, height);
    case "mathEqual":
      return mathEqualSvgPath(width, height);
    case "mathMinus":
      return `M ${width * 0.12} ${height * 0.42} H ${width * 0.88} V ${height * 0.58} H ${width * 0.12} Z`;
    case "mathNotEqual":
      return `${mathEqualSvgPath(width, height)} ${pointsPath(
        scaledPoints(
          [
            [0.64, 0.08],
            [0.74, 0.08],
            [0.36, 0.92],
            [0.26, 0.92]
          ],
          width,
          height
        )
      )}`;
    case "moon":
      return moonSvgPath(width, height);
    case "pie":
      return pieSvgPath(width, height);
    case "plaque":
      return plaqueSvgPath(width, height);
    case "plaqueTabs":
      return tabsSvgPath(width, height, "plaque");
    case "ribbon2":
      return ribbonSvgPath(width, height, true);
    case "rightBrace":
      return `M 0 0 C ${width * 0.72} 0 ${width * 0.58} ${height * 0.32} ${width * 0.76} ${height * 0.43} C ${width * 0.88} ${height * 0.5} ${width * 0.88} ${height * 0.5} ${width * 0.76} ${height * 0.57} C ${width * 0.58} ${height * 0.68} ${width * 0.72} ${height} 0 ${height}`;
    case "rightBracket":
      return `M 0 0 H ${width} V ${height} H 0`;
    case "round1Rect":
      return cornerRectSvgPath(width, height, {
        bottomLeft: "square",
        bottomRight: "square",
        topLeft: "round",
        topRight: "square"
      });
    case "round2SameRect":
      return cornerRectSvgPath(width, height, {
        bottomLeft: "round",
        bottomRight: "square",
        topLeft: "round",
        topRight: "square"
      });
    case "round2DiagRect":
      return cornerRectSvgPath(width, height, {
        bottomLeft: "square",
        bottomRight: "round",
        topLeft: "round",
        topRight: "square"
      });
    case "snip1Rect":
      return cornerRectSvgPath(width, height, {
        bottomLeft: "square",
        bottomRight: "square",
        topLeft: "snip",
        topRight: "square"
      });
    case "snip2SameRect":
      return cornerRectSvgPath(width, height, {
        bottomLeft: "snip",
        bottomRight: "square",
        topLeft: "snip",
        topRight: "square"
      });
    case "snip2DiagRect":
      return cornerRectSvgPath(width, height, {
        bottomLeft: "square",
        bottomRight: "snip",
        topLeft: "snip",
        topRight: "square"
      });
    case "snipRoundRect":
      return cornerRectSvgPath(width, height, {
        bottomLeft: "round",
        bottomRight: "round",
        topLeft: "snip",
        topRight: "snip"
      });
    case "squareTabs":
      return tabsSvgPath(width, height, "square");
    case "teardrop":
      return teardropSvgPath(width, height);
    case "uturnArrow":
      return uturnArrowSvgPath(width, height);
    case "verticalScroll":
      return scrollSvgPath(width, height, true);
    case "wave":
      return waveSvgPath(width, height);
    case "wedgeEllipseCallout":
      return wedgeEllipseCalloutSvgPath(width, height);
    case "wedgeRectCallout":
      return wedgeRectCalloutSvgPath(width, height);
    case "wedgeRoundRectCallout":
      return wedgeRoundRectCalloutSvgPath(width, height);
    case "can":
      return canSvgPath(width, height);
    case "donut":
      return donutSvgPath(width, height);
    case "flowChartDelay":
      return delaySvgPath(width, height);
    case "flowChartDisplay":
      return displaySvgPath(width, height);
    case "flowChartDocument":
      return documentSvgPathAt(0, 0, width, height);
    case "flowChartInternalStorage":
    case "flowChartPredefinedProcess": {
      const decorationPath = drawingMlPresetGeometryDecorationSvgPath(
        normalized,
        width,
        height
      );
      return decorationPath
        ? `${rectSvgPath(width, height)} ${decorationPath}`
        : rectSvgPath(width, height);
    }
    case "flowChartMultidocument":
      return multidocumentSvgPath(width, height);
    case "flowChartPunchedTape":
      return punchedTapeSvgPath(width, height);
    case "flowChartStoredData":
      return storedDataSvgPath(width, height);
    case "frame":
      return frameSvgPath(width, height);
    case "heart":
      return heartSvgPath(width, height);
    case "noSmoking":
      return noSmokingSvgPath(width, height);
    case "smileyFace":
      return smileyFaceSvgPath(width, height);
    case "stripedRightArrow":
      return stripedRightArrowSvgPath(width, height);
    case "sun":
      return pointsPath(scaledPoints(starPoints(16, 0.34), width, height));
    default:
      break;
  }
  const points = PRESET_POLYGONS[normalized];
  return points ? pointsPath(scaledPoints(points, width, height)) : undefined;
}

export function drawingMlPresetGeometryFillRule(
  preset: string | undefined
): "evenodd" | "nonzero" {
  return preset === "donut" ||
    preset === "frame" ||
    preset === "noSmoking" ||
    preset === "smileyFace"
    ? "evenodd"
    : "nonzero";
}

export function drawingMlSupportsSvgPresetGeometry(
  preset: string | undefined
): boolean {
  return Boolean(drawingMlPresetGeometrySvgPath(preset, 1, 1));
}

function svgPathTokens(path: string): string[] {
  return path.match(/[A-Za-z]|[-+]?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?/giu) ?? [];
}

function svgArcDelta(
  startAngle: number,
  endAngle: number,
  sweep: boolean
): number {
  let delta = endAngle - startAngle;
  if (sweep && delta < 0) {
    delta += Math.PI * 2;
  }
  if (!sweep && delta > 0) {
    delta -= Math.PI * 2;
  }
  return delta;
}

function drawSvgArc(
  ctx: CanvasRenderingContext2D,
  current: { x: number; y: number },
  arc: {
    largeArc: boolean;
    rotation: number;
    rx: number;
    ry: number;
    sweep: boolean;
    x: number;
    y: number;
  },
  offsetX: number,
  offsetY: number
): void {
  let rx = Math.abs(arc.rx);
  let ry = Math.abs(arc.ry);
  if (rx === 0 || ry === 0 || (current.x === arc.x && current.y === arc.y)) {
    ctx.lineTo(offsetX + arc.x, offsetY + arc.y);
    return;
  }

  const phi = (arc.rotation * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx = (current.x - arc.x) / 2;
  const dy = (current.y - arc.y) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;
  const radiusScale = x1p ** 2 / rx ** 2 + y1p ** 2 / ry ** 2;
  if (radiusScale > 1) {
    const scale = Math.sqrt(radiusScale);
    rx *= scale;
    ry *= scale;
  }

  const sign = arc.largeArc === arc.sweep ? -1 : 1;
  const numerator = Math.max(
    0,
    rx ** 2 * ry ** 2 - rx ** 2 * y1p ** 2 - ry ** 2 * x1p ** 2
  );
  const denominator = rx ** 2 * y1p ** 2 + ry ** 2 * x1p ** 2;
  const coefficient =
    denominator === 0 ? 0 : sign * Math.sqrt(numerator / denominator);
  const cxp = coefficient * ((rx * y1p) / ry);
  const cyp = coefficient * (-(ry * x1p) / rx);
  const centerX = cosPhi * cxp - sinPhi * cyp + (current.x + arc.x) / 2;
  const centerY = sinPhi * cxp + cosPhi * cyp + (current.y + arc.y) / 2;
  const startAngle = Math.atan2((y1p - cyp) / ry, (x1p - cxp) / rx);
  const endAngle = Math.atan2((-y1p - cyp) / ry, (-x1p - cxp) / rx);
  ctx.ellipse(
    offsetX + centerX,
    offsetY + centerY,
    rx,
    ry,
    phi,
    startAngle,
    startAngle + svgArcDelta(startAngle, endAngle, arc.sweep),
    !arc.sweep
  );
}

function drawSvgPath(
  ctx: CanvasRenderingContext2D,
  path: string,
  offsetX: number,
  offsetY: number
): boolean {
  const tokens = svgPathTokens(path);
  let index = 0;
  let command = "";
  let current = { x: 0, y: 0 };
  let subpathStart = { x: 0, y: 0 };
  let lastCubicControl: { x: number; y: number } | undefined;

  const numberToken = (): number | undefined => {
    const value = tokens[index];
    if (value === undefined || /^[A-Za-z]$/u.test(value)) {
      return undefined;
    }
    index += 1;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const nextNumber = (): number => numberToken() ?? 0;
  const isCommand = (value: string | undefined): value is string =>
    Boolean(value && /^[A-Za-z]$/u.test(value));

  while (index < tokens.length) {
    if (isCommand(tokens[index])) {
      command = tokens[index] ?? "";
      index += 1;
    }
    switch (command) {
      case "M": {
        const x = nextNumber();
        const y = nextNumber();
        ctx.moveTo(offsetX + x, offsetY + y);
        current = { x, y };
        subpathStart = current;
        lastCubicControl = undefined;
        command = "L";
        break;
      }
      case "L": {
        const x = nextNumber();
        const y = nextNumber();
        ctx.lineTo(offsetX + x, offsetY + y);
        current = { x, y };
        lastCubicControl = undefined;
        break;
      }
      case "H": {
        const x = nextNumber();
        ctx.lineTo(offsetX + x, offsetY + current.y);
        current = { x, y: current.y };
        lastCubicControl = undefined;
        break;
      }
      case "V": {
        const y = nextNumber();
        ctx.lineTo(offsetX + current.x, offsetY + y);
        current = { x: current.x, y };
        lastCubicControl = undefined;
        break;
      }
      case "Q": {
        const controlX = nextNumber();
        const controlY = nextNumber();
        const x = nextNumber();
        const y = nextNumber();
        ctx.quadraticCurveTo(
          offsetX + controlX,
          offsetY + controlY,
          offsetX + x,
          offsetY + y
        );
        current = { x, y };
        lastCubicControl = undefined;
        break;
      }
      case "C": {
        const controlX1 = nextNumber();
        const controlY1 = nextNumber();
        const controlX2 = nextNumber();
        const controlY2 = nextNumber();
        const x = nextNumber();
        const y = nextNumber();
        ctx.bezierCurveTo(
          offsetX + controlX1,
          offsetY + controlY1,
          offsetX + controlX2,
          offsetY + controlY2,
          offsetX + x,
          offsetY + y
        );
        current = { x, y };
        lastCubicControl = { x: controlX2, y: controlY2 };
        break;
      }
      case "S": {
        const reflected = lastCubicControl
          ? {
              x: current.x * 2 - lastCubicControl.x,
              y: current.y * 2 - lastCubicControl.y
            }
          : current;
        const controlX2 = nextNumber();
        const controlY2 = nextNumber();
        const x = nextNumber();
        const y = nextNumber();
        ctx.bezierCurveTo(
          offsetX + reflected.x,
          offsetY + reflected.y,
          offsetX + controlX2,
          offsetY + controlY2,
          offsetX + x,
          offsetY + y
        );
        current = { x, y };
        lastCubicControl = { x: controlX2, y: controlY2 };
        break;
      }
      case "A": {
        const rx = nextNumber();
        const ry = nextNumber();
        const rotation = nextNumber();
        const largeArc = nextNumber() === 1;
        const sweep = nextNumber() === 1;
        const x = nextNumber();
        const y = nextNumber();
        drawSvgArc(
          ctx,
          current,
          { largeArc, rotation, rx, ry, sweep, x, y },
          offsetX,
          offsetY
        );
        current = { x, y };
        lastCubicControl = undefined;
        break;
      }
      case "Z": {
        ctx.closePath();
        current = subpathStart;
        lastCubicControl = undefined;
        command = "";
        break;
      }
      default:
        return false;
    }
  }
  return tokens.length > 0;
}

function drawPolygon(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect,
  points: NormalizedPoint[]
): void {
  const [first, ...rest] = points;
  if (!first) {
    return;
  }
  ctx.moveTo(rect.x + rect.width * first[0], rect.y + rect.height * first[1]);
  for (const [x, y] of rest) {
    ctx.lineTo(rect.x + rect.width * x, rect.y + rect.height * y);
  }
  ctx.closePath();
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  const radius = Math.max(0, Math.min(rect.width, rect.height) * 0.18);
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(
      rect.x,
      rect.y,
      Math.max(0, rect.width),
      Math.max(0, rect.height),
      radius
    );
    return;
  }
  ctx.moveTo(rect.x + radius, rect.y);
  ctx.lineTo(rect.x + rect.width - radius, rect.y);
  ctx.quadraticCurveTo(
    rect.x + rect.width,
    rect.y,
    rect.x + rect.width,
    rect.y + radius
  );
  ctx.lineTo(rect.x + rect.width, rect.y + rect.height - radius);
  ctx.quadraticCurveTo(
    rect.x + rect.width,
    rect.y + rect.height,
    rect.x + rect.width - radius,
    rect.y + rect.height
  );
  ctx.lineTo(rect.x + radius, rect.y + rect.height);
  ctx.quadraticCurveTo(
    rect.x,
    rect.y + rect.height,
    rect.x,
    rect.y + rect.height - radius
  );
  ctx.lineTo(rect.x, rect.y + radius);
  ctx.quadraticCurveTo(rect.x, rect.y, rect.x + radius, rect.y);
  ctx.closePath();
}

function drawDonut(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const outerRx = Math.max(0, rect.width / 2);
  const outerRy = Math.max(0, rect.height / 2);
  const thickness = Math.min(rect.width, rect.height) * 0.25;
  const innerRx = Math.max(0, outerRx - thickness);
  const innerRy = Math.max(0, outerRy - thickness);
  ctx.ellipse(centerX, centerY, outerRx, outerRy, 0, 0, Math.PI * 2);
  ctx.ellipse(centerX, centerY, innerRx, innerRy, 0, Math.PI * 2, 0, true);
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  const inset = Math.min(rect.width, rect.height) * 0.125;
  const left = rect.x + inset;
  const top = rect.y + inset;
  const right = rect.x + rect.width - inset;
  const bottom = rect.y + rect.height - inset;
  ctx.rect(rect.x, rect.y, Math.max(0, rect.width), Math.max(0, rect.height));
  ctx.moveTo(left, top);
  ctx.lineTo(left, bottom);
  ctx.lineTo(right, bottom);
  ctx.lineTo(right, top);
  ctx.closePath();
}

function drawNoSmoking(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  drawDonut(ctx, rect);
  drawPolygon(ctx, rect, [
    [0.22, 0.82],
    [0.82, 0.22],
    [0.9, 0.3],
    [0.3, 0.9]
  ]);
}

function drawCan(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  const x = rect.x;
  const y = rect.y;
  const w = rect.width;
  const h = rect.height;
  const rim = Math.min(h * 0.18, w * 0.22);

  ctx.moveTo(x, y + rim);
  ctx.bezierCurveTo(x, y, x + w, y, x + w, y + rim);
  ctx.lineTo(x + w, y + h - rim);
  ctx.bezierCurveTo(x + w, y + h, x, y + h, x, y + h - rim);
  ctx.closePath();
}

function drawDelay(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  const x = rect.x;
  const y = rect.y;
  const w = rect.width;
  const h = rect.height;
  ctx.moveTo(x, y);
  ctx.lineTo(x + w * 0.52, y);
  ctx.bezierCurveTo(x + w * 1.16, y, x + w * 1.16, y + h, x + w * 0.52, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
}

function drawDisplay(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  const x = rect.x;
  const y = rect.y;
  const w = rect.width;
  const h = rect.height;
  ctx.moveTo(x, y);
  ctx.lineTo(x + w * 0.72, y);
  ctx.bezierCurveTo(x + w, y, x + w, y + h, x + w * 0.72, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + w * 0.22, y + h * 0.5);
  ctx.closePath();
}

function drawDocument(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  const x = rect.x;
  const y = rect.y;
  const w = rect.width;
  const h = rect.height;
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h * 0.82);
  ctx.bezierCurveTo(
    x + w * 0.72,
    y + h * 0.72,
    x + w * 0.45,
    y + h * 1.02,
    x,
    y + h * 0.86
  );
  ctx.closePath();
}

function drawInternalStorageDecorations(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  ctx.moveTo(rect.x + rect.width / 8, rect.y);
  ctx.lineTo(rect.x + rect.width / 8, rect.y + rect.height);
  ctx.moveTo(rect.x, rect.y + rect.height / 8);
  ctx.lineTo(rect.x + rect.width, rect.y + rect.height / 8);
}

function drawPredefinedProcessDecorations(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  ctx.moveTo(rect.x + rect.width / 8, rect.y);
  ctx.lineTo(rect.x + rect.width / 8, rect.y + rect.height);
  ctx.moveTo(rect.x + (rect.width * 7) / 8, rect.y);
  ctx.lineTo(rect.x + (rect.width * 7) / 8, rect.y + rect.height);
}

export function drawingMlDrawPresetGeometryDecorations(
  ctx: CanvasRenderingContext2D,
  preset: string | undefined,
  rect: DrawingMlPresetGeometryRect
): boolean {
  switch (normalizedPreset(preset)) {
    case "flowChartInternalStorage":
      drawInternalStorageDecorations(ctx, rect);
      return true;
    case "flowChartPredefinedProcess":
      drawPredefinedProcessDecorations(ctx, rect);
      return true;
    default:
      return false;
  }
}

function drawMultidocument(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  drawDocument(ctx, {
    height: rect.height * 0.72,
    width: rect.width * 0.82,
    x: rect.x + rect.width * 0.18,
    y: rect.y
  });
  drawDocument(ctx, {
    height: rect.height * 0.72,
    width: rect.width * 0.82,
    x: rect.x + rect.width * 0.09,
    y: rect.y + rect.height * 0.14
  });
  drawDocument(ctx, {
    height: rect.height * 0.72,
    width: rect.width * 0.82,
    x: rect.x,
    y: rect.y + rect.height * 0.28
  });
}

function drawPunchedTape(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  const x = rect.x;
  const y = rect.y;
  const w = rect.width;
  const h = rect.height;
  ctx.moveTo(x, y + h * 0.18);
  ctx.bezierCurveTo(
    x + w * 0.2,
    y - h * 0.02,
    x + w * 0.34,
    y + h * 0.38,
    x + w * 0.5,
    y + h * 0.18
  );
  ctx.bezierCurveTo(
    x + w * 0.66,
    y - h * 0.02,
    x + w * 0.8,
    y + h * 0.38,
    x + w,
    y + h * 0.18
  );
  ctx.lineTo(x + w, y + h * 0.82);
  ctx.bezierCurveTo(
    x + w * 0.8,
    y + h * 1.02,
    x + w * 0.66,
    y + h * 0.62,
    x + w * 0.5,
    y + h * 0.82
  );
  ctx.bezierCurveTo(
    x + w * 0.34,
    y + h * 1.02,
    x + w * 0.2,
    y + h * 0.62,
    x,
    y + h * 0.82
  );
  ctx.closePath();
}

function drawStoredData(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  const x = rect.x;
  const y = rect.y;
  const w = rect.width;
  const h = rect.height;
  ctx.moveTo(x + w * 0.16, y);
  ctx.lineTo(x + w, y);
  ctx.bezierCurveTo(
    x + w * 0.78,
    y + h * 0.14,
    x + w * 0.78,
    y + h * 0.86,
    x + w,
    y + h
  );
  ctx.lineTo(x + w * 0.16, y + h);
  ctx.bezierCurveTo(
    x - w * 0.05,
    y + h * 0.86,
    x - w * 0.05,
    y + h * 0.14,
    x + w * 0.16,
    y
  );
  ctx.closePath();
}

function drawHeart(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  const x = rect.x;
  const y = rect.y;
  const w = rect.width;
  const h = rect.height;
  ctx.moveTo(x + w * 0.5, y + h * 0.88);
  ctx.bezierCurveTo(
    x + w * 0.05,
    y + h * 0.58,
    x + w * 0.06,
    y + h * 0.18,
    x + w * 0.3,
    y + h * 0.12
  );
  ctx.bezierCurveTo(
    x + w * 0.42,
    y + h * 0.09,
    x + w * 0.5,
    y + h * 0.17,
    x + w * 0.5,
    y + h * 0.3
  );
  ctx.bezierCurveTo(
    x + w * 0.5,
    y + h * 0.17,
    x + w * 0.58,
    y + h * 0.09,
    x + w * 0.7,
    y + h * 0.12
  );
  ctx.bezierCurveTo(
    x + w * 0.94,
    y + h * 0.18,
    x + w * 0.95,
    y + h * 0.58,
    x + w * 0.5,
    y + h * 0.88
  );
  ctx.closePath();
}

function drawSmileyFace(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  const x = rect.x;
  const y = rect.y;
  const w = rect.width;
  const h = rect.height;
  const centerX = x + w / 2;
  const centerY = y + h / 2;
  const leftEyeX = x + w * 0.34;
  const rightEyeX = x + w * 0.66;
  const eyeY = y + h * 0.36;
  const eyeRx = w * 0.055;
  const eyeRy = h * 0.075;

  ctx.ellipse(
    centerX,
    centerY,
    Math.max(0, w / 2),
    Math.max(0, h / 2),
    0,
    0,
    Math.PI * 2
  );
  ctx.ellipse(
    leftEyeX,
    eyeY,
    Math.max(0, eyeRx),
    Math.max(0, eyeRy),
    0,
    Math.PI * 2,
    0,
    true
  );
  ctx.ellipse(
    rightEyeX,
    eyeY,
    Math.max(0, eyeRx),
    Math.max(0, eyeRy),
    0,
    Math.PI * 2,
    0,
    true
  );
  ctx.moveTo(x + w * 0.72, y + h * 0.62);
  ctx.bezierCurveTo(
    x + w * 0.62,
    y + h * 0.82,
    x + w * 0.38,
    y + h * 0.82,
    x + w * 0.28,
    y + h * 0.62
  );
  ctx.lineTo(x + w * 0.34, y + h * 0.62);
  ctx.bezierCurveTo(
    x + w * 0.42,
    y + h * 0.72,
    x + w * 0.58,
    y + h * 0.72,
    x + w * 0.66,
    y + h * 0.62
  );
  ctx.closePath();
}

function drawStripedRightArrow(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  drawPolygon(ctx, rect, [
    [0.24, 0.24],
    [0.68, 0.24],
    [0.68, 0],
    [1, 0.5],
    [0.68, 1],
    [0.68, 0.76],
    [0.24, 0.76]
  ]);
  ctx.rect(
    rect.x + rect.width * 0.04,
    rect.y + rect.height * 0.24,
    rect.width * 0.1,
    rect.height * 0.52
  );
  ctx.rect(
    rect.x + rect.width * 0.16,
    rect.y + rect.height * 0.24,
    rect.width * 0.06,
    rect.height * 0.52
  );
}

function drawStraightConnector(
  ctx: CanvasRenderingContext2D,
  rect: DrawingMlPresetGeometryRect
): void {
  if (rect.height === 0) {
    ctx.moveTo(rect.x, rect.y);
    ctx.lineTo(rect.x + rect.width, rect.y);
    return;
  }
  if (rect.width === 0) {
    ctx.moveTo(rect.x, rect.y);
    ctx.lineTo(rect.x, rect.y + rect.height);
    return;
  }
  ctx.moveTo(rect.x, rect.y);
  ctx.lineTo(rect.x + rect.width, rect.y + rect.height);
}

function drawConnector(
  ctx: CanvasRenderingContext2D,
  preset: string,
  rect: DrawingMlPresetGeometryRect
): boolean {
  switch (preset) {
    case "line":
    case "straightConnector1":
    case "bentConnector2":
      drawStraightConnector(ctx, rect);
      return true;
    case "bentConnector3":
      ctx.moveTo(rect.x, rect.y);
      ctx.lineTo(rect.x + rect.width / 2, rect.y);
      ctx.lineTo(rect.x + rect.width / 2, rect.y + rect.height);
      ctx.lineTo(rect.x + rect.width, rect.y + rect.height);
      return true;
    case "bentConnector4":
      ctx.moveTo(rect.x, rect.y);
      ctx.lineTo(rect.x + rect.width * 0.42, rect.y);
      ctx.lineTo(rect.x + rect.width * 0.42, rect.y + rect.height * 0.58);
      ctx.lineTo(rect.x + rect.width, rect.y + rect.height * 0.58);
      ctx.lineTo(rect.x + rect.width, rect.y + rect.height);
      return true;
    case "bentConnector5":
      ctx.moveTo(rect.x, rect.y);
      ctx.lineTo(rect.x + rect.width * 0.32, rect.y);
      ctx.lineTo(rect.x + rect.width * 0.32, rect.y + rect.height * 0.5);
      ctx.lineTo(rect.x + rect.width * 0.68, rect.y + rect.height * 0.5);
      ctx.lineTo(rect.x + rect.width * 0.68, rect.y + rect.height);
      ctx.lineTo(rect.x + rect.width, rect.y + rect.height);
      return true;
    case "curvedConnector2":
      ctx.moveTo(rect.x, rect.y);
      ctx.quadraticCurveTo(
        rect.x + rect.width * 0.5,
        rect.y + rect.height * 0.1,
        rect.x + rect.width,
        rect.y + rect.height
      );
      return true;
    case "curvedConnector3":
      ctx.moveTo(rect.x, rect.y);
      ctx.bezierCurveTo(
        rect.x + rect.width * 0.5,
        rect.y,
        rect.x + rect.width * 0.5,
        rect.y + rect.height,
        rect.x + rect.width,
        rect.y + rect.height
      );
      return true;
    case "curvedConnector4":
      ctx.moveTo(rect.x, rect.y);
      ctx.bezierCurveTo(
        rect.x + rect.width * 0.38,
        rect.y,
        rect.x + rect.width * 0.38,
        rect.y + rect.height * 0.58,
        rect.x + rect.width * 0.62,
        rect.y + rect.height * 0.58
      );
      ctx.bezierCurveTo(
        rect.x + rect.width * 0.86,
        rect.y + rect.height * 0.58,
        rect.x + rect.width,
        rect.y + rect.height * 0.7,
        rect.x + rect.width,
        rect.y + rect.height
      );
      return true;
    case "curvedConnector5":
      ctx.moveTo(rect.x, rect.y);
      ctx.bezierCurveTo(
        rect.x + rect.width * 0.3,
        rect.y,
        rect.x + rect.width * 0.3,
        rect.y + rect.height * 0.5,
        rect.x + rect.width * 0.5,
        rect.y + rect.height * 0.5
      );
      ctx.bezierCurveTo(
        rect.x + rect.width * 0.7,
        rect.y + rect.height * 0.5,
        rect.x + rect.width * 0.7,
        rect.y + rect.height,
        rect.x + rect.width,
        rect.y + rect.height
      );
      return true;
    default:
      return false;
  }
}

export function drawingMlDrawPresetGeometryPath(
  ctx: CanvasRenderingContext2D,
  preset: string | undefined,
  rect: DrawingMlPresetGeometryRect
): boolean {
  if (preset && drawConnector(ctx, preset, rect)) {
    return true;
  }
  const normalized = normalizedPreset(preset);
  if (!normalized) {
    return false;
  }
  if (normalized === "rect") {
    ctx.rect(rect.x, rect.y, Math.max(0, rect.width), Math.max(0, rect.height));
    return true;
  }
  if (normalized === "roundRect") {
    drawRoundedRect(ctx, rect);
    return true;
  }
  if (
    normalized === "ellipse" ||
    normalized === "flowChartConnector" ||
    normalized === "flowChartOr" ||
    normalized === "flowChartSummingJunction"
  ) {
    ctx.ellipse(
      rect.x + rect.width / 2,
      rect.y + rect.height / 2,
      Math.max(0, rect.width / 2),
      Math.max(0, rect.height / 2),
      0,
      0,
      Math.PI * 2
    );
    return true;
  }
  const starCount = starPointCount(normalized);
  if (starCount) {
    drawPolygon(ctx, rect, starPoints(starCount));
    return true;
  }
  switch (normalized) {
    case "decagon":
      drawPolygon(ctx, rect, regularPolygonPoints(10));
      return true;
    case "dodecagon":
      drawPolygon(ctx, rect, regularPolygonPoints(12));
      return true;
    case "can":
      drawCan(ctx, rect);
      return true;
    case "donut":
      drawDonut(ctx, rect);
      return true;
    case "flowChartDelay":
      drawDelay(ctx, rect);
      return true;
    case "flowChartDisplay":
      drawDisplay(ctx, rect);
      return true;
    case "flowChartDocument":
      drawDocument(ctx, rect);
      return true;
    case "flowChartInternalStorage":
    case "flowChartPredefinedProcess":
      ctx.rect(
        rect.x,
        rect.y,
        Math.max(0, rect.width),
        Math.max(0, rect.height)
      );
      return true;
    case "flowChartMultidocument":
      drawMultidocument(ctx, rect);
      return true;
    case "flowChartPunchedTape":
      drawPunchedTape(ctx, rect);
      return true;
    case "flowChartStoredData":
      drawStoredData(ctx, rect);
      return true;
    case "frame":
      drawFrame(ctx, rect);
      return true;
    case "heart":
      drawHeart(ctx, rect);
      return true;
    case "noSmoking":
      drawNoSmoking(ctx, rect);
      return true;
    case "smileyFace":
      drawSmileyFace(ctx, rect);
      return true;
    case "stripedRightArrow":
      drawStripedRightArrow(ctx, rect);
      return true;
    case "sun":
      drawPolygon(ctx, rect, starPoints(16, 0.34));
      return true;
    default:
      break;
  }
  const points = PRESET_POLYGONS[normalized];
  if (points) {
    drawPolygon(ctx, rect, points);
    return true;
  }
  const svgPath = drawingMlPresetGeometrySvgPath(
    normalized,
    rect.width,
    rect.height
  );
  return svgPath ? drawSvgPath(ctx, svgPath, rect.x, rect.y) : false;
}
