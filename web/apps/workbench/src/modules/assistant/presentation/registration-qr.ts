/*
 * Narrow adaptation of Project Nayuki's QR Code generator (MIT).
 * Source: https://github.com/nayuki/QR-Code-generator/blob/master/typescript-javascript/qrcodegen.ts
 * Retrieved 2026-11-11. Adapted padding, Reed–Solomon, interleaving and placement;
 * limited to byte mode, low ECC, versions 1–20, fixed mask 0, SVG view output.
 * No network, numeric/alphanumeric optimization, configurable ECC or plugin API.
 *
 * Copyright (c) Project Nayuki. (MIT License)
 * https://www.nayuki.io/page/qr-code-generator-library
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 * - The above copyright notice and this permission notice shall be included in
 *   all copies or substantial portions of the Software.
 * - The Software is provided "as is", without warranty of any kind, express or
 *   implied, including but not limited to the warranties of merchantability,
 *   fitness for a particular purpose and noninfringement. In no event shall the
 *   authors or copyright holders be liable for any claim, damages or other
 *   liability, whether in an action of contract, tort or otherwise, arising from,
 *   out of or in connection with the Software or the use or other dealings in the
 *   Software.
 */

export interface RegistrationQr {
  readonly size: number;
  readonly path: string;
  readonly modules: readonly (readonly boolean[])[];
}

// Index is QR version; only low-ECC entries are retained from the reference.
const eccLength = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28];
const blockCount = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8];
const bit = (value: number, index: number) => ((value >>> index) & 1) !== 0;

function rawCodewords(version: number): number {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    modules -= (25 * align - 10) * align - 55;
    if (version >= 7) modules -= 36;
  }
  return Math.floor(modules / 8);
}

function multiply(x: number, y: number): number {
  let result = 0;
  for (let i = 7; i >= 0; i--) {
    result = (result << 1) ^ ((result >>> 7) * 0x11d);
    result ^= ((y >>> i) & 1) * x;
  }
  return result;
}

function errorCorrection(data: readonly number[], degree: number): number[] {
  const divisor = Array<number>(degree).fill(0);
  divisor[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      divisor[j] = multiply(divisor[j], root);
      if (j + 1 < degree) divisor[j] ^= divisor[j + 1];
    }
    root = multiply(root, 2);
  }
  const remainder = Array<number>(degree).fill(0);
  for (const value of data) {
    const factor = value ^ remainder.shift()!;
    remainder.push(0);
    divisor.forEach((coefficient, index) => { remainder[index] ^= multiply(coefficient, factor); });
  }
  return remainder;
}

/** Encodes the entire UTF-8 value locally; never truncates. At most 858 bytes / 97² modules. */
export function registrationQr(value: string): RegistrationQr | null {
  if (value.length > 858) return null;
  const bytes = new TextEncoder().encode(value);
  if (bytes.length > 858) return null;
  let version = 1;
  for (; version <= 20; version++) {
    const capacity = rawCodewords(version) - eccLength[version] * blockCount[version];
    if (4 + (version < 10 ? 8 : 16) + bytes.length * 8 <= capacity * 8) break;
  }
  if (version > 20) return null;
  const capacity = rawCodewords(version) - eccLength[version] * blockCount[version];
  const bits: number[] = [];
  function append(value: number, length: number) {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  }
  append(4, 4); // Byte mode.
  append(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((value) => append(value, 8));
  append(0, Math.min(4, capacity * 8 - bits.length));
  append(0, (8 - bits.length % 8) % 8);
  for (let pad = 0xec; bits.length < capacity * 8; pad ^= 0xec ^ 0x11) append(pad, 8);
  const data = Array<number>(capacity).fill(0);
  bits.forEach((value, index) => { data[index >>> 3] |= value << (7 - (index & 7)); });

  const count = blockCount[version], degree = eccLength[version];
  const shortLength = Math.floor(rawCodewords(version) / count) - degree;
  const shortCount = count - rawCodewords(version) % count;
  const blocks: number[][] = [], corrections: number[][] = [];
  for (let i = 0, offset = 0; i < count; i++) {
    const length = shortLength + (i < shortCount ? 0 : 1);
    const block = data.slice(offset, offset + length);
    blocks.push(block); corrections.push(errorCorrection(block, degree));
    offset += length;
  }
  const codewords: number[] = [];
  for (let i = 0; i <= shortLength; i++)
    blocks.forEach((block) => { if (i < block.length) codewords.push(block[i]); });
  for (let i = 0; i < degree; i++) corrections.forEach((block) => codewords.push(block[i]));

  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  function mark(x: number, y: number, dark: boolean) { modules[y][x] = dark; reserved[y][x] = true; }
  for (let i = 0; i < size; i++) { mark(6, i, i % 2 === 0); mark(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, distance = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && y >= 0 && x < size && y < size) mark(x, y, distance !== 2 && distance !== 4);
    }
  }
  if (version > 1) {
    const count = Math.floor(version / 7) + 2;
    const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
    const positions = [6];
    for (let pos = size - 7; positions.length < count; pos -= step) positions.splice(1, 0, pos);
    positions.forEach((cx, i) => positions.forEach((cy, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === count - 1) || (i === count - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
        mark(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
  }
  // Low ECC (01), mask 0; BCH-protected format word.
  const format = 0x77c4;
  for (let i = 0; i <= 5; i++) mark(8, i, bit(format, i));
  mark(8, 7, bit(format, 6)); mark(8, 8, bit(format, 7)); mark(7, 8, bit(format, 8));
  for (let i = 9; i < 15; i++) mark(14 - i, 8, bit(format, i));
  for (let i = 0; i < 8; i++) mark(size - 1 - i, 8, bit(format, i));
  for (let i = 8; i < 15; i++) mark(8, size - 15 + i, bit(format, i));
  mark(8, size - 8, true);
  if (version >= 7) {
    let remainder = version;
    for (let i = 0; i < 12; i++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
    const information = (version << 12) | remainder;
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + i % 3, b = Math.floor(i / 3);
      mark(a, b, bit(information, i)); mark(b, a, bit(information, i));
    }
  }
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < size; vertical++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vertical : vertical;
      if (reserved[y][x]) continue;
      const dark = index < codewords.length * 8 && bit(codewords[index >>> 3], 7 - (index & 7));
      modules[y][x] = dark !== ((x + y) % 2 === 0);
      index++;
    }
  }
  // Four light modules around every side, in the SVG itself, not caller CSS.
  const path: string[] = [];
  modules.forEach((row, y) => row.forEach((dark, x) => { if (dark) path.push(`M${x + 4},${y + 4}h1v1h-1z`); }));
  return { size: size + 8, modules, path: path.join("") };
}
