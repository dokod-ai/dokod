import assert from "node:assert/strict";
import { test } from "node:test";
import shared from "@dokod/page-driver/scenarios/long-output.json" with { type: "json" };
import { boundOutput } from "./long-output.ts";

/** Replaces the generators of a shared case. */
function expand(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(expand);
  if (!value || typeof value !== "object") return value;
  const [[key, count] = [], ...rest] = Object.entries(value);
  const list = (word: string) => Array.from({ length: Number(count) }, (_, i) => `${word} ${i + 1}`);
  if (rest.length === 0 && typeof count === "number") {
    if (key === "$lines") return list("line").join("\n");
    if (key === "$items") return list("item");
    if (key === "$json") return JSON.stringify(list("item"));
    if (key === "$run") return "x".repeat(count);
  }
  return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, expand(each)]));
}

interface Reply { output_file: string; text_files?: { field: string; file: string; lines: number }[]; summary?: unknown; hint: string }

for (const { name, value, expect } of shared.cases) {
  test(`long output: ${name}`, async () => {
    const files = new Map<string, string>();
    const data = expand(value) as Record<string, unknown>;
    const reply = await boundOutput(data, async (file, text) => (files.set(`/cache/${file}`, text), `/cache/${file}`));
    if (expect === "inline") {
      assert.equal(reply, data);
      assert.equal(files.size, 0);
      return;
    }
    const { output_file: output, text_files: texts = [], hint } = reply as unknown as Reply;
    assert.deepEqual(JSON.parse(files.get(output)!), data);
    assert.ok(hint.includes(output) && JSON.stringify(reply).length < 16 * 1024);
    assert.deepEqual(texts.map(({ field, file, lines }) => ({ field, ext: /\.\w+$/u.exec(file)![0], lines })),
      (expect as { field: string; ext: string; lines: number; holds: string }[]).map(({ field, ext, lines }) => ({ field, ext, lines })));
    (expect as { holds: string }[]).forEach(({ holds }, i) => assert.ok(files.get(texts[i]!.file)!.split("\n").includes(holds), holds));
  });
}

test("an output that cannot be saved is cut", async () => {
  const fail = async () => { throw new Error("disk full"); };
  const small = { result: "x".repeat(20_000) };
  assert.equal(await boundOutput(small, fail), small);
  const cut = await boundOutput({ result: "中".repeat(100_000) }, fail);
  assert.equal(cut.truncated, true);
  assert.equal(cut.output_file, undefined);
  assert.match(cut.preview as string, /^\{"result":"中+…$/u);
  assert.ok(Buffer.byteLength(cut.preview as string) <= 64 * 1024 + 3);
});
