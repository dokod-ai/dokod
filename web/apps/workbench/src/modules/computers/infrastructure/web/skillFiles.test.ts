import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const JSZip = requireFromWeb("jszip") as typeof import("jszip");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith(".ts") && !parsed.pathname.includes("/node_modules/")) {
        const filePath = fileURLToPath(parsed);
        const transformed = esbuild.transformSync(readFileSync(filePath, "utf8"), {
          loader: "ts",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return { format: "module", source: transformed.code, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const { inspectSkillFiles } = await import("./skillFiles.ts");

async function buildInputZipFile(fileCount: number, nested: boolean): Promise<File> {
  const zip = new JSZip();
  zip.file("demo/SKILL.md", "---\nname: demo\ndescription: Boundary test\n---\nbody\n", {
    createFolders: false,
  });
  for (let i = 1; i < fileCount; i += 1) {
    const rel = nested ? `sub-${i % 4}/f-${String(i).padStart(4, "0")}.txt` : `f-${String(i).padStart(4, "0")}.txt`;
    zip.file(`demo/${rel}`, "x", { createFolders: false });
  }
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "STORE" });
  return new File([bytes], "demo.zip", { type: "application/zip" });
}

describe("inspectSkillFiles", () => {
  it("packs 1024 regular files without synthesizing directory entries", async () => {
    for (const nested of [false, true]) {
      const input = await buildInputZipFile(1024, nested);
      const [result] = await inspectSkillFiles([input]);
      assert.ok(result);
      assert.equal(result.name, "demo");

      const repacked = await JSZip.loadAsync(await result.archive.arrayBuffer());
      const allEntries = Object.values(repacked.files);
      const dirEntries = allEntries.filter((entry) => entry.dir);
      assert.equal(dirEntries.length, 0);
      assert.equal(allEntries.length, 1024);
    }
  });

  it("rejects 1025 regular files during local inspection", async () => {
    const input = await buildInputZipFile(1025, false);
    await assert.rejects(
      () => inspectSkillFiles([input]),
      (err: unknown) => err instanceof Error && err.message === "computers.skills.errors.tooManyFiles",
    );
  });

  it("refuses a folder named like a Workflow", async () => {
    const zip = new JSZip();
    zip.file("workflow-demo/SKILL.md", "---\nname: demo\ndescription: d\n---\n");
    const bytes = await zip.generateAsync({ type: "uint8array" });
    const input = new File([bytes], "demo.zip", { type: "application/zip" });
    await assert.rejects(
      () => inspectSkillFiles([input]),
      (err: unknown) =>
        err instanceof Error && err.message === "computers.skills.errors.workflowPrefix",
    );
  });

  it("enforces the 32 MiB limit per skill package (multi-skill batch, extracted limit, and repacked archive limit)", async () => {
    const makeSkillZip = async (dir: string, payloadBytes: Uint8Array) => {
      const zip = new JSZip();
      zip.file(`${dir}/SKILL.md`, `---\nname: ${dir}\ndescription: size test\n---\n`, { createFolders: false });
      zip.file(`${dir}/data.bin`, payloadBytes, { createFolders: false });
      const bytes = await zip.generateAsync({ type: "uint8array", compression: "STORE" });
      return new File([bytes], `${dir}.zip`, { type: "application/zip" });
    };

    // Two 17 MiB skills selected together (34 MiB combined) must both succeed since backend validates per skill.
    const [skillA, skillB] = await inspectSkillFiles([
      await makeSkillZip("skill-a", new Uint8Array(17 << 20)),
      await makeSkillZip("skill-b", new Uint8Array(17 << 20)),
    ]);
    assert.equal(skillA?.name, "skill-a");
    assert.equal(skillB?.name, "skill-b");

    // Incompressible payload whose extracted total equals 32 MiB passes extraction but repacks > 32 MiB -> fileTooLarge.
    const skillMd = "---\nname: incompressible\ndescription: repack check\n---\n";
    const payload = new Uint8Array((32 << 20) - Buffer.byteLength(skillMd));
    let x = 0x12345678;
    for (let i = 0; i < payload.length; i += 1) {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      payload[i] = x & 0xff;
    }
    const mdFile = new File([skillMd], "SKILL.md", { type: "text/markdown" });
    Object.defineProperty(mdFile, "webkitRelativePath", { value: "incompressible/SKILL.md" });
    const binFile = new File([payload], "data.bin", { type: "application/octet-stream" });
    Object.defineProperty(binFile, "webkitRelativePath", { value: "incompressible/data.bin" });
    await assert.rejects(
      () => inspectSkillFiles([mdFile, binFile]),
      (err: unknown) => err instanceof Error && err.message === "computers.skills.errors.fileTooLarge",
    );

    // Single skill whose extracted contents exceed 32 MiB -> extractedTooLarge.
    const tooLargeZip = new JSZip();
    tooLargeZip.file("over/SKILL.md", "---\nname: over\ndescription: d\n---\n", { createFolders: false });
    tooLargeZip.file("over/a.bin", new Uint8Array(17 << 20), { createFolders: false });
    tooLargeZip.file("over/b.bin", new Uint8Array(16 << 20), { createFolders: false });
    const compressedOver = await tooLargeZip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    await assert.rejects(
      () => inspectSkillFiles([new File([compressedOver], "over.zip", { type: "application/zip" })]),
      (err: unknown) => err instanceof Error && err.message === "computers.skills.errors.extractedTooLarge",
    );
  });
});
