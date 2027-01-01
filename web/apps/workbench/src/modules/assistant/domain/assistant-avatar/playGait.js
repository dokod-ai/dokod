// How doko walks, runs and stands while it plays. Every outline depends on the
// phase of the step alone and nothing drifts with the clock, so a cat that has
// stopped keeps one picture and the play layer can leave it on the screen.

const { sin, cos, tanh, max, min, abs, exp, PI } = Math;
const TAU = 2 * PI, LINKS = 18;
const ss = t => (t = max(0, min(1, t)), t * t * (3 - 2 * t));
const clamp = (v, lo, hi) => max(lo, min(hi, v));
const wave = x => cos(TAU * x);
const turnOf = a => ((a + PI) % TAU + TAU) % TAU - PI;
const near = (ph, at, r) => {
  const x = ((ph - at + .5) % 1 + 1) % 1 - .5;
  return abs(x) < r ? .5 + .5 * cos(PI * x / r) : 0;
};
const chain = f => Array.from({ length: LINKS }, (_, i) => f(i / (LINKS - 1)));

// Ground units per step, and how step length and rate share the speed.
const WALK = { base: 114.7, stretch: 1.9, longest: 1.3, top: 3, slowest: 0, calm: 1.15, shrink: .42 };
const RUN = { base: 263.9, stretch: 2.6, longest: 1.36, top: 4, slowest: 1.5, calm: 2, shrink: .22 };

// 1 facing right, -1 facing left, 1 towards the page and -1 away from it.
const facing = yaw => sin(yaw) * abs(sin(yaw));
// Seen from behind the head stays put, or the patches on the cheeks flicker.
const steady = (yaw, k) => k + (1 - k) * ss(-sin(yaw) / .45);

// The tail rises, then rolls back into one turn. Seen from the front or from
// behind it leans to a side, where the body does not hide it.
function curl(u, side, face, { lift = 0, wag = 0, out = 0, lean = 1.05 } = {}) {
  return [
    2.6 - 1.05 * ss(u / .26) + 4.5 * max(0, u - .17) ** 1.4 + lift,
    wag - .05,
    (lean * side * face - out * abs(face)) * ss(u / .5),
  ];
}

function foot(pose, name, ph, { on, reach, f, r, up, lift, turn, ease }) {
  const t = (ph % 1 + 1) % 1, x = max(0, (t - on) / (1 - on));
  const s = reach * (on / 2 - t + ss(x)), rise = sin(PI * x ** ease) ** 1.1 || 0;
  pose[name + "f"] = f + s * cos(turn);
  pose[name + "r"] = r - s * sin(turn);
  pose[name + "u"] = 12 - lift + rise * (up + lift);
}

// Both paws of a side step together, the rump rolls and the head stays level.
function walk(ph, st, yaw, amp, side) {
  const a = ph * TAU, gate = sin(yaw) ** 2, face = facing(yaw), sway = sin(a + .5) * amp;
  const turn = side * (.12 - .3 * face) + (.21 + .08 * gate) * sway;
  const hip = wave(2 * ph - .36), chest = wave(2 * ph - .5), pose = {};
  const step = { on: .6, reach: WALK.base * st, lift: 0, turn, ease: .8 };
  foot(pose, "bl", ph, { ...step, f: -44, r: -20, up: 17 });
  foot(pose, "fl", ph - .1, { ...step, f: 32, r: -17, up: 19 });
  foot(pose, "br", ph - .5, { ...step, f: -44, r: 20, up: 17 });
  foot(pose, "fr", ph - .6, { ...step, f: 32, r: 17, up: 19 });
  Object.assign(pose, {
    hf: -41, cf: 26, kf: 50 + 1.6 * chest, hu: 61 + 3.4 * hip * amp, cu: 62 + 2.2 * chest * amp,
    ku: 111 + 2.4 * wave(2 * ph - .62), arch: 4, hl: -.05 * sway - side * .02, hp: .015 * chest, ear: .04, pup: .5,
  });
  return { pose, turn, look: -turn * steady(yaw, .75), tail: chain(u => curl(u, side, face, {
    lift: .1 * wave(2 * ph - .4 - .3 * u) * (.4 + .6 * u),
    wag: -.2 * sin(a + .2 - 1.7 * u) * amp * (.35 + .65 * u),
    out: -.14 * sin(a - 1.7 * u) * amp, lean: 1.2,
  })) };
}

