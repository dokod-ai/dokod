import {
  BLOCK_GROUP_SELECTOR,
  buildHandDrawnArrowGeometry,
  type ChoiceHighlightLine,
  type HandDrawnArrowGeometry,
  type ScrollViewportBounds,
} from "./choiceQuoteHighlight";

type Point = readonly [number, number];
type Curve = readonly [Point, Point, Point, Point];

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Everything the arrow is routed by, in coordinates relative to the reply. */
export interface ChoiceConnectorLayout {
  readonly quoteEnd: Pick<ChoiceHighlightLine, "x" | "y" | "width" | "height">;
  readonly textFollowsQuote: boolean;
  readonly reply: Box;
  readonly target: Box;
  readonly otherChoices: readonly Box[];
  readonly otherLabels: readonly Box[];
  /** The buttons at the end of the other choices, which the arrow never covers. */
  readonly otherIcons: readonly Box[];
  /** The arrow stays inside this box. */
  readonly bounds: Box;
}

export interface ChoiceConnectorArrow {
  readonly key: string;
  /** `null` when no usable curve reaches the choice. */
  readonly geometry: HandDrawnArrowGeometry | null;
  readonly long: boolean;
}

const TIP_GAP_PX = 3;
const BOUNDS_PAD_PX = 4;
const ROOM_BELOW_CHOICES_PX = 8;
const LONG_ARROW_PX = 140;
/** Where `buildHandDrawnArrowGeometry` puts the ends of the barbs, on average. */
const BARB_LENGTH_PX = 10.5;
const BARB_SPREAD_DEG = 32;
const COARSE_STEPS = 18;
const COARSE_HANDLES = [0.2, 0.45, 0.85] as const;
const FINE_HANDLES = [0.15, 0.25, 0.35, 0.5, 0.7, 0.95] as const;

const FREE = 0;
const REPLY = 1;
const CHOICE = 2;
const LABEL = 3;
const BLOCKED = 4;

function contains(box: Box, x: number, y: number, pad: number): boolean {
  return (
    x > box.left - pad && x < box.right + pad && y > box.top - pad && y < box.bottom + pad
  );
}

function zoneAt(layout: ChoiceConnectorLayout, x: number, y: number): number {
  if (!contains(layout.bounds, x, y, 0) || contains(layout.target, x, y, 2)) return BLOCKED;
  if (layout.otherIcons.some((box) => contains(box, x, y, 3))) return BLOCKED;
  if (contains(layout.reply, x, y, 0)) return REPLY;
  if (layout.otherLabels.some((box) => contains(box, x, y, 2))) return LABEL;
  if (layout.otherChoices.some((box) => contains(box, x, y, 1))) return CHOICE;
  return FREE;
}

function toward(degrees: number, length: number): Point {
  const angle = (degrees * Math.PI) / 180;
  return [Math.cos(angle) * length, Math.sin(angle) * length];
}

/**
 * Lower is better: short, one smooth bend, across the lines of text instead of along
 * them, and away from the labels of the other choices. `null` when it is not usable or
 * already costs more than `limit`.
 */
function curveCost(
  layout: ChoiceConnectorLayout,
  [start, c1, c2, end]: Curve,
  limit: number,
  coarse = false,
): number | null {
  const chordX = end[0] - start[0];
  const chordY = end[1] - start[1];
  const distance = Math.max(1, Math.hypot(chordX, chordY));
  const steps = coarse ? COARSE_STEPS : Math.max(24, Math.min(90, Math.ceil(distance / 5)));
  let cost = 0;
  let turn = 0;
  let netTurn = 0;
  let sharpest = 0;
  let bow = 0;
  let prevX = start[0];
  let prevY = start[1];
  let prevAngle: number | null = null;

  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    const a = u * u * u;
    const b = 3 * u * u * t;
    const c = 3 * u * t * t;
    const d = t * t * t;
    const x = a * start[0] + b * c1[0] + c * c2[0] + d * end[0];
    const y = a * start[1] + b * c1[1] + c * c2[1] + d * end[1];
    const zone = zoneAt(layout, x, y);
    if (zone === BLOCKED) return null;

    const length = Math.hypot(x - prevX, y - prevY) || 0.01;
    const alongText = ((x - prevX) / length) ** 4;
    cost +=
      length *
      (1 +
        (zone === REPLY ? 0.05 + alongText : zone === CHOICE ? 4 : zone === LABEL ? 22 : 0));
    if (cost > limit) return null;

    const angle = Math.atan2(y - prevY, x - prevX);
    if (prevAngle !== null) {
      let delta = angle - prevAngle;
      if (delta > Math.PI) delta -= 2 * Math.PI;
      if (delta < -Math.PI) delta += 2 * Math.PI;
      netTurn += delta;
      turn += Math.abs(delta);
      sharpest = Math.max(sharpest, Math.abs(delta) / length);
    }
    bow = Math.max(
      bow,
      Math.abs((x - start[0]) * chordY - (y - start[1]) * chordX) / distance,
    );
    prevAngle = angle;
    prevX = x;
    prevY = y;
  }

  return (
    cost +
    turn * 16 +
    (turn - Math.abs(netTurn)) * 70 +
    Math.max(0, sharpest - 0.025) * 1500 +
    Math.max(0, sharpest * distance - 3) * 6 +
    Math.max(0, 0.13 * distance - bow) * 1.6
  );
}

