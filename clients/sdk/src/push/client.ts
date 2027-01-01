import type { DokodTransport } from "../transport/client.js";

interface PushDevice {
  /** Chosen by the app once per installation: 1 to 128 letters, digits, ".", "_" or "-". */
  deviceId: string;
  /** The token the system issued to this installation. */
  token: string;
  /** iOS bundle identifier or Android package name. */
  appId: string;
  /** BCP 47 tag of the language the app shows; notifications use it. */
  locale: string;
  appVersion: string;
}
export interface IOSPushDevice extends PushDevice {
  platform: "ios";
  provider: "apns";
  /** The APNs environment that issued the token: production for TestFlight and App Store builds. */
  environment: "production" | "sandbox";
}
export interface AndroidPushDevice extends PushDevice {
  platform: "android";
  provider: "fcm";
}
export type PushDeviceRegistration = IOSPushDevice | AndroidPushDevice;

/**
 * What a notification carries to the app: string values, at the top level of
 * an APNs payload and in the data of an FCM message. Ignore a payload whose
 * `v` or `kind` is unknown.
 */
export interface PushPayload {
  v: "1";
  kind: "question" | "approval" | "setup_request" | "reply" | "task_completed" | "task_failed";
  conversationKind?: "main" | "side";
  /** A project uses its side conversation ID. */
  projectId?: string;
  runId?: string;
  /** The published dialogue item. Failures use the Run outcome instead. */
  messageId?: string;
  conversationId: string;
  threadId?: string;
  replyId?: string;
  requestId?: string;
  /** Names the item: a later notification with the same tag replaces the earlier one. */
  tag: string;
}

export function createPushClient({ api }: DokodTransport<"push">) {
  return {
    /** Call at every start and whenever the system issues a new token. UNIMPLEMENTED when the deployment does not push to this platform. */
    async registerDevice(device: PushDeviceRegistration, signal: AbortSignal): Promise<void> {
      await api.registerPushDevice(signal, { body: device });
    },
    /** Call before signing out; an unknown device succeeds. */
    async unregisterDevice(deviceId: string, signal: AbortSignal): Promise<void> {
      await api.unregisterPushDevice(signal, { path: { deviceId }, body: {} });
    },
  };
}
export type PushClient = ReturnType<typeof createPushClient>;
