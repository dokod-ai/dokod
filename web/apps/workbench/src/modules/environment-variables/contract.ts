import { createDecorator } from "@dokod/infra/di";
import type { EnvironmentVariableRequest } from "@dokod/sdk";

export interface EnvironmentVariableForm {
  request: EnvironmentVariableRequest;
  values: Record<string, string>;
  shown: Record<string, boolean>;
  pending: boolean;
  error: string;
  note: string;
}

export interface EnvironmentVariableService {
  readonly _serviceBrand: undefined;
  readonly store: {
    readonly forms: Readonly<Record<string, Readonly<EnvironmentVariableForm>>>;
    readonly loadingIds: Readonly<Record<string, boolean>>;
    readonly loadErrors: Readonly<Record<string, string>>;
    readonly dismissingIds: Readonly<Record<string, boolean>>;
  };
  ensureRequest(id: string): void;
  refreshRequest(id: string): Promise<void>;
  edit(id: string, name: string, value: string): void;
  reveal(id: string, name: string): void;
  emptyFields(id: string): readonly string[];
  save(id: string, continueExecution: boolean, options?: { readonly allowEmptyValues?: boolean }): Promise<void>;
  continue(id: string): Promise<void>;
  dismiss(id: string): Promise<boolean>;
}

export const IEnvironmentVariable = createDecorator<EnvironmentVariableService>("dokod-environment-variable-requests");
