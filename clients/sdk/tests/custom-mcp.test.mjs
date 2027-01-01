import assert from "node:assert/strict";
import { test } from "node:test";
import { createDokodClient, DokodRequestError, parseCustomMCPPaste } from "@dokod/sdk";

const signal = () => new AbortController().signal;

const sampleServer = {
  id: "srv-1",
  slug: "linear",
  displayName: "Linear",
  url: "https://mcp.linear.app/mcp",
  transport: "auto",
  resolvedTransport: "streamable_http",
  enabled: true,
  status: "connected",
  errorCode: "",
  errorMessage: "",
  protocolVersion: "2025-06-18",
  headerNames: ["Authorization"],
  hasStaticOauthClient: false,
  toolCount: 1,
  tools: [{ name: "list_issues", title: "List Issues", description: "Lists issues" }],
  discoveredAtUnixMs: "1700000000000",
  epoch: "2",
  createdAtUnixMs: "1700000000000",
  updatedAtUnixMs: "1700000000000",
};

const sampleRequest = {
  id: "req-1",
  threadId: "thread-1",
  runId: "run-1",
  requestedUrl: "https://mcp.linear.app/mcp",
  requestedName: "Linear",
  reason: "Read Linear issues",
  serverId: "",
  state: "pending",
  expiresAtUnixMs: "2000000000000",
  inputId: "",
  acceptedInputId: "",
  continuationError: "",
  requiredScopes: ["issues:write"],
};

test("parseCustomMCPPaste handles URLs, mcpServers JSON, and strips placeholder headers", () => {
  assert.deepEqual(parseCustomMCPPaste("https://mcp.linear.app/mcp"), {
    url: "https://mcp.linear.app/mcp",
  });
  assert.deepEqual(
    parseCustomMCPPaste(
      JSON.stringify({
        mcpServers: {
          Linear: {
            url: "https://mcp.linear.app/mcp",
            type: "sse",
            headers: {
              "X-Real": "real-value",
              Authorization: "${LINEAR_API_KEY}",
              "X-Placeholder": "<YOUR_TOKEN>",
            },
          },
        },
      }),
    ),
    {
      url: "https://mcp.linear.app/mcp",
      displayName: "Linear",
      transport: "sse",
      headers: { "X-Real": "real-value" },
    },
  );
  assert.equal(parseCustomMCPPaste("http://localhost:8080/mcp"), null);
  assert.equal(parseCustomMCPPaste("not-json-or-https"), null);
});

