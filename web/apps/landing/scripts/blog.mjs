import { readdir, readFile } from 'node:fs/promises';
import { renderBlog } from '../src/prerender/blogPages.ts';

/** `render` lets the dev server pass a freshly bundled renderer. */
export async function blogFiles(assets, render = renderBlog) {
  const directory = new URL('../src/blog/', import.meta.url);
  const files = (await readdir(directory)).filter(name => name.endsWith('.md')).sort();
  const articles = await Promise.all(files.map(async name => ({
    slug: name.replace(/^\d+-/, '').slice(0, -3),
    markdown: await readFile(new URL(name, directory), 'utf8'),
  })));
  return render(articles, await readFile(new URL('../src/landing/index.html', import.meta.url), 'utf8'), assets);
}
