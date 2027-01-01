import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createDokodClient,
  DokodClientError,
  DokodRequestError,
} from "@dokod/sdk";

const signal = () => new AbortController().signal;

test("malformed connector responses mark only writes as uncertain", async () => {
  const client = createDokodClient({
    fetch: async () => Response.json({ code: "OK", errmsg: "", data: { connectors: [{}], items: [{}], accounts: "bad" } }),
  });
  for (const read of [
    () => client.connector.list(signal()),
    () => client.connector.directory({}, signal()),
    () => client.connector.connectorRequest("req-1", signal()),
    () => client.connector.listAuthorizations("github", signal()),
  ]) {
    await assert.rejects(
      read(),
      (err) => err instanceof DokodClientError && err.kind === "INVALID_RESPONSE" && err.uncertain === false,
    );
  }
  for (const write of [
    () => client.connector.setEnabled("github", true, signal()),
    () => client.connector.beginAuthorization("github", signal()),
  ]) {
    await assert.rejects(
      write(),
      (err) => err instanceof DokodClientError && err.kind === "INVALID_RESPONSE" && err.uncertain === true,
    );
  }
});