/**
 * One hand-drawn stroke from the end of the quote to the edge of its choice.
 */
export function buildChoiceConnectorGeometry(
  layout: ChoiceConnectorLayout,
  seedKey: string,
): { geometry: HandDrawnArrowGeometry; long: boolean } | null {
  const { quoteEnd, target } = layout;
  const quoteRight = quoteEnd.x + quoteEnd.width;
  const starts: Array<{ point: Point; angles: readonly number[]; cost: number }> = [
    {
      point: [quoteRight - 6, quoteEnd.y + quoteEnd.height + 2],
      angles: [10, 35, 60, 90, 120, 150],
      cost: 14,
    },
  ];
  if (!layout.textFollowsQuote) {
    starts.push({
      point: [quoteRight + 6, quoteEnd.y + quoteEnd.height / 2 + 1],
      angles: [-10, 15, 40, 65, 90],
      cost: 0,
    });
  }

  const targetWidth = target.right - target.left;
  const targetMiddle = (target.top + target.bottom) / 2;
  const ends: Array<{ point: Point; angles: readonly number[]; cost: number }> = [
    ...[0.12, 0.3, 0.5, 0.7, 0.88].map((ratio) => ({
      point: [target.left + targetWidth * ratio, target.top - TIP_GAP_PX] as const,
      angles: [50, 70, 90, 110, 130],
      cost: Math.abs(ratio - 0.5) * 16,
    })),
    { point: [target.left - TIP_GAP_PX, targetMiddle], angles: [0, 25, 45], cost: 10 },
    { point: [target.right + TIP_GAP_PX, targetMiddle], angles: [180, 155, 135, 200], cost: 10 },
  ];

  interface Route {
    readonly start: Point;
    readonly startAngle: number;
    readonly end: Point;
    readonly endAngle: number;
    readonly distance: number;
    readonly extra: number;
  }
  const curveOf = (route: Route, out: number, into: number): Curve => {
    const [outX, outY] = toward(route.startAngle, route.distance * out);
    const [inX, inY] = toward(route.endAngle, route.distance * into);
    return [
      route.start,
      [route.start[0] + outX, route.start[1] + outY],
      [route.end[0] - inX, route.end[1] - inY],
      route.end,
    ];
  };

  // Roughly compare every way out and in, then work out the best one of each pair.
  const search = (worstTipZone: number) => {
    const shortlist: Array<{ cost: number; route: Route }> = [];
    for (const end of ends) {
      const heads = end.angles.flatMap((endAngle) => {
        const zone = Math.max(
          ...[-BARB_SPREAD_DEG, BARB_SPREAD_DEG].map((spread) => {
            const [backX, backY] = toward(endAngle + spread, BARB_LENGTH_PX);
            return zoneAt(layout, end.point[0] - backX, end.point[1] - backY);
          }),
        );
        return zone > worstTipZone ? [] : [{ endAngle, cost: zone >= CHOICE ? 40 : 0 }];
      });
      for (const start of starts) {
        const distance = Math.hypot(end.point[0] - start.point[0], end.point[1] - start.point[1]);
        let candidate: { cost: number; route: Route } | null = null;
        for (const { endAngle, cost: headCost } of heads) {
          for (const startAngle of start.angles) {
            const route: Route = {
              start: start.point,
              startAngle,
              end: end.point,
              endAngle,
              distance,
              extra: start.cost + end.cost + headCost,
            };
            for (const out of COARSE_HANDLES) {
              for (const into of COARSE_HANDLES) {
                const limit = candidate ? candidate.cost - route.extra : Infinity;
                const cost = curveCost(layout, curveOf(route, out, into), limit, true);
                if (cost !== null && (!candidate || cost + route.extra < candidate.cost)) {
                  candidate = { cost: cost + route.extra, route };
                }
              }
            }
          }
        }
        if (candidate) shortlist.push(candidate);
      }
    }
    shortlist.sort((a, b) => a.cost - b.cost);

    let best: { cost: number; curve: Curve; route: Route } | null = null;
    for (const { route } of shortlist.slice(0, 6)) {
      for (const out of FINE_HANDLES) {
        for (const into of FINE_HANDLES) {
          const curve = curveOf(route, out, into);
          const cost = curveCost(layout, curve, best ? best.cost - route.extra : Infinity);
          if (cost !== null && (!best || cost + route.extra < best.cost)) {
            best = { cost: cost + route.extra, curve, route };
          }
        }
      }
    }
    return best;
  };
  // Stacked full-width choices leave no other way in than past a label.
  const best = search(CHOICE) ?? search(LABEL);
  if (!best) return null;

  const { end, endAngle, distance } = best.route;
  const [backX, backY] = toward(endAngle, 40);
  const head = buildHandDrawnArrowGeometry(
    end[0] - backX,
    end[1] - backY,
    end[0],
    end[1],
    seedKey,
    0,
  );
  const [start, ...rest] = best.curve.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`);
  return {
    geometry: { ...head, shaft: `M${start}C${rest.join(" ")}` },
    long: distance > LONG_ARROW_PX,
  };
}

function hasTextAfterQuote(host: HTMLElement, range: Range, line: Box): boolean {
  const block = range.endContainer.parentElement?.closest(BLOCK_GROUP_SELECTOR);
  if (!block || !host.contains(block)) return false;
  const rest = range.cloneRange();
  rest.collapse(false);
  rest.setEnd(block, block.childNodes.length);
  if (!rest.toString().trim()) return false;
  const middle = (line.top + line.bottom) / 2;
  return Array.from(rest.getClientRects()).some(
    (rect) =>
      rect.width > 1 && rect.top < middle && rect.bottom > middle && rect.right > line.right,
  );
}

/**
 * Measures the reply and its choices and routes the arrow. `previous` is returned as is
 * while nothing moved relative to the reply, so scrolling neither reroutes nor repaints it.
 */
export function measureChoiceConnector({
  host,
  anchor,
  ranges,
  lines,
  viewportBounds,
  seedKey,
  previous,
}: {
  host: HTMLElement;
  anchor: HTMLElement;
  ranges: readonly Range[];
  lines: readonly ChoiceHighlightLine[];
  viewportBounds: ScrollViewportBounds | null;
  seedKey: string;
  previous: ChoiceConnectorArrow | null;
}): ChoiceConnectorArrow | null {
  // The choices come after the reply, so the last match is the closest one.
  const quoteEnd = lines.at(-1);
  const lastRange = ranges.at(-1);
  const group = anchor.closest<HTMLElement>(".chat-inline-choices");
  if (!quoteEnd || !lastRange || !group || !anchor.isConnected) return null;

  const hostRect = host.getBoundingClientRect();
  const toBox = (rect: Box): Box => ({
    left: rect.left - hostRect.left,
    top: rect.top - hostRect.top,
    right: rect.right - hostRect.left,
    bottom: rect.bottom - hostRect.top,
  });
  const target = toBox(anchor.getBoundingClientRect());
  if (target.right - target.left <= 0) return null;
  const others = Array.from(group.children).filter((element) => element !== anchor);
  const otherChoices = others.map((element) => toBox(element.getBoundingClientRect()));
  const boundsLeft = (viewportBounds?.left ?? 0) - hostRect.left;
  const boundsRight = (viewportBounds?.right ?? window.innerWidth) - hostRect.left;

  const key = [
    seedKey,
    ...[
      hostRect.width,
      hostRect.height,
      boundsLeft,
      boundsRight,
      quoteEnd.x + quoteEnd.width,
      quoteEnd.y,
      ...[target, ...otherChoices].flatMap((box) => [box.left, box.top, box.right, box.bottom]),
    ].map(Math.round),
  ].join();
  if (previous?.key === key) return previous;

  const quoteEndBox: Box = {
    left: hostRect.left + quoteEnd.x,
    top: hostRect.top + quoteEnd.y,
    right: hostRect.left + quoteEnd.x + quoteEnd.width,
    bottom: hostRect.top + quoteEnd.y + quoteEnd.height,
  };
  const connector = buildChoiceConnectorGeometry(
    {
      quoteEnd,
      textFollowsQuote: hasTextAfterQuote(host, lastRange, quoteEndBox),
      reply: { left: 0, top: 0, right: hostRect.width, bottom: hostRect.height },
      target,
      otherChoices,
      otherLabels: others.flatMap((element) =>
        Array.from(element.children, (child) => toBox(child.getBoundingClientRect())),
      ),
      otherIcons: others.flatMap((element) =>
        Array.from(element.querySelectorAll("svg"), (icon) => toBox(icon.getBoundingClientRect())),
      ),
      bounds: {
        left: boundsLeft + BOUNDS_PAD_PX,
        top: -10,
        right: boundsRight - BOUNDS_PAD_PX,
        bottom: Math.max(target.bottom, ...otherChoices.map((box) => box.bottom)) +
          ROOM_BELOW_CHOICES_PX,
      },
    },
    seedKey,
  );
  return { key, geometry: connector?.geometry ?? null, long: connector?.long ?? false };
}

const CARD_ARROW_TIP_GAP_PX = 4;
const CARD_ARROW_ROOM_PX = 36;

/** Boxes share one origin, so moving all of them together keeps the arrow. */
export interface QuoteCardArrowLayout {
  /** The last line of the quote on the card. */
  readonly quoteEnd: Box;
  readonly card: Box;
  readonly target: Box;
  readonly otherChoices: readonly Box[];
  readonly otherLabels: readonly Box[];
  readonly otherIcons: readonly Box[];
  readonly bounds: Box;
}

export interface QuoteCardArrow {
  readonly geometry: HandDrawnArrowGeometry;
  /** Drawn upside down, for a card below the choices. */
  readonly flipped: boolean;
}

function flipBox(box: Box): Box {
  return { left: box.left, right: box.right, top: -box.bottom, bottom: -box.top };
}

/**
 * From the quote on the card around to the right side of its choice. When another choice
 * or the edge of the pane is in the way, it takes the route of an arrow within the reply.
 */
export function buildQuoteCardArrow(
  layout: QuoteCardArrowLayout,
  seedKey: string,
): QuoteCardArrow | null {
  const { quoteEnd, card, target, otherChoices, otherLabels, otherIcons, bounds } = layout;
  const x = quoteEnd.right + 5;
  const y = (quoteEnd.top + quoteEnd.bottom) / 2;
  const tipX = target.right + CARD_ARROW_TIP_GAP_PX;
  const tipY = (target.top + target.bottom) / 2;
  const down = tipY > y ? 1 : -1;
  const swing = Math.min(
    bounds.right - 5,
    Math.max(x + 54, tipX + 40, ...otherChoices.map((box) => box.right + 24)),
  );
  const c1: Point = [swing, y - 3 * down];
  const c2: Point = [swing + 2, tipY - 7 * down];
  const isClear =
    bounds.right - target.right >= CARD_ARROW_ROOM_PX &&
    Array.from({ length: COARSE_STEPS }, (_, i) => (i + 1) / COARSE_STEPS).every((t) => {
      const u = 1 - t;
      const at = (from: number, first: number, second: number, to: number) =>
        u * u * u * from + 3 * u * u * t * first + 3 * u * t * t * second + t * t * t * to;
      const px = at(x, c1[0], c2[0], tipX);
      const py = at(y, c1[1], c2[1], tipY);
      return !otherChoices.some((box) => contains(box, px, py, 4));
    });
  if (isClear) {
    const point = (px: number, py: number) => `${px.toFixed(1)} ${py.toFixed(1)}`;
    const tip = point(tipX, tipY);
    return {
      geometry: {
        shaft: `M${point(x, y)}C${point(...c1)} ${point(...c2)} ${tip}`,
        barbs: [
          `M${point(tipX + 8, tipY - 6 * down)}Q${point(tipX + 5, tipY - 2 * down)} ${tip}`,
          `M${point(tipX + 10, tipY + 3 * down)}L${tip}`,
        ],
        strokeWidth: 2.25,
      },
      flipped: false,
    };
  }

  const flipped = down < 0;
  const place = flipped ? flipBox : (box: Box) => box;
  const line = place(quoteEnd);
  const others = otherChoices.map(place);
  const routedTarget = place(target);
  const reply = place(card);
  const connector = buildChoiceConnectorGeometry(
    {
      quoteEnd: {
        x: line.left,
        y: line.top,
        width: line.right - line.left,
        height: line.bottom - line.top,
      },
      textFollowsQuote: false,
      reply,
      target: routedTarget,
      otherChoices: others,
      otherLabels: otherLabels.map(place),
      otherIcons: otherIcons.map(place),
      bounds: {
        left: bounds.left + BOUNDS_PAD_PX,
        top: reply.top,
        right: bounds.right - BOUNDS_PAD_PX,
        bottom:
          Math.max(routedTarget.bottom, ...others.map((box) => box.bottom)) +
          ROOM_BELOW_CHOICES_PX,
      },
    },
    seedKey,
  );
  return connector && { geometry: connector.geometry, flipped };
}
