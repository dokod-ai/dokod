/**
 * Coats for the persona cats: colours and markings only. Every cat has doko's own face, so no eye
 * or other facial feature belongs here; the rig draws the eyes on top, in the cat's own colour from
 * `EYE_INK` in `flowAppearance.ts`. Markings are the approved
 * source heads, kept in source coordinates (x right, y down, ears near 0, chin near 155) and placed
 * on doko's own head, so every cat shares one rig, camera and timing. doko's black coat ("01") has
 * no entry: the rig draws it itself. Canvas colours here belong to the illustration, not to the UI
 * palette.
 */

const FLAT = 10;

/** Flattens a path of absolute M L H V C Q Z commands, one point list per subpath. */
export function flatten(d) {
  const tokens = d.match(/[MLHVCQZ]|-?\d*\.?\d+/g);
  const paths = [];
  let points = null, command = "", x = 0, y = 0, i = 0;
  const next = () => Number(tokens[i++]);
  const line = (X, Y) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(X - x, Y - y) / FLAT));
    for (let n = 1; n <= steps; n++) points.push([x + (X - x) * n / steps, y + (Y - y) * n / steps]);
    x = X; y = Y;
  };
  while (i < tokens.length) {
    if (/[A-Z]/.test(tokens[i])) command = tokens[i++];
    if (command === "Z") { line(...points[0]); continue; }
    if (command === "M") {
      x = next(); y = next();
      points = [[x, y]];
      paths.push(points);
      command = "L";
    } else if (command === "L") line(next(), next());
    else if (command === "H") line(next(), y);
    else if (command === "V") line(x, next());
    else {
      const a = [x, y], b = [next(), next()], c = [next(), next()];
      const e = command === "C" ? [next(), next()] : null;
      for (let n = 1; n <= FLAT; n++) {
        const t = n / FLAT, v = 1 - t;
        points.push([0, 1].map(k => e
          ? v * v * v * a[k] + 3 * v * v * t * b[k] + 3 * v * t * t * c[k] + t * t * t * e[k]
          : v * v * a[k] + 2 * v * t * b[k] + t * t * c[k]));
      }
      [x, y] = e || c;
    }
  }
  return paths;
}

const flip = points => points.map(([x, y]) => [-x, y]);

/** Markings that leave the drawn head carry on round the cheek when the head turns. */
const reach = points => points.map(([x, y]) => [Math.abs(x) < 104 ? x : Math.sign(x) * 150, y]);
const cut = (d, extra) => extra?.ear ? flatten(d) : flatten(d).map(reach);
const both = (d, fill, extra) => cut(d, extra).flatMap(points =>
  [points, flip(points)].map(p => ({ points: p, fill, ...extra })));
const one = (d, fill, extra) => cut(d, extra).map(points => ({ points, fill, ...extra }));
const EAR = { ear: true };

