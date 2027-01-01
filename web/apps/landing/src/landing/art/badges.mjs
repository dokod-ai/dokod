/* 四家 Agent 的官方标志，和工作台用同一份文件。画面里只引用 #badge-*，标志本身放在页面的 <defs> 里 */
import claude from '../../../../workbench/src/shared/chat/artwork/claude-code-solid-badge.svg';
import codex from '../../../../workbench/src/shared/chat/artwork/codex-solid-badge.svg';
import grok from '../../../../workbench/src/shared/chat/artwork/grok-solid-badge.svg';
/* Antigravity 官方只给了位图。轮廓用工作台的 models/antigravity.svg，和 antigravity-solid-badge.png 对齐；
   颜色是从那张位图取出来的 12×12 色块，拉大以后由浏览器抹匀 */
const ANTI = {
  d: 'M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z',
  tint: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAYAAABWdVznAAABy0lEQVR4ASSOvW7TYBiFH3+2SVycpGmSoiLVaosUoQqqIiGxMcDIVsEArOxIlbgGLoGJi2Bi6tCFEVVCrYAKCWhJk+anCXXixI798ppan/V+P+c555jdvTfydv+VvN9/Kh/3HsnBh/vy6922nL9+IIPnD6W381haO0/k+7MX8unlrpjebIleWqFrVWg7VX4XavywV2i7NSLxiCkyMSUGboOOt4q5iOr0p0v05xXOWeQoWeMzmxwWm5x6K4R2WcV1OgurtEobmFHU4GJapz+rcjZr8C1q8mW+xcG1bY78O7TUtbMQcOZv0PYDTKjuOTTQpD/jgNPwNifxJsf2Fof+PY7LCpXWFQjoFhuYOC6RQ8PoBt3RLf6O17mM9dEK+Ok1+bp4l5a/RtdbZuSWMWniM52VuZw0CMOAZLpMmpaIxafv1DjROm3vJkO3wpgCRtICORRrpUR/SYtgCcYYEstlYHx6ToVQxRMMxhKXXJTFVZ0LqBQRsC1LQUOEw5ACEbamWgpkDpa6mvl1NXYUsBAV52CKRYpCmc00M8yzHBAbOytqNxfUGTE6DBlXx0zjEt3P9CLV+b+SrbVQt3yRf6IpesjUQJcaoEkWqcA/AAAA//+gXn2WAAAABklEQVQDAIvo0HmDKtfLAAAAAElFTkSuQmCC',
};
const image = url => `<image href="${url.replaceAll('"', '&quot;')}" x="-50" y="-50" width="100" height="100" clip-path="url(#bc)"/>`;
const anti =
  `<clipPath id="bc-anti"><path clip-rule="evenodd" transform="matrix(2.6863 0 0 2.6783 -32.404 -32.103)" d="${ANTI.d}"/></clipPath>` +
  `<circle r="50" fill="#fff"/><g clip-path="url(#bc-anti)"><image href="${ANTI.tint}" x="-33.85" y="-30.73" width="67.19" height="61.46" preserveAspectRatio="none"/></g>`;
export const badges =
  '<clipPath id="bc"><circle r="50"/></clipPath>' +
  Object.entries({ claude: image(claude), codex: image(codex), anti, grok: image(grok) })
    .map(([id, art]) => `<g id="badge-${id}">${art}</g>`)
    .join('');
