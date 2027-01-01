// Packs the compiled auth package as the npm package @dokod/auth without workspace devDependencies.
import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const stage = new URL("../../output/auth/package/", root);

rmSync(stage, { recursive: true, force: true });
cpSync(new URL("output", root), new URL("output", stage), { recursive: true });
cpSync(new URL("README.md", root), new URL("README.md", stage));
cpSync(new URL("LICENSE", root), new URL("LICENSE", stage));
const { devDependencies, scripts, ...manifest } = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
writeFileSync(new URL("package.json", stage), JSON.stringify(manifest, null, 2) + "\n");
const [{ filename }] = JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", ".."], { cwd: fileURLToPath(stage), encoding: "utf8" }));
renameSync(new URL("../" + filename, stage), new URL("../dokod-auth.tgz", stage));
rmSync(stage, { recursive: true, force: true });
