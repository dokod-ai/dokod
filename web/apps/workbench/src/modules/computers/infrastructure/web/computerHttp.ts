import { watchConnectorMCPReturn } from "./connectorMCPReturn";
import { type DokodClient, DokodServerError } from "@dokod/sdk";
import { t } from "../../../../i18n";
import { keyParam } from "../../../../i18n/keyParam";
import { localizeError } from "../../../../shared/errors";
import { retryDynamicImport } from "../../../../shared/preloadableLazy";
import {
  ConnectorsUnavailable,
  type ComputerPort,
} from "../../ports/computerPort";

function invalid(whatKey: string): never {
  throw new Error(t("computers.connectors.invalidResponse", { what: keyParam(whatKey) }));
}

const connectorAccountMessageKeys: Readonly<Record<string, string>> = {
  CONNECTOR_ACCOUNT_LIMIT_REACHED: "computers.connectors.errors.CONNECTOR_ACCOUNT_LIMIT_REACHED",
  CONNECTOR_ACCOUNT_LABEL_CONFLICT: "computers.connectors.errors.CONNECTOR_ACCOUNT_LABEL_CONFLICT",
  CONNECTOR_ACCOUNT_NOT_FOUND: "computers.connectors.errors.CONNECTOR_ACCOUNT_NOT_FOUND",
};

const connectorEntityMessageKeys: Readonly<Record<string, string>> = {
  ...connectorAccountMessageKeys,
  NOT_FOUND: "computers.connectors.errors.NOT_FOUND",
  UNIMPLEMENTED: "computers.connectors.errors.UNIMPLEMENTED",
  ABORTED: "computers.connectors.errors.ABORTED",
  FAILED_PRECONDITION: "computers.connectors.errors.FAILED_PRECONDITION",
  INVALID_ARGUMENT: "computers.connectors.errors.INVALID_ARGUMENT",
  UNAVAILABLE: "computers.connectors.errors.UNAVAILABLE",
  UNAUTHENTICATED: "computers.connectors.errors.UNAUTHENTICATED",
  INTERNAL: "computers.connectors.errors.INTERNAL",
};

function localizedError(keys: Readonly<Record<string, string>>): (error: unknown) => never {
  return (error: unknown): never => {
    if (error instanceof DokodServerError) {
      const key = keys[error.reason];
      if (key) localizeError(error, t(key));
    }
    throw error;
  };
}

/** A connector reply carries data; a refused one gets the page's wording for its code. */
function envelope<T>(
  work: Promise<T | null | undefined>,
  keys: Readonly<Record<string, string>> = connectorEntityMessageKeys,
): Promise<T> {
  return work.then(
    (data) => data ?? invalid("computers.connectors.invalidWhat.connectorResponse"),
    localizedError(keys),
  );
}

/** Ensures a non-empty reply without rewriting generic server codes to connector-entity wording. */
function requireReply<T>(work: Promise<T | null | undefined>): Promise<T> {
  return work.then(
    (data) => data ?? invalid("computers.connectors.invalidWhat.connectorResponse"),
  );
}

/**
 * Routes are not registered when the deployment disables Connectors, so a list
 * route (which names no resource) answering NOT_FOUND means the feature is off.
 */
function connectorService<T>(work: Promise<T>): Promise<T> {
  return work.catch((error: unknown) => {
    if (error instanceof DokodServerError && error.reason === "NOT_FOUND") throw new ConnectorsUnavailable();
    throw error;
  });
}

export function createWebComputerPort(dokod: DokodClient): ComputerPort {
  const accountSkillClient = dokod.skill;
  return {
    accountSkills: {
      ...accountSkillClient,
      // Only reading files picked for an import needs this code.
      inspect: async (files) => {
        const { inspectSkillFiles } = await retryDynamicImport(() => import("./skillFiles"));
        return inspectSkillFiles(files);
      },
    },
    directory: (query, signal) => connectorService(requireReply(dokod.connector.directory(query, signal))),
    accountConnectors: signal => connectorService(requireReply(dokod.connector.list(signal))),
    setAccountConnector: (key, enabled, signal) => envelope(dokod.connector.setEnabled(key, enabled, signal)),
    connectorRequest: (id, signal) => requireReply(dokod.connector.connectorRequest(id, signal)),
    selectForRequest: (id, thread, key, signal) => dokod.connector.selectForRequest(id, thread, key, signal).catch(localizedError(connectorAccountMessageKeys)),
    dismissRequest: (id, signal) => requireReply(dokod.connector.dismissRequest(id, signal)),
    listAuthorizations: (key, signal) => envelope(dokod.connector.listAuthorizations(key, signal), connectorAccountMessageKeys),
    beginAuthorization: (key, signal, options) => envelope(dokod.connector.beginAuthorization(key, signal, options)),
    watchMCPReturn: watchConnectorMCPReturn,
    refreshAuthorization: (id, signal) => envelope(dokod.connector.refreshAuthorization(id, signal)),
    disconnectAuthorization: (id, signal) => envelope(dokod.connector.disconnectAuthorization(id, signal)),
    setDefaultAuthorization: (id, signal) => envelope(dokod.connector.setDefaultAuthorization(id, signal)),
    updateAuthorizationLabel: (id, label, signal) => envelope(dokod.connector.updateAuthorizationLabel(id, label, signal)),
    githubConnectionConnection: (signal) => dokod.gitHubConnection.connection(signal),
    verifyGitHubConnection: (signal, options) => dokod.gitHubConnection.verify(signal, options),
    authorizeGitHubConnection: (signal, options) => dokod.gitHubConnection.authorize(signal, options),
    disconnectGitHubConnection: (signal) => dokod.gitHubConnection.disconnect(signal),
    openExternalUrl: (url) => Boolean(window.open(url, "_blank", "noopener,noreferrer")),
  };
}