export const CAT_COATS = Object.freeze({
  // Curious: one unbroken deep slate, dark enough for the honey eyes, over a pale blue underside that
  // starts just below them.
  "02": {
    fur: "#2E4366", line: "#1B2945", rim: null, toe: "#3F5F94", pad: "#162440",
    marks: [
      ...both("M-73 35 Q-73 20 -68 17 Q-62 14 -49 22 Q-61 25 -73 35", "#162440", EAR),
      ...one("M-119 110 C-82 119 -46 120 0 118 C46 116 88 112 119 97 V170 H-119Z", "#A9C7F1"),
    ],
    body: {
      torso: "#2C4062", haunch: ["#263857"], shade: "162440", mitt: "#6D8CBF",
      left: ["#2C4062", "#6D8CBF"], right: ["#263857", "#6D8CBF"],
      tail: ["#23344F"],
    },
  },
  // Imaginative: cream coat with plum mask, ears, paws and tail.
  "03": {
    fur: "#FFDEA1", line: "#C98F5C", rim: "#E7BC7C", toe: "#8A5A6B", pad: "#B77C86",
    marks: [
      ...both("M-106 64 Q-55 43 -40 10 L-68 -12 H-109Z", "#482534", EAR),
      ...one("M-80 87 C-80 65 -60 45 -39 45 C-19 45 -16 55 -2 55 C13 55 17 46 33 46 C59 46 76 62 76 85 C76 118 43 135 -2 135 C-50 135 -80 117 -80 87Z", "#482534"),
    ],
    body: {
      torso: "#FFDEA5", haunch: ["#F5C889"], shade: "A8663C", mitt: "#472337",
      left: ["#F5C889", "#472337"], right: ["#FFDEA5", "#472337"],
      tail: ["#321729"],
    },
  },
  // Candid: orange tabby with rust stripes and cream paws. The small golden marking is fur on the
  // lower face, below the eyes.
  "04": {
    fur: "#E76B2F", line: "#A8401F", rim: null, toe: "#C98A4B", pad: "#B44A2B",
    marks: [
      ...both("M-92 56 C-69 43 -61 30 -36 17 L-93 -17Z", "#B44A2B", EAR),
      ...both("M-81 40 Q-81 29 -76 15 Q-63 18 -55 25 Q-69 30 -81 40Z", "#FFE7AB", EAR),
      ...one("M-116 109 Q-91 122 -71 120 C-46 118 -32 112 0 112 C32 112 46 118 71 120 Q91 122 116 109 L108 172 H-116Z", "#FFB544"),
      ...both("M-112 60 Q-71 58 -67 68 Q-63 78 -109 79Z", "#B44A2B"),
      ...both("M-37 6 C-34 29 -23 47 -14 43 Q-6 39 -16 8Z", "#B44A2B"),
    ],
    body: {
      torso: "#E8642E", haunch: ["#942C1D"], shade: "6E2415", mitt: "#FFE7B2",
      left: ["#E8642E", "#FFE7B2"], right: ["#D9561F", "#FFE7B2"], bib: ["#F28D31", "#FFD08B"],
      tail: ["#B54227", [22, "#FFA642"], [32, "#B54227"], [44, "#E8642E"], [58, "#B54227"], [72, "#E8642E"]],
    },
  },
  // Warm: grey and white. The grey runs down the viewer's right cheek, outside the eye.
  "07": {
    fur: "#99ABCE", line: "#8C9FC2", rim: "#C3CEE2", toe: "#A9B7D0", pad: "#F2A9A4",
    marks: [
      ...both("M-81 42 Q-81 22 -76 18 Q-72 15 -54 27 Q-68 31 -81 42Z", "#FFD2CE", EAR),
      ...one("M-117 82 C-81 76 -85 52 -42 56 C-21 58 -11 27 0 28 C10 29 7 51 24 52 C56 51 81 60 82 86 C84 108 90 122 118 120 L115 161 H-120Z", "#FFFFFA"),
      ...one("M-45 6 Q-43 33 -32 32 Q-27 32 -28 6Z", "#748DB0"),
      ...one("M16 7 Q18 40 28 40 Q36 42 34 9Z", "#748DB0"),
    ],
    body: {
      torso: "#ACBCD3", haunch: ["#BECADD"], shade: "6F83A8", mitt: "#F6F7FF",
      left: ["#F6F7FF", "#F6F7FF"], right: ["#E6ECF8", "#F6F7FF"], chest: "#F6F7FF",
      tail: ["#8EA4C7", [29, "#FCFAF6"]],
    },
  },
  // Playful: calico. Orange patch on the viewer's left, navy on the right.
  "08": {
    fur: "#FFFDF5", line: "#CDBFA6", rim: "#DDD0B8", toe: "#D9BFA2", pad: "#E8596C",
    marks: [
      ...one("M-116 100 C-94 70 -77 84 -62 95 C-42 108 -21 108 -24 79 C-26 53 -1 34 4 6 L-12 -7 H-118Z", "#FF8528"),
      ...one("M18 -5 C25 28 9 41 32 53 C55 65 73 48 105 82 L112 -12Z", "#1B2036"),
      ...one("M-104 52 L-36 24 L-34 2 L-62 -20 H-112Z", "#FF8528", EAR),
      ...one("M104 52 L36 24 L34 2 L62 -20 H112Z", "#1B2036", EAR),
      ...one("M-77 40 Q-78 26 -74 17 Q-71 12 -55 27 Q-64 30 -77 40Z", "#FFE39F", EAR),
      ...one("M78 40 Q78 22 75 17 Q72 11 55 26 Q68 30 78 40Z", "#FF6367", EAR),
    ],
    body: {
      torso: "#FFFCF1", haunch: ["#FF8020", "#192138"], shade: "A08A66", mitt: "#FFFCF1",
      left: ["#FF8020", "#FFE4C3"], right: ["#FFFCF1", "#FFFCF1"],
      tail: ["#192138", [29, "#FFFCF1"]],
    },
  },
});

