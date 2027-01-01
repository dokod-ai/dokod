export const base = process.env.DOKOD_WORKBENCH_BASE ?? "/workbench/";
if (base !== "/" && base !== "/workbench/") {
  throw new Error("DOKOD_WORKBENCH_BASE must be / or /workbench/");
}

export const outDir = base === "/" ? "output/app" : "dist/workbench";
