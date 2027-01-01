#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { createInterface } from "node:readline";

let gatewayPort;
createInterface({ input: process.stdin }).on("line", line => { gatewayPort = JSON.parse(line).gatewayPort; });

const socket = process.argv[4];
const directory = import.meta.dirname;
const record = line => appendFileSync(join(directory, "events"), line + "\n");
record("start");
if (existsSync(join(directory, "offline"))) process.exit(1);
// The VM of this host. Tests write the file to stop it, as the idle window does.
const vmState = join(directory, "vm-state");
writeFileSync(vmState, "STATE_STOPPED");
const vmLine = fields => process.stderr.write(JSON.stringify(fields) + "\n");
let vmReady = false;
const server = createServer(async (req, res) => {
  let body = "";
  for await (const part of req) body += part;
  record(body);
  const request = JSON.parse(body);
  if (req.url === "/dokod.agentvm.v1.AgentVM/Prewarm") {
    record("prewarm");
    if (existsSync(join(directory, "vm-hangs"))) return;
    const broken = existsSync(join(directory, "vm-broken"));
    writeFileSync(vmState, broken ? "STATE_FAILED" : "STATE_RUNNING");
    if (broken) {
      res.writeHead(503, {"content-type":"application/json"});
      res.end(JSON.stringify({code:"unavailable",message:"fixture VM"}));
      return;
    }
    if (!vmReady) vmLine({ msg: "vm.ready", duration_ms: 900, prepare_ms: 100, boot_ms: 500, agent_ready_ms: 300 });
    vmReady = true;
  }
  if (request.hold) return;
  if (request.crash) process.exit(1);
  if (req.url.endsWith("/StartTurn") || req.url.endsWith("/QueryTurn")) {
    res.writeHead(404, {"content-type":"application/json"});
    res.end(JSON.stringify({code:"not_found",message:"turn not found"}));
    return;
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ...(request.checkGateway ? { gatewayPort } : {}),
    ...(req.url.endsWith("AgentVM/Status") ? { state: readFileSync(vmState, "utf8") } : {}), pid: process.pid, method: req.url.slice(1) }));
});
server.listen(socket);
process.once("SIGTERM", () => {
  record("closed");
  if (vmReady) vmLine({ msg: "vm.stopped", cause: "shutdown", duration_ms: 5900, uptime_ms: 5000, memory_mb: 538, memory_limit_mb: 8192 });
  process.stdin.destroy();
  server.close();
  server.closeAllConnections();
});