/** Source x to doko's head, whose local axes run towards the viewer's left and up. */
const WIDE = 0.62;
const knots = [[-40, 116], [3, 80], [16, 58], [84, -5], [156, -57]];
function headLine(y) {
  let i = 1;
  while (i < knots.length - 1 && y > knots[i][0]) i++;
  const [a, A] = knots[i - 1], [b, B] = knots[i];
  return A + (B - A) * (y - a) / (b - a);
}

/** Tip, inner root and outer root of a source ear on the viewer's right. */
const EAR_ROOTS = [[74, 2], [38, 20], [87, 47]];
function earMap(side, [tip, inner, outer]) {
  const [t, i, o] = EAR_ROOTS.map(([x, y]) => [x * side, y]);
  const ax = i[0] - t[0], ay = i[1] - t[1], bx = o[0] - t[0], by = o[1] - t[1], det = ax * by - bx * ay;
  return ([x, y]) => {
    const px = x - t[0], py = y - t[1], u = (px * by - bx * py) / det, v = (ax * py - px * ay) / det;
    return [tip[0] + u * (inner[0] - tip[0]) + v * (outer[0] - tip[0]),
      tip[1] + u * (inner[1] - tip[1]) + v * (outer[1] - tip[1])];
  };
}

/** Whether the inside of an ear is towards the viewer. It closes to a line before the back shows. */
function earOpen(side, [tip, inner, outer]) {
  const turn = (t, i, o) => (i[0] - t[0]) * (o[1] - t[1]) - (i[1] - t[1]) * (o[0] - t[0]);
  return turn(tip, inner, outer) * turn(...EAR_ROOTS.map(([x, y]) => [x * side, y])) > 0;
}

/**
 * The parts of a marking on the near side of a turned head. Where its outline goes over the edge of
 * the head, it follows that edge, the way round the marking runs, to the next place one comes back.
 */
function nearSide(points, pos, [cx, cy]) {
  const drawn = points.map(p => pos(...p)), n = points.length;
  const seen = i => drawn[(i + n) % n][2] >= 0;
  const start = drawn.findIndex((_, i) => seen(i) && !seen(i - 1));
  if (start < 0) return seen(0) ? [drawn] : [];
  const edge = (from, to) => {
    let a = points[from % n], b = points[to % n];
    for (let step = 0; step < 6; step++) {
      const middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (pos(...middle)[2] >= 0) a = middle;
      else b = middle;
    }
    return pos(...a);
  };
  const angle = ([x, y]) => Math.atan2(y - cy, x - cx);
  const runs = [];
  for (let i = start; i < start + n; i++) {
    if (!seen(i)) continue;
    if (!seen(i - 1)) runs.push({ line: [edge(i, i + n - 1)] });
    const run = runs.at(-1);
    run.line.push(drawn[i % n]);
    if (!seen(i + 1)) run.line.push(edge(i, i + 1));
  }
  for (const run of runs) [run.from, run.to] = [angle(run.line[0]), angle(run.line.at(-1))];
  const full = 2 * Math.PI, slack = 0.1;
  const way = Math.sign(points.reduce((sum, [x, y], i) => sum + x * points[(i + 1) % n][1] - points[(i + 1) % n][0] * y, 0));
  // Leaving and coming back at one place can measure as a hair backwards, which is not a full turn.
  const sweep = (run, next) => (((next.from - run.to) * way + slack) % full + full) % full - slack;
  const shapes = [];
  while (runs.length) {
    const first = runs[0], shape = [];
    for (let run = first; run;) {
      runs.splice(runs.indexOf(run), 1);
      const next = [first, ...runs].reduce((best, other) => sweep(run, other) < sweep(run, best) ? other : best);
      const turn = way * sweep(run, next);
      shape.push(...run.line);
      // Outside the head, where the clip cuts it to the silhouette.
      for (let s = 0; s <= 8; s++) {
        const at = run.to + turn * s / 8;
        shape.push([cx + 130 * Math.cos(at), cy + 130 * Math.sin(at)]);
      }
      run = next === first ? null : next;
    }
    shapes.push(shape);
  }
  return shapes;
}

/**
 * Paints the markings on a head already filled with the coat's fur, before the rig draws the eyes.
 * `pos` projects a point of doko's head to [x, y, facing]; `ears` holds the drawn ears as
 * [tip, inner root, outer root], viewer's left first. A head that turns all the way round
 * also gives its `centre`.
 */
