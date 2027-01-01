import { configuredParentOrigin, installConnection } from "./rpc.ts";
import { RendererRuntime } from "./renderer.ts";
import { BridgeError } from "./core.ts";
import type { FrozenDocument } from "../contract.ts";

const runtime = new RendererRuntime();
installConnection("renderer", configuredParentOrigin(new URL(location.href).searchParams.get("parent") ?? undefined), () => ({}), (message, signal) => {
  if (message.kind !== "render") throw new BridgeError("INVALID_REQUEST");
  return runtime.render(message.snapshot as FrozenDocument, Number(message.deadlineAt), signal);
});
