/* 常见问题取自产品「设置 → 常见问题」，官网的云端两问见 faqCloud.ts。文案改了，重新生成：
     node src/landing/i18n/faq.mjs
   官网按 faqGroups 展示，组名是词条 faq.*。对外只写 dokod，简体中文以外飞书写 Lark。 */
import { writeFileSync } from 'node:fs';
import { DICTS } from './dicts.ts';
import { LOCALES } from './registry.ts';
import { cloudFaq } from './faqCloud.ts';
import { faqGroups } from './faqGroups.ts';

const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = segments =>
  segments.map(({ kind, value }) => (kind === 'text' ? escape(value) : `<${kind}>${escape(value)}</${kind}>`)).join('');
const block = part =>
  part.kind === 'list'
    ? `<ul>${part.items.map(item => `<li>${inline(item)}</li>`).join('')}</ul>`
    : `<p>${inline(part.segments)}</p>`;

/* 语言 → 一整段 HTML */
export async function build() {
  const all = {};
  for (const { code } of LOCALES) {
    const { faqCopy } = await import(`../../../../workbench/src/modules/settings/presentation/faqLocales/${code}.ts`);
    const groups = faqGroups(code);
    const order = Object.values(groups).flat();
    const items = { ...faqCopy.items };
    const cloud = cloudFaq[code];
    if (cloud) {
      items.q16 = { ...items.q16, blocks: cloud.q16 };
      items.q17 = cloud.q17;
    }
    const missing = Object.keys(items).filter(id => !order.includes(id));
    if (missing.length) throw Error(`${code}: ${missing} is not in the list`);
    const question = q =>
      `<details data-question="${q}"><summary>${escape(items[q].question)}<i aria-hidden="true"></i></summary>` +
      `<div class="answer">${items[q].blocks.map(block).join('')}</div></details>`;
    const html = Object.entries(groups)
      .map(
        ([group, list]) =>
          `<div class="qs" id="faq-${group}"><h3><svg aria-hidden="true"><use href="#q-${group}"/></svg>${escape(DICTS[code].page[`faq.${group}`])}</h3>` +
          `${list.map(question).join('')}</div>`,
      )
      .join('');
    all[code] = (code === 'zh-CN' ? html : html.replace(/Feishu|飛書/g, 'Lark')).replace(/\bdoko\b/g, 'dokod');
  }
  /* 一条里问了两句的，在两句之间换行 */
  for (const code in all) all[code] = all[code].replace(/<summary>([^<]+?\?) ([^<]+\?)</g, '<summary><span><span class="q1">$1</span> <span class="q1">$2</span></span><');
  return all;
}

if (import.meta.main) writeFileSync(new URL('./faq.json', import.meta.url), JSON.stringify(await build(), null, 1) + '\n');
