// Sync Server-published TypeScript contract snapshots from contracts/server/ into clients/sdk/src/.
import { readFile, writeFile } from "node:fs/promises";

const check = process.argv.includes("--check");
const files = [
  ["http.generated.ts", "../src/transport/http.generated.ts"],
  ["errors.generated.ts", "../src/transport/errors.generated.ts"],
  ["conversation.generated.ts", "../src/agent/conversation.generated.ts"],
  ["realtime-events.generated.ts", "../src/agent/realtime-events.generated.ts"],
];

for (const [name, dest] of files) {
  const expected = await readFile(new URL(`../../../contracts/server/${name}`, import.meta.url), "utf8");
  const target = new URL(dest, import.meta.url);
  if (check) {
    const current = await readFile(target, "utf8").catch(() => "");
    if (current !== expected) {
      throw Error(`SDK contract ${name} differs from contracts/server/; run node clients/sdk/scripts/sync-ts-contracts.mjs`);
    }
  } else {
    await writeFile(target, expected, "utf8");
  }
}
