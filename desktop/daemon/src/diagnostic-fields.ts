import { createHmac, randomBytes } from "node:crypto";

const salt = randomBytes(32);
export function alias(value: unknown) {
  return typeof value === "string" && value.length > 0 && value.length <= 512
    ? createHmac("sha256", salt).update(value).digest("hex").slice(0, 16) : undefined;
}

// Only exact, path-free diagnostics may pass through to stderr and the daemon log.
const startupFailures = new Set([
  "The local component program is not signed by dokod",
  "The local component archive does not match the version dokod.app pins",
  "dokod.app carries an invalid local component manifest",
  "Could not prepare the Computer image",
  "Could not check Full Disk Access for dokod Computer",
  "Invalid Computer registration",
]);

export function failure(error: unknown) {
  const message = error instanceof Error ? error.message : undefined;
  if (typeof message === "string") {
    if (startupFailures.has(message)) return message;
    if (message.startsWith("Expected an owner-private directory (0700) at "))
      return "Expected an owner-private directory (0700)";
  }
  const cause = error instanceof Error ? error.cause ?? error : error;
  if (cause instanceof Error && (cause.name === "TimeoutError" || cause.message === "RPC deadline exceeded")) return "timeout";
  if (cause instanceof SyntaxError) return "invalid_json";
  const code = (cause as NodeJS.ErrnoException | undefined)?.code;
  if (typeof code === "string") {
    if (/^(ENOTFOUND|EAI_AGAIN)$/.test(code)) return "dns";
    if (/^(ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ECONNRESET|EPIPE|ENOENT|EACCES|EPERM|ENOSPC|EADDRINUSE|EMFILE|ENFILE|ENOMEM|EROFS|EIO|EAGAIN|ENOEXEC|UND_ERR_SOCKET)$/.test(code)) return code;
    if (/^(UNAVAILABLE|UNAUTHENTICATED|PERMISSION_DENIED|DEADLINE_EXCEEDED|INTERNAL|RESOURCE_EXHAUSTED|INVALID_ARGUMENT)$/.test(code)) return code;
    if (/CERT|TLS|SSL/.test(code)) return "tls";
    if (/TIMEOUT|ETIMEDOUT/.test(code)) return "timeout";
  }
  const reason = (cause as { reason?: unknown } | undefined)?.reason;
  if (typeof reason === "string" && /^(UNAVAILABLE|UNAUTHENTICATED|PERMISSION_DENIED|COMPUTER_DELETED|DEADLINE_EXCEEDED|INTERNAL|RESOURCE_EXHAUSTED|INVALID_ARGUMENT)$/.test(reason)) return reason;
  if (cause instanceof Error && /Proxy response|Proxy Authentication/.test(cause.message)) return "proxy_rejected";
  return "unknown";
}

const gatewayEvents = new Set([
  "runtime.carrier.keepalive.unanswered", "runtime.carrier.keepalive.stopped",
  "command_gateway.session.closed", "command_gateway.session.opened", "sandbox.exec.yamux.accept.failed",
  "command_gateway.exec.upgrade.admitted", "command_gateway.exec.upgrade.succeeded",
  "command_gateway.exec.transport_loss.detected", "command_gateway.exec.receipt_delivery_failed",
  "command_gateway.shadow_reconcile.ready", "command_gateway.notify.subscribed",
  "command_gateway.detached.control", "command_gateway.exec.started", "command_gateway.exec.finished",
  "command_gateway.memory_pressure.started", "command_gateway.memory_pressure.unavailable",
  "command_gateway.memory_pressure.decision", "command_gateway.memory_pressure.stop_result",
  "command_gateway.memory_pressure.cleared",
]);

// Strings are arbitrary child input. Only these exact values may be logged.
const gatewayValues = {
  mode: ["observe", "enforce"],
  pressure: ["normal", "warning", "critical", "unknown"],
  decision: ["none", "would_stop", "stop"],
  result: ["exited", "unconfirmed"],
  detached_trigger: ["DETACHED_TRIGGER_TRANSPORT_LOSS"],
};

export function gatewayRecord(line: string) {
  let data;
  try { data = JSON.parse(line); } catch { return; }
  if (!gatewayEvents.has(data?.event)) return;
  const fields: Record<string, number | boolean | string> = {};
  for (const key of ["dial_id", "carrier_id", "request_id", "execution_id"]) {
    const value = alias(data[key]);
    if (value) fields[key] = value;
  }
  for (const key of ["active_streams", "stream_id", "ping_elapsed_ms", "last_rtt_us", "ping_count", "answered_count",
    "lifetime_ms", "ws_read_deadline_in_ms", "ws_last_ping_sent_age_ms", "ws_last_pong_received_age_ms",
    "ws_last_binary_read_age_ms", "ws_last_binary_write_age_ms", "duration_ms", "exit_code",
    "candidate_count", "detached_age_ms", "critical_ms"]) {
    if (Number.isSafeInteger(data[key])) fields[key] = data[key];
  }
  for (const key of ["time", "last_answered_at"]) {
    const value = data[key];
    if (typeof value === "string" && value.length <= 40 && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value)))
      fields[key] = new Date(value).toISOString();
  }
  for (const [key, values] of Object.entries(gatewayValues))
    if (values.includes(data[key])) fields[key] = data[key];
  for (const key of ["send_backlog", "found", "coherence_resumed"])
    if (typeof data[key] === "boolean") fields[key] = data[key];
  if (typeof data.error === "string")
    fields.reason = data.error.includes("close 1006") ? "abnormal_close" : data.error.includes("EOF") ? "eof"
      : data.error.includes("deadline") ? "timeout" : "unknown";
  return { event: data.event as string, ...fields, conn_id: alias(data.conn_id) };
}

