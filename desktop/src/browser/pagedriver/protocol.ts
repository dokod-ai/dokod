/**
 * Typed IPC protocol between Electron main process (`DriverSupervisor`) and
 * the isolated `local-browser-driver` utilityProcess, which runs the page driver
 * that the cloud browser uses too.
 *
 * Security: `cdpToken` is delivered ONLY in the in-memory `init` message —
 * never via argv, environment variables, files, or logs.
 */

import type { Failure, PageMethod } from "@dokod/page-driver";

export type DriverMethod = PageMethod;

export interface DriverInvokeInput {
  /** The Agent session, whose tabs the driver can reach. */
  readonly controllerId: string;
  /** The driver connection. Its operations run one after another. */
  readonly driverKey: string;
  readonly method: DriverMethod;
  readonly input: Record<string, unknown>;
}

/** Why an operation failed. Its variant is `no_writes` when nothing has happened in the page. */
export type DriverFailure = Failure;

export type ParentToDriverMessage =
  | {
      readonly type: "init";
      readonly cdpEndpoint: string;
      readonly cdpToken: string;
    }
  | ({ readonly type: "invoke"; readonly requestId: string } & DriverInvokeInput)
  | { readonly type: "cancel"; readonly requestId: string }
  | { readonly type: "release"; readonly driverKey: string }
  | { readonly type: "shutdown" };

export type DriverToParentMessage =
  | { readonly type: "ready" }
  | {
      readonly type: "result";
      readonly requestId: string;
      readonly ok: true;
      readonly data: unknown;
    }
  | {
      readonly type: "result";
      readonly requestId: string;
      readonly ok: false;
      readonly failure: DriverFailure;
      /** What a failed script had already logged. */
      readonly report?: Record<string, unknown>;
    };
