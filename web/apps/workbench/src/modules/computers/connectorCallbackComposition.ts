import type { DokodClient } from "@dokod/sdk";
import { t } from "../../i18n";
import { errorMessage } from "../../shared/errors";
import type { CompleteConnectorMCPAuthorization } from "./contract";
import { signalConnectorMCPReturn } from "./infrastructure/web/connectorMCPReturn";

/**
 * Standalone composition entry for `/connectors/mcp-callback` so the OAuth
 * callback route never pulls `ComputersService` or workbench bundles.
 */
export function createConnectorMCPCallback(
  client: DokodClient["connector"],
  signal: AbortSignal,
): CompleteConnectorMCPAuthorization {
  return async (input) => {
    try {
      const authorization = await client.completeMCPAuthorization(input, signal);
      const ok = authorization.state === "connected";
      return {
        ok,
        message: ok ? "" : t("computers.customMcp.errors.oauthIncomplete"),
        returnTarget: authorization.returnTarget,
      };
    } catch (error) {
      return { ok: false, message: errorMessage(error), returnTarget: "" };
    } finally {
      if (!signal.aborted) signalConnectorMCPReturn(input.state);
    }
  };
}