const ownerEvents = new Set(["connection_opened", "path_opened", "path_selected", "path_closed", "connection_closed"]);
const ownerValues = {
  side: ["dial", "owner"],
  kind: ["direct_v4", "direct_v6", "relay", "other"],
  reason: ["local", "remote", "timed_out", "other"],
};

export function ownerRecord(data: Record<string, unknown> | null | undefined) {
  if (data?.type !== "event" || !ownerEvents.has(data.event as string)) return;
  const fields: Record<string, number | string> = {};
  for (const key of ["connection", "candidates", "tx_bytes", "rx_bytes", "rtt_ms",
    "sent_packets", "lost_packets", "congestion_events", "cwnd"]) {
    const value = data[key];
    if (Number.isSafeInteger(value) && (value as number) >= 0) fields[key] = value as number;
  }
  for (const [key, values] of Object.entries(ownerValues)) {
    if (values.includes(data[key] as string)) fields[key] = data[key] as string;
  }
  const peer = alias(data.peer);
  if (peer) fields.peer = peer;
  if (typeof data.path === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(data.path)) fields.path = data.path;
  return { event: "owner." + data.event, ...fields };
}

// Agent Host shares stderr with the VM network helper. Accept only diagnostics
// with known fields. In particular, never copy arbitrary stderr or error text.
const vmEvents = new Set(["vm.starting", "vm.ready", "vm.reconnected", "vm.stopped", "vm.vz", "vm.failure", "vm.network", "vm.unavailable"]);
const vmStages = new Set([
  "serve", "daemon_input", "boot_config", "data_dir", "data_disk", "cleanup", "clone_dir", "clone",
  "configure", "listen_control", "listen_workspace", "listen_dial", "start", "stop", "handshake", "boot_stopped", "boot_timeout",
  "unexpected_stop", "control_read", "control_connect", "activity_write", "activity_reply", "request_stop", "network_write", "shutdown_write", "shutdown_timeout",
  "workspace_accept", "dial_accept", "gateway_missing", "gateway_dial", "network_run", "network_setup", "network_buffer", "network_exit", "network_restart", "proxy",
]);
const vmReasons = new Set(["eof", "truncated", "cancelled", "closed", "native", "system", "timeout", "invalid_json", "exit", "unknown"]);
const vmCauses = new Set(["idle", "failure", "shutdown", "stalled", "restarted", "wake", "path_change"]);
const vmSteps = new Set(["prepare", "boot", "agent_ready"]);
const vmStates = new Set(["STATE_STOPPED", "STATE_STARTING", "STATE_RUNNING", "STATE_STOPPING", "STATE_FAILED"]);

export function rpcMethod(value: string) {
  return /^(?:dokod\.(?:agent|workspace|agentvm)\.v1\.(?:AgentService|WorkspaceService|AgentVM)\/)?[A-Z][A-Za-z0-9]{0,63}$/.test(value)
    ? value : "unknown";
}

export function rpcCode(value: unknown) {
  if (typeof value !== "string" || value.length > 80) return "unknown";
  if (/^ERROR_CODE_[A-Z_]{1,60}$/.test(value)) return value;
  switch (value.toLowerCase()) {
    case "cancelled": case "canceled": case "unknown": case "invalid_argument": case "deadline_exceeded":
    case "not_found": case "already_exists": case "permission_denied": case "resource_exhausted":
    case "failed_precondition": case "aborted": case "out_of_range": case "unimplemented":
    case "internal": case "unavailable": case "data_loss": case "unauthenticated": return value;
    default: return "unknown";
  }
}

// The size of a finished upload, from its reply. JSON carries an int64 as a string.
export function uploadedBytes(method: string, reply: unknown) {
  if (!/\/Put(File|UntouchedFile|DirectoryArchive)$/.test(method)) return;
  const { status, sizeBytes } = (reply ?? {}) as { status?: unknown; sizeBytes?: unknown };
  const size = Number(sizeBytes);
  return status === "ok" && Number.isSafeInteger(size) && size >= 0 ? size : undefined;
}

export function vmRecord(line: string) {
  let data;
  try { data = JSON.parse(line); } catch { return; }
  if (!vmEvents.has(data?.msg)) return;
  const fields: Record<string, number | boolean | string> = {};
  for (const key of ["duration_ms", "inflight", "errno", "native_code", "exit_code", "signal", "http_status",
    "prepare_ms", "boot_ms", "agent_ready_ms", "uptime_ms", "memory_mb", "memory_limit_mb"]) {
    if (Number.isSafeInteger(data[key])) fields[key] = data[key];
  }
  if (typeof data.time === "string" && /^\d{4}-\d\d-\d\dT/.test(data.time) && Number.isFinite(Date.parse(data.time)))
    fields.time = new Date(data.time).toISOString();
  if (typeof data.version === "string" && /^sha-[a-f0-9]{40}$/.test(data.version)) fields.version = data.version;
  if (typeof data.method === "string") fields.method = rpcMethod(data.method);
  if (typeof data.failed === "boolean") fields.failed = data.failed;
  if (vmStates.has(data.state)) fields.state = data.state;
  if (vmStages.has(data.stage)) fields.stage = data.stage;
  if (vmSteps.has(data.step)) fields.step = data.step;
  if (vmReasons.has(data.reason)) fields.reason = data.reason;
  if (vmCauses.has(data.cause)) fields.cause = data.cause;
  if (data.code) fields.code = rpcCode(data.code);
  if (["VZErrorDomain", "NSPOSIXErrorDomain", "NSCocoaErrorDomain"].includes(data.domain)) fields.domain = data.domain;
  return { event: data.msg as string, ...fields };
}
