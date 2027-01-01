import { HandoffListService } from "./application/handoffs-service";
import { createHandoffsApi } from "./infrastructure/web/handoffs-api";
import type { HandoffsApiPort } from "./ports/handoffs";
export type { HandoffsApiPort } from "./ports/handoffs";
export { createHandoffsApi };
export function createHandoffListService(api: HandoffsApiPort) { return new HandoffListService(api); }
