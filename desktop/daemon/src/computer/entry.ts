import type { PathMeasure } from "../path-measure.js";
import { nodeFile } from "./registration.js";
import { computerFetch } from "../mac-fetch.js";
import { createPrivateKey, createPublicKey, randomBytes } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { hostname } from "node:os";
import { join, relative, resolve } from "node:path";
import type { Session } from "@dokod/auth";
import { ControlError } from "../control-contract.js";
import { isMissing, writePrivate } from "../private-files.js";
import { nodeData, type NodeEndpoint } from "../node-transport.js";

// Local inputs from Computer registration. The relay and command gateway
// verify different grants and receive only their own public keys.
export type Configuration = {
  computerId: string;
  service: string;
  tunnelId: string;
  relayIssuer: string;
  relayUrl: string;
  relayKeys: { keys: unknown[] };
  signingDocument: unknown;
};
export type MacHome = { root: string; directory: string };
export type ComputerNode = NodeEndpoint & { configuration: Configuration };

function saveComputerNode(directory: string, node: ComputerNode) {
  return writePrivate(nodeFile(directory), JSON.stringify(node));
}

export class RegistrationChanged extends Error {}

// Snapshot routing and verifier inputs may rotate independently of enrollment.
export async function applySnapshot(directory: string, node: ComputerNode, signingFile: string, value: unknown) {
  const next = value as Configuration & { preview: object };
  if (!next?.computerId || !next.tunnelId || !next.service || !next.relayUrl || !next.relayIssuer ||
      !next.relayKeys?.keys?.length || !next.signingDocument || !next.preview)
    throw new ControlError("UNAVAILABLE", "Incomplete Computer snapshot");
  const config = node.configuration;
  if (next.computerId !== config.computerId) throw new RegistrationChanged("Computer identity changed");
  const { tunnelId, service, relayUrl, relayIssuer, relayKeys, signingDocument } = next;
  const restartOwner = tunnelId !== config.tunnelId || service !== config.service ||
    relayUrl !== config.relayUrl || relayIssuer !== config.relayIssuer;
  const signingChanged = !isDeepStrictEqual(config.signingDocument, signingDocument);
  if (restartOwner || signingChanged || !isDeepStrictEqual(config.relayKeys, relayKeys)) {
    if (signingChanged) await writePrivate(signingFile, JSON.stringify(signingDocument));
    const configuration = { computerId: config.computerId, tunnelId, service, relayUrl, relayIssuer, relayKeys, signingDocument };
    await saveComputerNode(directory, { ...node, configuration });
    Object.assign(config, configuration);
  }
  return { preview: next.preview, restartOwner };
}

// tunnel-native reads a raw Ed25519 seed. Keep it across failed PUTs so a
// lost reply can be recovered by registering the same public key again.
async function ownerIdentity(directory: string) {
  const file = join(directory, "owner.key");
  const seed = await readFile(file).catch(async error => {
    if (!isMissing(error)) throw error;
    const value = randomBytes(32);
    await writePrivate(file, value);
    return value;
  });
  if (seed.length !== 32) throw new ControlError("FAILED_PRECONDITION", "Invalid Computer owner key");
  // RFC 8410 PKCS#8 prefix for a 32-byte Ed25519 seed.
  const key = createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]),
    format: "der", type: "pkcs8",
  });
  return createPublicKey(key).export({ type: "spki", format: "der" }).subarray(-32).toString("hex");
}

export async function registerComputer(directory: string, login: Session, mac: MacHome, signal: AbortSignal, path?: PathMeasure): Promise<ComputerNode> {
  const home = relative(mac.root, mac.directory);
  if (!home || home === ".." || home.startsWith("../"))
    throw new ControlError("FAILED_PRECONDITION", "The Mac account home must be under /Users");
  const owner = await ownerIdentity(directory);
  const url = new URL("/v1/local-computers/owners/" + owner, login.dokodOrigin);
  const send = () => computerFetch(url, {
    method: "PUT", signal, redirect: "error", credentials: "omit",
    headers: { "content-type": "application/json", cookie: "session_id=" + login.sessionId },
    body: JSON.stringify({ name: hostname(), home }),
  });
  const response = await (path ? path.run(send) : send()).catch(() => {
    signal.throwIfAborted();
    throw new ControlError("UNAVAILABLE", "Could not register this Mac");
  });
  const data = await nodeData(response);
  if (!data?.computerId || !data.nodeCredential || !data.tunnelId || !data.service ||
      !data.relayIssuer || !data.relayUrl || !data.relayKeys?.keys?.length ||
      !data.signingDocument || typeof data.defaultCwd !== "string")
    throw new ControlError("UNAVAILABLE", "Incomplete Computer registration");
  const { computerId, nodeCredential, defaultCwd, tunnelId, service, relayIssuer, relayUrl, relayKeys, signingDocument } = data;
  const target = resolve(mac.root, defaultCwd);
  if (!target.startsWith(mac.directory + "/"))
    throw new ControlError("FAILED_PRECONDITION", "Invalid default working directory");
  await mkdir(target, { recursive: true, mode: 0o700 });
  const node = {
    path: "/v1/local-computers/" + encodeURIComponent(computerId), credential: nodeCredential,
    configuration: { computerId, tunnelId, service, relayIssuer, relayUrl, relayKeys, signingDocument },
  };
  signal.throwIfAborted();
  await saveComputerNode(directory, node);
  return node;
}
