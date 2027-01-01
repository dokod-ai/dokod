import DOMPurify from "dompurify";
import {
  detectType,
  forgetTextWidths,
  load as loadDiagramType,
  registered,
  render,
  type DiagramType,
} from "pele/lazy";

export interface RenderedMermaidDiagram {
  readonly svg: string;
  readonly width: number;
  readonly height: number;
}

export interface StandaloneMermaidImage {
  readonly url: string;
  readonly width: number;
  readonly height: number;
}

const RENDER_OPTIONS = {
  // System faces avoid waiting on async web font loading during off-page label measurement.
  fontFamily:
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif",
  fontFamilyMono:
    "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
  fontSize: 12,
  padding: 6,
  autoDirection: false,
  links: false,
  images: false,
  maxEdges: 500,
  limit: 100_000,
  config: {
    flowchart: {
      nodeSpacing: 16,
      rankSpacing: 22,
      padding: 6,
    },
  },
} as const;

const SANITIZE_CONFIG = {
  FORBID_ATTR: ["href", "xlink:href", "src", "srcset"],
  FORBID_TAGS: ["a", "image", "foreignObject", "style", "script"],
  USE_PROFILES: { svg: true, svgFilters: true },
};

const PELE_COLOR_VARIABLES = [
  "--pele-bg",
  "--pele-fg",
  "--pele-muted",
  "--pele-line",
  "--pele-surface",
  "--pele-surface-alt",
  "--pele-border",
  "--pele-accent",
  "--pele-critical",
  ...Array.from({ length: 8 }, (_, index) => `--pele-series-${index + 1}`),
] as const;

const PELE_TEXT_VARIABLES = [
  "--pele-radius",
  "--pele-font",
  "--pele-font-mono",
] as const;

const diagramTypeLoads = new Map<DiagramType, Promise<boolean>>();
let renderCount = 0;

function ensureDiagramType(type: DiagramType): Promise<boolean> {
  if (registered(type)) return Promise.resolve(true);
  let pending = diagramTypeLoads.get(type);
  if (!pending) {
    pending = loadDiagramType(type).catch((err) => {
      diagramTypeLoads.delete(type);
      throw err;
    });
    diagramTypeLoads.set(type, pending);
  }
  return pending;
}

function safeDetectType(source: string): DiagramType | null {
  try {
    return detectType(source);
  } catch {
    return null;
  }
}

export async function renderMermaidDiagram(
  source: string,
  idPrefix: string,
): Promise<RenderedMermaidDiagram | null> {
  const trimmed = source.trim();
  if (!trimmed) return null;
  const type = safeDetectType(trimmed);
  if (type) {
    await ensureDiagramType(type);
  }
  renderCount += 1;
  if (renderCount % 500 === 0) {
    forgetTextWidths();
  }
  const drawn = render(trimmed, { ...RENDER_OPTIONS, idPrefix });
  const svg = DOMPurify.sanitize(drawn.svg, SANITIZE_CONFIG);
  if (!svg) return null;
  return {
    svg,
    width: Math.ceil(drawn.width),
    height: Math.ceil(drawn.height),
  };
}

/**
 * Resolve every active `--pele-*` variable on the live inline SVG into literal
 * values so a standalone `data:image/svg+xml` image stays readable on the
 * lightbox scrim and in copied PNGs without access to page stylesheets.
 */
export function toStandaloneMermaidDataUrl(
  svg: SVGSVGElement,
): StandaloneMermaidImage | null {
  const viewBox = svg
    .getAttribute("viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (!viewBox || viewBox.length !== 4 || !viewBox.every(Number.isFinite)) {
    return null;
  }
  const [x, y, boxWidth, boxHeight] = viewBox as [number, number, number, number];
  if (boxWidth <= 0 || boxHeight <= 0) return null;

  const width = Math.ceil(boxWidth);
  const height = Math.ceil(boxHeight);
  const clone = svg.cloneNode(true) as SVGSVGElement;

  const host = svg.parentElement ?? document.body;
  const probe = document.createElement("span");
  probe.hidden = true;
  host.append(probe);
  let surface = "";
  try {
    const probeStyle = getComputedStyle(probe);
    for (const name of PELE_COLOR_VARIABLES) {
      probe.style.color = "";
      probe.style.color = `var(${name})`;
      const resolved = probeStyle.color;
      if (resolved) {
        clone.style.setProperty(name, resolved);
        if (name === "--pele-bg") surface = resolved;
      }
    }
    const svgStyle = getComputedStyle(svg);
    for (const name of PELE_TEXT_VARIABLES) {
      const value = svgStyle.getPropertyValue(name).trim();
      if (value && !value.includes("var(")) {
        clone.style.setProperty(name, value);
      } else if (name === "--pele-radius") {
        probe.style.borderTopLeftRadius = `var(${name})`;
        const radius = probeStyle.borderTopLeftRadius;
        if (radius) clone.style.setProperty(name, radius);
      } else if (name === "--pele-font" || name === "--pele-font-mono") {
        probe.style.fontFamily = `var(${name})`;
        const family = probeStyle.fontFamily;
        if (family) clone.style.setProperty(name, family);
      }
    }
    if (!surface) {
      surface = getComputedStyle(document.body).backgroundColor;
    }
  } finally {
    probe.remove();
  }

  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  clone.setAttribute("viewBox", `${x} ${y} ${width} ${height}`);
  clone.style.removeProperty("max-width");
  clone.style.removeProperty("height");

  if (surface) {
    const bgRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    bgRect.setAttribute("x", String(x));
    bgRect.setAttribute("y", String(y));
    bgRect.setAttribute("width", String(width));
    bgRect.setAttribute("height", String(height));
    bgRect.setAttribute("fill", surface);
    bgRect.setAttribute("stroke", "none");
    clone.insertBefore(bgRect, clone.firstChild);
  }

  const serialized = new XMLSerializer().serializeToString(clone);
  return {
    url: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(serialized),
    width,
    height,
  };
}
