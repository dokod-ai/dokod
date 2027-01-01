import { configuredParentOrigin, installConnection } from "./rpc.ts";
import { SourceRuntime } from "./source.ts";

const configuredPagePath = (document.currentScript as HTMLScriptElement | null)?.dataset.cloudPagePath;
const runtime = new SourceRuntime(configuredPagePath);
installConnection("source", configuredParentOrigin(), () => runtime.ready(), (message, signal) => runtime.handle(message, signal), (notify) => runtime.subscribe(notify));
