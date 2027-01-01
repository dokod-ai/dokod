import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";

/** An exact asset binding backed by the directory Wrangler will publish. */
export function deployment(name, worker, origin) {
  const config = JSON.parse(readFileSync(new URL(`./wrangler.${name}.jsonc`, import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, ""));
  const directory = new URL(config.assets.directory + "/", import.meta.url);
  const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };
  const ASSETS = {
    async fetch(request) {
      const { pathname } = new URL(request.url);
      try {
        const data = await readFile(new URL(`.${pathname}`, directory));
        return new Response(request.method === "HEAD" ? null : data, {
          headers: { "Content-Type": types[extname(pathname)] ?? "application/octet-stream", ETag: '"asset"' },
        });
      } catch (error) {
        if (!["ENOENT", "EISDIR", "ENOTDIR"].includes(error.code)) throw error;
        return new Response(null, { status: 404 });
      }
    },
  };
  return {
    directory,
    get: (path, init, overrides) => worker.fetch(new Request(origin + path, init), { ...config.vars, ASSETS, ...overrides }),
  };
}
