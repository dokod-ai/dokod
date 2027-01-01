import type { FeishuRegistration as Registration, FeishuRegistrationBrand as RegistrationBrand, FeishuRegistrationStatus as RegistrationStatus } from "@dokod/sdk";
export type { Registration, RegistrationBrand, RegistrationStatus };
export type { FeishuRegistrationConnection as RegistrationConnection } from "@dokod/sdk";
export interface RegistrationState {
  readonly open: boolean;
  readonly brand: RegistrationBrand;
  readonly status: "idle" | "starting" | RegistrationStatus;
  readonly registration: Registration | null;
  readonly remainingSeconds: number;
  readonly error: string | null;
  readonly canRetry: boolean;
}