// Three beats and a float, the rump swung out.
function run(ph, st, yaw, amp, side) {
  const a = ph * TAU, gate = sin(yaw) ** 2, face = facing(yaw), lift = 14 * near(ph, .8, .21);
  const turn = side * (.36 - .5 * max(0, face)) + (.24 + .1 * gate) * amp * sin(a + .3);
  const hip = wave(ph - .75), chest = wave(ph - .94), pose = {};
  const step = { on: .27, reach: RUN.base * st, lift, turn, ease: .85 };
  foot(pose, "bl", ph, { ...step, f: -42, r: -21, up: 20 });
  foot(pose, "br", ph - .15, { ...step, f: -34, r: 21, up: 24 });
  foot(pose, "fl", ph - .17, { ...step, f: 28, r: -18, up: 21 - 9 * gate });
  foot(pose, "fr", ph - .33, { ...step, f: 42, r: 18, up: 21 - 9 * gate });
  Object.assign(pose, {
    hf: -36, cf: 23, kf: 53 + 2 * chest, hu: 62 + 8 * hip, cu: 60 + 9 * chest, ku: 104 + 8 * wave(ph - .99),
    arch: 8 - 3 * hip, hp: .07 * chest, hl: side * -.07 + .06 * hip, ear: .08 + .13 * wave(ph - .58), pup: .87, lift,
  });
  return { pose, turn, look: -turn * steady(yaw, .4), tail: chain(u => curl(u, side, face, {
    lift: .17 * wave(ph - .34 * u), wag: .06 * wave(ph - .23 * u), out: .12 * sin(a - u * 2),
  })) };
}

function stand(yaw, side) {
  const face = facing(yaw), turn = side * -.2 * face;
  return { turn, look: -turn * steady(yaw, .75), tail: chain(u => curl(u, side, face, { lean: 1.2 })) };
}

// Jumping at the light, stretching awake and diving home keep the same curl. It drops while the cat
// crouches, trails in the jump and comes back up after the landing.
const CURLED = new Set(["pounce", "wake", "dive"]);
function act(name, t, yaw, side) {
  const band = (a, b, c, d) => ss((t - a) / (b - a)) * (1 - ss((t - c) / (d - c)));
  const lift = name === "pounce" ? .42 * band(0, .16, .5, .62) + .3 * band(.54, .7, .8, .98)
    : name === "wake" ? -.16 * band(.75, 1.15, 1.6, 2.05) : 0;
  return { turn: 0, look: 0, tail: chain(u => curl(u, side, facing(yaw), { lift: lift * (1 - .4 * u), lean: 1.2 })) };
}

/** The pose at one point of a step, for finding the point closest to where the paws are. */
export const stepPose = (running, ph, yaw) => (running ? run : walk)(ph, 1.1, yaw, 1, cos(yaw) < 0 ? -1 : 1).pose;

/**
 * What the gait lays over the rig: the swing of the body, the head that keeps
 * looking at the light, and one tail through every pose. A new pose starts from
 * what is on the screen, and the difference is eased out.
 */
export class Carriage {
  amp = 1;
  lag = 0;
  shown = { turn: 0, look: 0, tail: null };

  /** Moves the cat's step on by the distance covered, longer steps first, then quicker ones. */
  stride(cat, dt, speed) {
    const running = cat.go === "run", M = running ? RUN : WALK;
    const st = clamp(speed / (M.base * M.stretch), 1, M.longest), need = speed / (M.base * st);
    cat.slip = ss((need / M.top - 1) / .35);
    const rate = max(min(need, M.top * (1 + .18 * cat.slip)), M.slowest);
    cat.ph += (abs(cat.fwd) > .35 * speed && cat.fwd < 0 ? -1 : 1) * rate * dt;
    const amp = 1 / (1 + max(0, rate - M.calm) * M.shrink);
    this.amp += (amp - this.amp) * (1 - exp(-dt * 8));
    this.step = (running ? run : walk)(cat.ph, st, cat.yaw, this.amp, this.side ?? tanh(2.6 * cos(cat.yaw) + .5));
    return this.step.pose;
  }

