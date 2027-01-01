import UTIF from "utif";

export interface TiffPage {
  width: number;
  height: number;
  rgba: Uint8Array;
}
const MAX_PIXELS = 16_000_000;
function fail(): never {
  throw new Error("This TIFF is damaged or uses an unsupported encoding.");
}

/** Read only image tags. Never follow untrusted EXIF/SubIFD pointer chains. */
export function decodeTiff(buffer: ArrayBuffer): TiffPage[] {
  if (buffer.byteLength < 8 || buffer.byteLength > 32 * 1024 * 1024) fail();
  const data = new DataView(buffer);
  const marker = data.getUint16(0);
  if (marker !== 0x4949 && marker !== 0x4d4d) fail();
  const little = marker === 0x4949;
  const short = (offset: number) => data.getUint16(offset, little);
  const long = (offset: number) => data.getUint32(offset, little);
  if (short(2) !== 42) fail();
  const tags = new Set([
    256, 257, 258, 259, 262, 266, 273, 274, 277, 278, 279, 284, 292, 293, 317,
    320, 322, 323, 324, 325, 338, 347
  ]);
  const seen = new Set<number>();
  const pages: TiffPage[] = [];
  let offset = long(4),
    pixels = 0;
  while (offset) {
    if (
      seen.has(offset) ||
      seen.size >= 40 ||
      offset < 8 ||
      offset + 2 > data.byteLength
    )
      fail();
    seen.add(offset);
    const count = short(offset);
    if (count > 512 || offset + 2 + count * 12 + 4 > data.byteLength) fail();
    const ifd: Record<string, number[]> = {};
    for (let index = 0; index < count; index++) {
      const entry = offset + 2 + index * 12;
      const tag = short(entry);
      if (!tags.has(tag)) continue;
      const type = short(entry + 2),
        length = long(entry + 4);
      const bytes =
        type === 1 || type === 7 ? 1 : type === 3 ? 2 : type === 4 ? 4 : 0;
      if (!bytes || !length || length > 1_000_000 || ifd[`t${tag}`]) fail();
      const start = length * bytes <= 4 ? entry + 8 : long(entry + 8);
      if (start + length * bytes > data.byteLength) fail();
      ifd[`t${tag}`] = Array.from({ length }, (_, n) =>
        bytes === 1
          ? data.getUint8(start + n)
          : bytes === 2
            ? short(start + n * 2)
            : long(start + n * 4)
      );
    }
    const width = ifd.t256?.[0] ?? 0,
      height = ifd.t257?.[0] ?? 0;
    pixels += width * height;
    if (
      !width ||
      !height ||
      width > 32768 ||
      height > 32768 ||
      width * height > MAX_PIXELS ||
      pixels > 32_000_000
    )
      fail();
    const compression = ifd.t259?.[0] ?? 1;
    const photo = ifd.t262?.[0],
      samples = ifd.t277?.[0] ?? 1;
    const bits = ifd.t258 ?? [1];
    if (
      bits.length !== samples ||
      ![1, 2].includes(ifd.t266?.[0] ?? 1) ||
      ![1, 2].includes(ifd.t317?.[0] ?? 1)
    )
      fail();
    if (
      ![1, 3, 4, 5, 8, 32773, 32946].includes(compression) ||
      (ifd.t284?.[0] ?? 1) !== 1
    )
      fail();
    if (!(photo === 0 || photo === 1 || photo === 2 || photo === 3)) fail();
    if (
      photo === 2
        ? !([3, 4].includes(samples) && bits.every((bit) => bit === 8))
        : !(
            samples === 1 &&
            bits.length === 1 &&
            (photo === 0 ? [1, 4, 8] : photo === 1 ? [1, 2, 8] : [8]).includes(
              bits[0]!
            )
          )
    )
      fail();
    if (photo === 3 && ifd.t320?.length !== 3 * 2 ** bits[0]!) fail();
    const offsets = ifd.t273 ?? ifd.t324,
      lengths = ifd.t279 ?? ifd.t325;
    if (
      !offsets?.length ||
      offsets.length !== lengths?.length ||
      offsets.some(
        (start, n) => !lengths[n] || start + lengths[n]! > data.byteLength
      )
    )
      fail();
    let expectedBytes: number[];
    const rowBytes = (w: number) => Math.ceil((w * bits[0]! * samples) / 8);
    if (ifd.t322 || ifd.t323) {
      const tw = ifd.t322?.[0] ?? 0,
        th = ifd.t323?.[0] ?? 0;
      if (
        !tw ||
        !th ||
        tw * th > MAX_PIXELS ||
        offsets.length !== Math.ceil(width / tw) * Math.ceil(height / th)
      )
        fail();
      expectedBytes = offsets.map(() => rowBytes(tw) * th);
    } else {
      const rows = ifd.t278?.[0] ?? height;
      if (!rows || offsets.length !== Math.ceil(height / rows)) fail();
      expectedBytes = offsets.map(
        (_, n) => rowBytes(width) * Math.min(rows, height - n * rows)
      );
    }
    if (
      compression === 1 &&
      lengths.some((length, n) => length < expectedBytes[n]!)
    )
      fail();
    if (compression === 32773) {
      offsets.forEach((start, n) => {
        const end = start + lengths[n]!;
        let at = start,
          written = 0;
        while (at < end) {
          const control = data.getInt8(at++);
          if (control === -128) continue;
          const input = control >= 0 ? control + 1 : 1;
          if (at + input > end) fail();
          at += input;
          written += control >= 0 ? input : 1 - control;
          if (written > expectedBytes[n]!) fail();
        }
        if (written !== expectedBytes[n]) fail();
      });
    }
    const orientation = ifd.t274?.[0] ?? 1;
    if (orientation < 1 || orientation > 8) fail();
    const image = { ...ifd, width, height, data: new Uint8Array() };
    UTIF.decodeImage(buffer, image);
    const rgba = UTIF.toRGBA8(image);
    if (rgba.length !== width * height * 4) fail();
    pages.push(orientTiff({ width, height, rgba }, orientation));
    offset = long(offset + 2 + count * 12);
  }
  if (!pages.length) fail();
  return pages;
}

export function orientTiff(page: TiffPage, orientation: number): TiffPage {
  if (orientation === 1) return page;
  const { width: w, height: h } = page;
  const width = orientation >= 5 ? h : w,
    height = orientation >= 5 ? w : h;
  const rgba = new Uint8Array(page.rgba.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [dx, dy] =
        orientation === 2
          ? [w - 1 - x, y]
          : orientation === 3
            ? [w - 1 - x, h - 1 - y]
            : orientation === 4
              ? [x, h - 1 - y]
              : orientation === 5
                ? [y, x]
                : orientation === 6
                  ? [h - 1 - y, x]
                  : orientation === 7
                    ? [h - 1 - y, w - 1 - x]
                    : [y, w - 1 - x];
      rgba.set(
        page.rgba.subarray((y * w + x) * 4, (y * w + x + 1) * 4),
        (dy! * width + dx!) * 4
      );
    }
  return { width, height, rgba };
}
