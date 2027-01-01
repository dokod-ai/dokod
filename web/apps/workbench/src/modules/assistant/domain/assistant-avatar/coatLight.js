// One coverage field for the final frame. A paw next to a cheek, the laptop
// or another paw occludes the grazing light, even before the shapes touch.
// Only RGB inside the coat changes. Do not dilate the silhouette or its alpha.
let alpha = new Float32Array(0), band = alpha, wide = alpha;
const clamp = x => Math.max(0, Math.min(x, 1));
const soft = x => (x = clamp(x), x * x * (3 - 2 * x));
const near = (a, i, s) =>
  (20 * a[i] + 15 * (a[i-s] + a[i+s]) + 6 * (a[i-2*s] + a[i+2*s]) + a[i-3*s] + a[i+3*s]) / 64;
const far = (a, i, s) =>
  .04 * (5 * a[i] + 4 * (a[i-2*s] + a[i+2*s]) + 3 * (a[i-4*s] + a[i+4*s])
    + 2 * (a[i-6*s] + a[i+6*s]) + a[i-8*s] + a[i+8*s]);

/** The two radii and the directional response are those of the 2x portrait. */
export function lightFur({ data, width: w, height: h }) {
  const n = w * h;
  if (alpha.length < n) {
    alpha = new Float32Array(n);
    band = new Float32Array(n);
    wide = new Float32Array(n);
  }
  // Most of the rail and play layer is transparent. Locate the occupied
  // span on each scanline before evaluating either kernel.
  band.fill(0, 0, n);
  wide.fill(0, 0, n);
  for (let row = 0; row < n; row += w) {
    let left = row + w, right = row;
    for (let i = row; i < row+w; ++i) {
      const a = data[4*i+3];
      alpha[i] = a / 255;
      if (a) {
        if (i < left) left = i;
        right = i;
      }
    }
    for (let i = Math.max(row+8, left-8), end = Math.min(row+w-8, right+9); i < end; ++i) {
      band[i] = near(alpha, i, 1);
      wide[i] = far(alpha, i, 1);
    }
  }
  for (let y = 8; y < h-8; ++y) {
    for (let i = y*w+9, end = (y+1)*w-9; i < end; ++i) {
      const m = alpha[i];
      if (!m || (m === 1 && alpha[i-4] === 1 && alpha[i+4] === 1 && alpha[i-4*w] === 1 && alpha[i+4*w] === 1)) continue;
      const k = i*4;
      const lum = data[k]*.28 + data[k+1]*.6 + data[k+2]*.12;
      if (lum >= 107) continue;
      const q = near(band, i, w);
      if (q < .042 || q > .9999) continue;
      // Cast shadows are translucent, not surfaces.
      if (q < .27 && m < .27 && Math.max(alpha[i-2], alpha[i+2], alpha[i-w*2], alpha[i+w*2]) < .45) continue;
      const exposed = 1 - soft((far(wide, i, w) - .53 - (q-.5)*.29) / .16);
      if (exposed <= 0) continue;
      const ox = near(band, i-1, w) - near(band, i+1, w);
      const oy = near(band, i-w, w) - near(band, i+w, w);
      const norm = Math.sqrt(ox*ox + oy*oy) + .001;
      const face = .86 - .08*ox/norm - .18*oy/norm;
      const gain = face * exposed * Math.pow(clamp((1-q)*2), .76) * soft((107-lum)/90);
      data[k] += gain*136;
      data[k+1] += gain*145;
      data[k+2] += gain*162;
    }
  }
}

// Bound readback to the actor. The play canvas itself can cover several monitors.
export function lightCoat(g, coat, x = 0, y = 0, width = g.canvas.width, height = g.canvas.height) {
  if (coat === "04" || coat === "07") return;
  const image = g.getImageData(x-9, y-9, width+18, height+18);
  lightFur(image);
  g.save();
  g.resetTransform();
  g.putImageData(image, x-9, y-9, 9, 9, width, height);
  g.restore();
}

// The gate paw and the returning head may be a screen away. Merge overlapping
// regions so a pixel never catches the light twice.
export function lightPlay(g, coat, x, y, other) {
  if (coat === "04" || coat === "07") return;
  const {a: scale, e, f} = g.getTransform();
  const region = (cx, cy, w, h) => lightCoat(g, coat, Math.round(cx*scale+e), Math.round(cy*scale+f),
    Math.ceil(w*scale), Math.ceil(h*scale));
  if (other) {
    const [tx, ty] = other;
    if (Math.abs(x-tx) <= 240 && Math.abs(y-ty) <= 180) {
      return region(Math.min(x,tx)-120, Math.min(y,ty)-128, 240+Math.abs(x-tx), 180+Math.abs(y-ty));
    }
    region(tx-120, ty-128, 240, 180);
  }
  region(x-120, y-128, 240, 180);
}
