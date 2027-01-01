import { line, circ, fill, text, INK, SW } from './lib.mjs';
export function badge(t, x, y, r = 17, w = SW * 0.72) {
  const ring =
    t === 'grok' ? `<circle cx="${x}" cy="${y}" r="${r + 3.2}" fill="none" stroke="#fff" stroke-width="4"/>` : '';
  return (
    line(circ(x, y, r + (ring ? 5 : 0)), w) +
      ring +
      `<use href="#badge-${t}" transform="translate(${x} ${y}) scale(${r / 50} ${r / 50})"/>`
  );
}
/* dokod 的标记：蓝圆里一个 d.，圆心在原点。凡是 dokod 出面的地方都用它 */
export const dMark = (r, rim = INK) =>
  fill(circ(0, 0, r), rim) + fill(circ(0, 0, r * 0.85), '#2f6bff') + text(r * 0.07, -r * 0.07 + r * 1.27 * 0.35, r * 1.27, '#fff', 'd.', 800, 'middle');
