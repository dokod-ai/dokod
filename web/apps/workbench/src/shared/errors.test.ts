import assert from "node:assert/strict";
import { it } from "node:test";
import { DokodServerError, type DokodErrorReason } from "@dokod/sdk";
import "../../scripts/resolveTestModules.mjs";

const { errorMessage } = await import("./errors.ts");

it("names a refused quote and an unfinished computer deletion instead of the generic failure", () => {
  const reasons: DokodErrorReason[] = ["REPLY_TARGET_CHANGED", "REPLY_TARGET_UNSUPPORTED", "WORKSPACE_DELETE_UNCONFIRMED"];
  const shown = reasons.map((reason) => errorMessage(new DokodServerError("server text", 200, reason), "generic failure"));
  assert.equal(new Set([...shown, "server text", "generic failure"]).size, reasons.length + 2, String(shown));
});
