import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('..', import.meta.url));

/** Static tools consume the same tokens as the workbench, without React or Tailwind. */
export async function copyBrowserToolStyles(output) {
  const theme = await readFile(resolve(web, 'packages/ui-system/src/styles/theme.css'), 'utf8');
  const generated = await readFile(resolve(web, 'packages/ui-system/src/styles/generated/renderer-theme.css'), 'utf8');
  await mkdir(output, { recursive: true });
  await writeFile(resolve(output, 'theme.css'), theme.replace('@import "./generated/renderer-theme.css";', generated));
  await copyFile(resolve(web, 'packages/remote-tab/remote-tab.css'), resolve(output, 'remote-tab.css'));
  await writeFile(resolve(output, 'foundation.css'), await readFile(resolve(web, 'styles/browser-tools.css')));
}
