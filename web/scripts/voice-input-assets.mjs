import { spawn } from "node:child_process";
import { once } from "node:events";
import { createReadStream, createWriteStream } from "node:fs";
import { access, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { voiceInputWebManifestFor } from "../../tools/voice-input/web-manifest.mjs";

const SOURCE_FILES = ["recognizer.js", "capture-worklet.js"];
/** The manifest the page reads to find the runtime and packages, and the sizes it verifies. */
export const VOICE_INPUT_MANIFEST = "voice-input.json";
/** Same-origin path the page fetches runtime and package files from; the Worker and the dev server stream them from the CDN. */
export const VOICE_INPUT_CDN_PREFIX = "/workbench/voice-input/cdn/";
/** Only published files: `runtime/<name>` and `packages/<id>/<name>`. */
const CDN_FILE = /^(?:runtime\/[A-Za-z0-9][A-Za-z0-9._-]*|packages\/[a-z0-9][a-z0-9-]{0,39}\/[A-Za-z0-9][A-Za-z0-9._-]*)$/u;

/**
 * Everything `/workbench/voice-input/` serves in the Web build besides the manifest: the
 * recognizer worker and the microphone capture worklet. The sherpa-onnx runtime and the language
 * packages are not part of the Web bundle: the page downloads the runtime in the background and
 * a package only when the user picks it, verifies each file against the manifest, and keeps them
 * in the browser's Cache Storage. See voiceInputBrowserBridge.ts. The punctuation model is
 * published next to them by `writePunctuationModel`.
 */
export function voiceInputAssets(repositoryRoot) {
  const assets = new Map();
  for (const name of SOURCE_FILES) {
    assets.set(name, { source: resolve(repositoryRoot, "web/apps/workbench/voice-input", name) });
  }
  return assets;
}

/** The manifest the Web build publishes, generated from the locked release. */
export function voiceInputManifest(repositoryRoot) {
  return voiceInputWebManifestFor(repositoryRoot);
}

/** Writes the published files into the assembled Web output. */
export async function writeVoiceInputAssets(repositoryRoot, directory) {
  await mkdir(directory, { recursive: true });
  for (const [name, asset] of voiceInputAssets(repositoryRoot)) {
    await pipeline(createReadStream(asset.source), createWriteStream(resolve(directory, name)));
  }
  await writeFile(resolve(directory, VOICE_INPUT_MANIFEST), `${JSON.stringify(voiceInputManifest(repositoryRoot), null, 2)}\n`);
}

/** The locked punctuation model's file, fetched from its upstream release when this machine has none. */
export async function punctuationModelFile(repositoryRoot) {
  const { id, files } = voiceInputManifest(repositoryRoot).punctuation;
  const script = resolve(repositoryRoot, "tools/voice-input/sync-voice-input.mjs");
  const sync = spawn(process.execPath, [script, `--only=${id}`], { stdio: "inherit" });
  const [code] = await once(sync, "exit");
  if (code !== 0) throw new Error("the punctuation model could not be fetched");
  return resolve(repositoryRoot, "output/voice-input/packages", id, files[0].name);
}

/**
 * Publishes the punctuation model with the Web build, so the release that asks for it also serves
 * it. The Worker joins the parts again (`voiceInputFile`); its license goes next to them.
 */
export async function writePunctuationModel(repositoryRoot, directory, source) {
  const { id, files, partBytes } = voiceInputManifest(repositoryRoot).punctuation;
  const [{ name, sizeBytes }] = files;
  const target = resolve(directory, "packages", id);
  await mkdir(target, { recursive: true });
  for (let part = 0; part * partBytes < sizeBytes; part += 1) {
    const start = part * partBytes;
    const bytes = createReadStream(source, { start, end: start + partBytes - 1 });
    await pipeline(bytes, createWriteStream(resolve(target, `${name}.${part}`)));
  }
  const notice = await readFile(resolve(repositoryRoot, "tools/voice-input/punctuation-NOTICE.txt"), "utf8");
  const license = await readFile(resolve(repositoryRoot, "LICENSES/Apache-2.0.txt"), "utf8");
  await writeFile(resolve(target, "LICENSE.txt"), `${notice}\n${license}`);
}

function contentType(name) {
  if (name.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (name.endsWith(".wasm")) return "application/wasm";
  if (name.endsWith(".json")) return "application/json; charset=utf-8";
  return "application/octet-stream";
}

/** The dev server serves the same names the assembled output publishes, plus the CDN files the page downloads. */
export function createVoiceInputAssetsPlugin(repositoryRoot) {
  return {
    name: "dokod-voice-input-assets",
    apply: "serve",
    configureServer(server) {
      const prefix = `${server.config.base}voice-input/`;
      server.middlewares.use(async (request, response, next) => {
        const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
        if (!pathname.startsWith(prefix)) return next();
        const name = pathname.slice(prefix.length);
        if (name === VOICE_INPUT_MANIFEST) {
          try {
            const manifest = voiceInputManifest(repositoryRoot);
            response.writeHead(200, {
              "Content-Type": contentType(name),
              "Cache-Control": "no-store",
            });
            response.end(request.method === "HEAD" ? undefined : JSON.stringify(manifest));
          } catch (error) {
            next(error);
          }
          return;
        }
        if (name.startsWith("cdn/")) {
          const file = name.slice("cdn/".length);
          if (!CDN_FILE.test(file)) {
            response.writeHead(404).end("not found");
            return;
          }
          // A synced release in output/voice-input is served straight from disk; anything else is
          // streamed from the CDN the manifest names, as the deployed Worker does.
          const local = resolve(repositoryRoot, "output/voice-input", file);
          if (file.startsWith(`packages/${voiceInputManifest(repositoryRoot).punctuation.id}/`)) {
            await punctuationModelFile(repositoryRoot).catch(() => {});
          }
          try {
            if ((await stat(local)).isFile()) {
              response.writeHead(200, {
                "Content-Type": contentType(file),
                "Cache-Control": "no-store",
              });
              await pipeline(createReadStream(local), response);
              return;
            }
          } catch {
            // Not synced locally; fall through to the CDN.
          }
          try {
            const feedOrigin = (process.env.RELEASE_FEED_ORIGIN ?? "").trim().replace(/\/+$/, "");
            if (!feedOrigin) {
              response.writeHead(503).end("voice input origin not configured");
              return;
            }
            const manifest = voiceInputManifest(repositoryRoot);
            const upstream = await fetch(`${feedOrigin}/desktop/voice-input/${manifest.version}/${file}`);
            if (!upstream.ok || !upstream.body) {
              response.writeHead(upstream.status === 404 ? 404 : 502).end("not found");
              return;
            }
            response.writeHead(200, {
              "Content-Type": contentType(file),
              "Cache-Control": "no-store",
            });
            await pipeline(Readable.fromWeb(upstream.body), response);
          } catch {
            if (!response.headersSent) response.writeHead(502).end();
            else response.destroy();
          }
          return;
        }
        const asset = voiceInputAssets(repositoryRoot).get(name);
        if (!asset) {
          response.writeHead(404).end("not found");
          return;
        }
        try {
          await access(asset.source);
        } catch {
          response.writeHead(404).end("not found");
          return;
        }
        response.setHeader("Content-Type", contentType(name));
        response.setHeader("Cache-Control", "no-cache");
        await pipeline(createReadStream(asset.source), response);
      });
    },
  };
}
