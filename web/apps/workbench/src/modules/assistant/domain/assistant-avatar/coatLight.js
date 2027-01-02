// One coverage field for the final frame. A paw next to a cheek, the laptop
// or another paw occludes the grazing light, even before the shapes touch.
// Only RGB inside the coat changes. Do not dilate the silhouette or its alpha.
let alpha = new Float32Array(0), band = alpha, wide = alpha;
let from = new Int32Array(0), to = from;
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
  if (from.length < h) {
    from = new Int32Array(h);
    to = new Int32Array(h);
  }
  // Most of the rail and play layer is transparent. Locate the occupied
  // span on each scanline before evaluating either kernel.
  const pixels = new Uint32Array(data.buffer, data.byteOffset, n);
  alpha.fill(0, 0, n);
  band.fill(0, 0, n);
  wide.fill(0, 0, n);
  for (let y = 0, row = 0; y < h; ++y, row += w) {
    let left = row, right = row + w - 1;
    while (left <= right && !(pixels[left] >>> 24)) ++left;
    while (right > left && !(pixels[right] >>> 24)) --right;
    from[y] = left;
    to[y] = right;
    if (left > right) continue;
    for (let i = left; i <= right; ++i) alpha[i] = (pixels[i] >>> 24) / 255;
    const start = Math.max(row+8, left-8);
    // Both kernels add up to one, so they leave the solid inside as it is.
    let solid = 0;
    for (let i = start-8; i < start+8; ++i) solid = alpha[i] === 1 ? solid+1 : 0;
    for (let i = start, end = Math.min(row+w-8, right+9); i < end; ++i) {
      solid = alpha[i+8] === 1 ? solid+1 : 0;
      if (solid >= 17) {
        band[i] = wide[i] = 1;
        continue;
      }
      band[i] = near(alpha, i, 1);
      wide[i] = far(alpha, i, 1);
    }
  }
  for (let y = 8; y < h-8; ++y) {
    for (let i = Math.max(y*w+9, from[y]), end = Math.min((y+1)*w-9, to[y]+1); i < end; ++i) {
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
// regions so a pixel never catches the light twice. `box` holds all of the cat
// around (x, y), when it is known, and saves reading the empty canvas beside it.
export function lightPlay(g, coat, x, y, other, box) {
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
  if (!box) return region(x-120, y-128, 240, 180);
  const left = Math.round((x-120)*scale+e), top = Math.round((y-128)*scale+f);
  const x0 = Math.max(left, Math.floor((x+box[0])*scale+e)), y0 = Math.max(top, Math.floor((y+box[1])*scale+f));
  const x1 = Math.min(left+Math.ceil(240*scale), Math.ceil((x+box[2])*scale+e));
  const y1 = Math.min(top+Math.ceil(180*scale), Math.ceil((y+box[3])*scale+f));
  if (x1 > x0 && y1 > y0) lightCoat(g, coat, x0, y0, x1-x0, y1-y0);
}