export function paintMarks(g, coat, { pos, clip, ears, centre }) {
  // The crown has turned away: only the back of the head shows.
  const front = pos(0, -4)[2];
  if (!centre && front <= -0.35) return;
  // The back of the head is plain. What is left at its edge fades on the way there, the ears first.
  const fade = gone => centre ? Math.max(0, Math.min(1, (front - gone) / 0.25)) : 1;
  const inside = fade(-0.35), onFace = fade(-0.55);
  if (!onFace) return;
  const earAt = [earMap(-1, ears[0]), earMap(1, ears[1])];
  const open = ears.map((ear, i) => !centre || inside > 0 && earOpen(i ? 1 : -1, ear));
  const alpha = g.globalAlpha;
  g.save();
  g.clip(clip);
  for (const { points, fill, ear } of coat.marks) {
    const side = points[0][0] < 0 ? 0 : 1;
    if (ear && !open[side]) continue;
    const onHead = ([x, y]) => [-x * WIDE, headLine(y)];
    const shapes = ear ? [points.map(earAt[side])]
      : centre ? nearSide(points.map(onHead), pos, centre) : [points.map(p => pos(...onHead(p)))];
    if (!shapes.length || !ear && !centre && shapes[0].every(p => p[2] < -0.12)) continue;
    g.beginPath();
    for (const shape of shapes) {
      shape.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.closePath();
    }
    g.fillStyle = fill;
    g.globalAlpha = alpha * (ear ? inside : onFace);
    g.fill();
  }
  g.restore();
}

/** A flat fill that changes colour at set distances from a point, such as a paw or a tail tip. */
function rings(g, x, y, base, list, unit = 1) {
  if (!list.length) return base;
  const reach = list.at(-1)[0] * unit + 2;
  const paint = g.createRadialGradient(x, y, 0, x, y, reach);
  const soft = 1.1 / reach;
  let from = 0;
  for (const [radius, colour] of list) {
    const to = radius * unit / reach;
    paint.addColorStop(Math.min(1, from), colour);
    paint.addColorStop(to, colour);
    from = to + soft;
  }
  paint.addColorStop(Math.min(1, from), base);
  paint.addColorStop(1, base);
  return paint;
}

/** Bands count from the outer end of the tail. `back` is a point nearer its root. */
export function tailPaint(g, coat, tip, back, radius) {
  const dx = tip[0] - back[0], dy = tip[1] - back[1], long = Math.hypot(dx, dy) || 1;
  return rings(g, tip[0] + dx / long * radius, tip[1] + dy / long * radius, coat.body.tail[0], coat.body.tail.slice(1));
}

/** `left` and `right` are the cat's own, so the calico's orange foreleg never changes sides. */
export function legPaint(g, coat, side, [x, y], reach) {
  const [upper, paw] = coat.body[side];
  return upper === paw ? upper : rings(g, x, y, upper, [[reach, paw]]);
}

function patch(g, path, x, y, r, colour) {
  const paint = g.createRadialGradient(x, y, 0, x, y, r);
  paint.addColorStop(0.76, colour);
  paint.addColorStop(1, colour + "00");
  g.fillStyle = paint;
  g.fill(path);
}

/** Torso with its haunch and chest patches, inside an already projected silhouette. */
export function paintTorso(g, coat, path, { hip, chest, unit = 1 }) {
  const { torso, haunch, chest: front, bib } = coat.body;
  g.fillStyle = torso;
  g.fill(path);
  patch(g, path, hip[0], hip[1], 50 * unit, haunch[0]);
  if (haunch[1]) patch(g, path, hip[0] + 34 * unit * (hip[0] < chest[0] ? -1 : 1), hip[1] + 14 * unit, 34 * unit, haunch[1]);
  if (front) patch(g, path, chest[0], chest[1], 44 * unit, front);
  if (bib) {
    g.save();
    g.clip(path);
    for (const [n, colour] of bib.entries()) {
      const w = (n ? 17 : 36) * unit, h = (n ? 20 : 38) * unit;
      g.beginPath();
      g.moveTo(chest[0] - w, chest[1] - 60 * unit);
      g.lineTo(chest[0] + w, chest[1] - 60 * unit);
      g.quadraticCurveTo(chest[0] + w * 0.8, chest[1], chest[0], chest[1] + h);
      g.quadraticCurveTo(chest[0] - w * 0.8, chest[1], chest[0] - w, chest[1] - 60 * unit);
      g.fillStyle = colour;
      g.fill();
    }
    g.restore();
  }
}
