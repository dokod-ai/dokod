import { lightCoat } from "./coatLight.js";

// In the head view the open computer and both paws stay within this strip.
// Leave the full height for the ears and the floor shadow.
export function keyboardStrip(canvas) {
  const scale = canvas.width / 286;
  const inset = Math.floor(78 * scale);
  return [inset, 0, canvas.width - 2 * inset, canvas.height];
}

// Only the part of the face still visible after painting the paws and lid
// can receive live eyes. Build this clip once per stroke, before rim lighting.
function visibleFace(before, after) {
  const a = new Uint32Array(before.data.buffer);
  const b = new Uint32Array(after.data.buffer);
  const { width, height } = after;
  const mask = new Path2D();
  for (let y = 0; y < height; y++) {
    let start = -1;
    for (let x = 0; x <= width; x++) {
      const i = y * width + x;
      if (x < width && a[i] === b[i] && before.data[4 * i + 3] > 150) {
        if (start < 0) start = x;
      } else if (start >= 0) {
        mask.rect(start, y, x - start, 1);
        start = -1;
      }
    }
  }
  return mask;
}

export class TypingFrames {
  frames = new Array(5);

  constructor(canvas, dark, coat) {
    this.width = canvas.width;
    this.height = canvas.height;
    this.dark = dark;
    this.coat = coat;
    this.strip = keyboardStrip(canvas);
  }

  matches(canvas, dark, coat) {
    return this.width === canvas.width && this.height === canvas.height &&
      this.dark === dark && this.coat === coat;
  }

  draw(g, time, eyes, gazeX, gazeY, render) {
    // The opposing key strokes run at 24 radians per second.
    // Both directions cross the same pair of key heights.
    const index = Math.round((1 + Math.cos(time * 24)) * 2);
    const [x, y, width, height] = this.strip;
    let cell = this.frames[index];
    let face;
    if (cell) {
      face = cell.replay(g, eyes, gazeX, gazeY);
      g.save();
      g.resetTransform();
      g.drawImage(cell.image, x, y);
      g.restore();
    } else {
      let before, paint, transform;
      const { hits, replay } = render((drawEyes, current) => {
        before = g.getImageData(...this.strip);
        transform = g.getTransform();
        paint = drawEyes;
        face = current;
      });
      const mask = visibleFace(before, g.getImageData(...this.strip));
      before = null;
      if (this.dark) lightCoat(g, this.coat, ...this.strip);
      const image = document.createElement("canvas");
      image.width = width;
      image.height = height;
      image.getContext("2d", { willReadFrequently: true }).drawImage(g.canvas, x, y, width, height, 0, 0, width, height);
      cell = this.frames[index] = { image, mask, transform, paint, hits, replay };
    }
    g.save();
    g.setTransform(1, 0, 0, 1, x, y);
    g.clip(cell.mask);
    g.setTransform(cell.transform);
    g.lineCap = g.lineJoin = "round";
    cell.paint(face, -.54 * gazeX, -.8 * gazeY);
    g.restore();
    return cell.hits;
  }
}
