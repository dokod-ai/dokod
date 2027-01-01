// What a test file read from the repository, and a digest of each of those inputs.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../../../../', import.meta.url)).replace(/\/$/, '');
export const workbench = path.join(root, 'web/apps/workbench');

const sha = (data) => createHash('sha256').update(data).digest('hex').slice(0, 32);
const EXTENSIONS = ['.tsx', '.ts', '.mts', '.cts', '.jsx', '.js', '.mjs', '.cjs', '.css', '.json'];

function type(file) {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  return !stat ? 'absent' : stat.isDirectory() ? 'dir' : 'file';
}

/** Files that a bundler could pick instead of this one for the same import without an extension. */
function alternatives(file) {
  const { dir, name } = path.parse(file);
  const stems = name === 'index' ? [path.join(dir, name), dir] : [path.join(dir, name)];
  return stems.flatMap((stem) => EXTENSIONS.filter((extension) => type(stem + extension) === 'file')
    .map((extension) => path.basename(stem) + extension)).join();
}

const digests = {
  // Whether the path exists, and as what.
  stat: type,
  // The names in a directory.
  list: (file) => (type(file) === 'dir' ? sha(fs.readdirSync(file).sort().join('\0')) : type(file)),
  // The content of a file.
  read: (file) => (type(file) === 'file' ? sha(fs.readFileSync(file)) : type(file)),
  // The content of a file that an import resolved to.
  import: (file) => (type(file) === 'file' ? sha(fs.readFileSync(file)) + alternatives(file) : type(file)),
};

/** Returns digest(input) for inputs such as "read:web/package.json", and remembers each result. */
export function createDigest() {
  const known = new Map();
  return (input) => {
    if (!known.has(input)) {
      const separator = input.indexOf(':');
      known.set(input, digests[input.slice(0, separator)](path.join(root, input.slice(separator + 1))));
    }
    return known.get(input);
  };
}

/** Everything that can change any test: Node, the installed packages, compiler settings and these scripts. */
export function environmentDigest() {
  const files = fs.globSync([
    'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.github/workflows/dokod-web-ci.yml',
    'web/*.json', 'web/{apps,packages}/*/{package,tsconfig*}.json', 'web/packages/config-tsconfig/*.json',
    'clients/*/{package,tsconfig*}.json',
    'web/apps/workbench/scripts/releaseLongTimers.mjs', 'web/apps/workbench/scripts/testReuse/*.mjs',
  ], { cwd: root }).sort();
  const { TZ, LANG, LC_ALL } = process.env;
  return sha(JSON.stringify([process.version, process.platform, process.arch, TZ, LANG, LC_ALL,
    files.map((file) => [file, sha(fs.readFileSync(path.join(root, file)))])]));
}
