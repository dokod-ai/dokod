import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const typescript = createRequire(import.meta.url).resolve('typescript/package.json');
const tsc = resolve(dirname(typescript), 'bin/tsc');
execFileSync(process.execPath, [tsc, '-p', '.', '--noEmit', '--pretty', 'false'], { stdio: 'inherit' });
