// Loaded before a test file when results are recorded. Writes down every repository file that the test
// process looked at. A process that does something this cannot see is marked, and its result is never reused.
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { createRequire, registerHooks, syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import workerThreads from 'node:worker_threads';
import { root } from './inputs.mjs';

const directory = process.env.DOKOD_TEST_INPUTS_DIR;
if (directory && process.env.NODE_TEST_CONTEXT) {
  const { writeFileSync } = fs;
  const realpath = fs.realpathSync.native;
  const inputs = new Set();
  const unseen = new Set();

  /** Follows links, also for a file that does not exist in a linked package. */
  const resolve = (file) => {
    try {
      return realpath(file);
    } catch {
      const parent = path.dirname(file);
      return parent === file ? file : path.join(resolve(parent), path.basename(file));
    }
  };
  const noted = new Set();
  const note = (kind, file) => {
    if (typeof file === 'number') return; // An open file: its path was noted when it was opened.
    const name = path.resolve(file instanceof URL ? fileURLToPath(file) : String(file));
    // The lock file stands for installed packages. Files outside the repository belong to the machine.
    if (name.includes('/node_modules/.pnpm/') || noted.has(kind + name)) return;
    noted.add(kind + name);
    const real = resolve(name);
    if (real.startsWith(root + path.sep) && !real.includes('/node_modules/')) inputs.add(`${kind}:${real.slice(root.length + 1)}`);
  };
  const watch = (target, names, before) => {
    for (const name of names) {
      const original = target[name];
      if (!original) continue;
      const watched = function (...args) {
        before(...args);
        return new.target ? Reflect.construct(original, args, new.target) : original.apply(this, args);
      };
      target[name] = Object.defineProperties(watched, Object.getOwnPropertyDescriptors(original));
    }
  };
  const both = (names) => names.flatMap((name) => [name, `${name}Sync`]);
  for (const target of [fs, fs.promises]) {
    watch(target, [...both(['readFile', 'open', 'copyFile']), 'createReadStream', 'openAsBlob'], (file) => note('read', file));
    watch(target, both(['exists', 'stat', 'lstat', 'access', 'realpath', 'readlink']), (file) => note('stat', file));
    watch(target, both(['readdir', 'opendir']), (file, options) => {
      note('list', file);
      if (options?.recursive) unseen.add('recursive directory listing');
    });
    watch(target, both(['glob', 'cp']), () => unseen.add('file pattern or directory copy'));
  }
  // esbuild works in its own process or thread. What its builds read is recorded below; a transform reads nothing.
  const isEsbuild = (file) => String(file).includes('/node_modules/esbuild/') || /[\\/]@esbuild[\\/].*[\\/]esbuild(\.exe)?$/.test(String(file));
  watch(childProcess, ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'], (command) => {
    if (!isEsbuild(command)) unseen.add(`process ${path.basename(String(command))}`);
  });
  watch(workerThreads, ['Worker'], (file) => {
    if (!isEsbuild(file)) unseen.add('worker thread');
  });
  watch(process, ['dlopen'], (_module, file) => unseen.add(`native module ${path.basename(file)}`));
  syncBuiltinESMExports();

  const noteBundle = (result, options) => {
    for (const file of Object.keys(result.metafile.inputs)) {
      // Inputs of plugins look like "namespace:path". What a plugin read was noted when it read it.
      if (file !== '<stdin>' && !/^[\w-]{2,}:/.test(file)) note('import', path.resolve(options.absWorkingDir ?? process.cwd(), file));
    }
    return result;
  };
  const esbuildFile = createRequire(path.join(root, 'web/package.json')).resolve('esbuild');
  const esbuild = createRequire(esbuildFile)(esbuildFile);
  const recordedEsbuild = {
    ...esbuild,
    build: async (options) => noteBundle(await esbuild.build({ ...options, metafile: true }), options),
    buildSync: (options) => noteBundle(esbuild.buildSync({ ...options, metafile: true }), options),
    context: (options) => {
      unseen.add('esbuild context');
      return esbuild.context(options);
    },
  };
  // require("esbuild") finds this in the module cache; an import gets the same functions from the hook below.
  createRequire(esbuildFile).cache[esbuildFile].exports = recordedEsbuild;
  globalThis[Symbol.for('dokod.recordedEsbuild')] = recordedEsbuild;
  const esbuildUrl = pathToFileURL(esbuildFile).href;

  registerHooks({
    load(url, context, nextLoad) {
      if (url === esbuildUrl) {
        const names = Object.keys(recordedEsbuild).filter((name) => name !== 'default').join(', ');
        return {
          format: 'module',
          shortCircuit: true,
          source: `const esbuild = globalThis[Symbol.for('dokod.recordedEsbuild')];\nexport default esbuild;\nexport const { ${names} } = esbuild;`,
        };
      }
      if (/\/node_modules\/esbuild\//.test(url)) unseen.add('another copy of esbuild');
      if (url.startsWith('file:')) note('import', new URL(url));
      return nextLoad(url, context);
    },
  });

  process.on('exit', () => {
    writeFileSync(path.join(directory, `${process.pid}.json`), JSON.stringify({
      file: path.resolve(process.argv[1]), inputs: [...inputs].sort(), unseen: [...unseen],
    }));
  });
}
