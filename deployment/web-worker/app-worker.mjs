import {
  CAPTURE_POLICY, NO_STORE, REVALIDATE, decorate, filePreviewPolicy, found, headers, notFound,
  securityPolicy, text, voiceInputFile, webConfig, withInlinedConfig, workbenchAsset, workbenchSecurityPolicy, workerFor,
} from "./worker.mjs";

export default workerFor(async (request, env, { pathname: path, search }) => {
  const security = securityPolicy(env);
  if (path === "/robots.txt") return text(200, "User-agent: *\nDisallow: /\n", request, env);
  if (path === "/web-config.json") {
    return text(200, JSON.stringify(webConfig(env)), request, env, "application/json; charset=utf-8");
  }

  // Beta transition (1–2 days). Keep the authority fixed even for /workbench//host.
  if (path === "/workbench" || path.startsWith("/workbench/")) {
    const target = path.slice("/workbench".length).replace(/^\/+/, "");
    return new Response(null, { status: 302, headers: headers({ Location: `/${target}${search}` }, NO_STORE, security) });
  }

  async function asset(name, cache, policy = security, type) {
    const file = await found(env, request, name);
    return file ? decorate(file, cache, policy, type) : notFound(request, env);
  }

  if (path === "/browser/live" || path === "/browser/live/") return asset("/browser/live/index.html", NO_STORE);
  if (path.startsWith("/browser/live/")) return asset(path, NO_STORE);
  if (path === "/file-preview.html") return asset(path, NO_STORE, filePreviewPolicy(env));
  if (path === "/annotation-assets/capture.html") return asset(path, NO_STORE, CAPTURE_POLICY);
  if (path.startsWith("/voice-input/cdn/")) return voiceInputFile(request, env, path, security, "/voice-input/");
  const manifest = path === "/workbench-prefetch.json";
  const file = manifest ? { cache: REVALIDATE, type: "application/json; charset=utf-8" } : workbenchAsset(path);
  if (file) {
    const response = await asset(path, file.cache, security, file.type);
    if (manifest || path.startsWith("/assets/")) {
      response.headers.set("Access-Control-Allow-Origin", new URL(env.WEBSITE_URL).origin);
    }
    return response;
  }
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (workbenchAsset(`${path}/`) || (name.includes(".") && !name.endsWith(".html"))) {
    return notFound(request, env);
  }

  const page = await found(env, request, "/index.html");
  if (!page) return notFound(request, env);
  const response = await withInlinedConfig(page, request, env, workbenchSecurityPolicy(env));
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
});
