import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import operations from "@dokod/page-driver/operations.json" with { type: "json" };
import { InvalidArguments, readArguments, type Operation } from "./operations.ts";

test("the arguments of an operation are checked, and get their defaults", () => {
  assert.deepEqual(readArguments("page record", { action: "start", fps: 5 }),
    { action: "start", fps: 5, max_duration_seconds: 180, width: 1280, height: 720 });
  const files = [{ name: "report", path: "/Users/alice/report.pdf" }];
  assert.deepEqual(readArguments("script run", { script: "return 1", files }), { script: "return 1", timeout_ms: 60_000, files });
  assert.deepEqual(readArguments("tab list", {}), {});

  for (const [operation, input, message] of [
    ["page record", { action: "pause" }, "action must be start or stop"],
    ["page record", {}, "action is required"],
    ["page record", { action: "start", fps: 16 }, "fps must be a whole number from 1 to 15"],
    ["page record", { action: "start", fps: "5" }, "fps must be a whole number from 1 to 15"],
    ["tab close", { owned: false }, "owned must be true"],
    ["tab new", { ephemeral: "yes" }, "ephemeral must be true or false"],
    ["tab handoff", { reason: "  " }, "reason must be a text that is not blank"],
    ["tab handoff", { reason: "x".repeat(501) }, "reason must be at most 500 characters long"],
    ["proxy write", { action: "set", domains: [] }, "domains must be a list of 1 to 32 items"],
    ["proxy write", { action: "set", domains: [1] }, "domains[0] must be a text"],
    ["script run", { script: "return 1", files: [{ name: "a-b" }] }, "files[0].name must be like ^[A-Za-z_][A-Za-z0-9_]{0,63}$"],
    // The cloud Browser has these, and the tab comes with the request.
    ["tab new", { profile_source: "empty" }, "profile_source is not an argument of this command"],
    ["script run", { script: "return 1", files: [{ name: "a", resource_id: "r" }] }, "files[0].resource_id is not an argument of this command"],
    ["tab claim", { tab_id: "tab_1" }, "tab_id is not an argument of this command"],
  ] as [Operation, Record<string, unknown>, string][]) {
    assert.throws(() => readArguments(operation, input), (error) => error instanceof InvalidArguments && error.message === message, message);
  }
});

test("dokod-browser is built with the operations of the page driver", async () => {
  // To update it: cp node_modules/@dokod/page-driver/operations.json native/dokod-browser/internal/command/
  assert.deepEqual(JSON.parse(await readFile("native/dokod-browser/internal/command/operations.json", "utf8")), operations);
});
