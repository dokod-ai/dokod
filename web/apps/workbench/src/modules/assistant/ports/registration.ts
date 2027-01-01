import type { Registration, RegistrationBrand } from "../domain/registration";

export interface RegistrationApiPort {
  start(brand: RegistrationBrand, signal: AbortSignal): Promise<Registration>;
  get(id: string, signal: AbortSignal): Promise<Registration>;
}