  /** How far the body is turned away from the way it goes. */
  turn(cat, dt) {
    // Change sides only once well past the front or the back, so the tail does not stop behind the body.
    const q = cos(cat.yaw);
    this.goal = this.goal == null ? (q < 0 ? -1 : 1) : q > .22 ? 1 : q < -.22 ? -1 : this.goal;
    this.side ??= this.goal;
    this.side += (this.goal - this.side) * (1 - exp(-dt * 7));
    if (abs(this.goal - this.side) < 2e-3) this.side = this.goal;

    const curled = CURLED.has(cat.state) && !(cat.state === "wake" && cat.t < .6);
    const seated = !cat.busy && cat.seat !== "stand";
    this.resting = seated || cat.busy && !curled;
    // Lying down can be cut short, so waking and washing start from the drawn tail as well.
    const around = cat.state === "wake" || cat.state === "lick" ? cat.state + "-rest" : seated && q < 0 ? "rest-" : "rest";
    const key = this.resting ? around : cat.busy ? cat.state : cat.go;
    const to = this.pose = this.resting ? { turn: 0, look: 0 }
      : cat.busy ? act(cat.state, cat.t, cat.yaw, this.side)
      : cat.go === "idle" ? stand(cat.yaw, this.side) : this.step;
    const was = this.shown;
    if (key !== this.key) {
      this.key = key;
      this.off = { t: 0, turn: was.turn - to.turn, look: was.look - to.look, tail: null };
    }
    const { off } = this;
    off.t += dt;
    const k = off.t > 1.5 ? 0 : (1 + 17 * off.t) * exp(-17 * off.t);
    was.turn = to.turn + off.turn * k;
    was.look = to.look + off.look * k;
    return was.turn;
  }

  /** `rest` is the tail of a pose that lies around the body. */
  tail(cat, dt, rest) {
    const { off, resting } = this;
    // Through a turn the tail follows from its root to its tip.
    this.lag += (clamp(cat.w * .045, -.45, .45) - this.lag) * (1 - exp(-dt * 9));
    if (abs(this.lag) < 1e-3) this.lag = 0;
    const goal = (resting ? rest : this.pose.tail).map(([e, y, r], i) => [e, y + this.lag * i / (LINKS - 1), r]);
    if (!off.tail) {
      // Measure the sideways angle along the chain, so that the whole tail unrolls the same way.
      const from = this.shown.tail || goal;
      let d = 0;
      off.tail = goal.map((q, i) => {
        const e = from[i][1] - q[1];
        d = i ? d + turnOf(e - d) : turnOf(e);
        return [from[i][0] - q[0], d, from[i][2] - q[2]];
      });
    }
    return this.shown.tail = goal.map((q, i) => {
      const u = i / (LINKS - 1), W = resting ? 12 - 5.5 * u : 16 - 7 * u;
      const k = off.t > 1.9 ? 0 : (1 + W * off.t) * exp(-W * off.t);
      return q.map((x, j) => x + off.tail[i][j] * k);
    });
  }
}

/**
 * Remembers the last picture of the play layer. Differences the eye cannot see,
 * a twentieth of a pixel or a small fraction of a degree, count as none.
 */
export class Picture {
  last = [];
  forget() {
    this.last = [];
  }
  /** Whether the cat would be drawn exactly as it already is. */
  same(place, pose, view) {
    const k = [...place, view.edge, view.shadow, view.dpr, view.lap?.k ?? 0, view.lap?.open ?? 0];
    // Lengths and radii are in units of .4 pixels, everything else in radians or fractions.
    for (const n in pose) k.push(Math.round(pose[n] * (/^(?:h[fur]|c[fur]|k[fu]|arch|lift|(?:f|b)[lr][fur])$/.test(n) ? 12 : 300)));
    for (const n of ["yaw", "pitch", "bend", "lookYaw", "lookPitch", "px", "py", "lid", "hs"]) k.push(Math.round((view[n] || 0) * 250));
    for (const n in view.eye) k.push(Math.round(view.eye[n] * 8));
    for (const link of view.tail) for (const a of link) k.push(Math.round(a * 200));
    const { last } = this;
    if (k.length === last.length && k.every((v, i) => v === last[i])) return true;
    this.last = k;
    return false;
  }
}
