/**
 * Paths of the GET requests whose network timing a client looks up in the browser's own records.
 * `{…}` stands for one path segment. Requests themselves always go through the SDK's methods.
 */
export const readPaths = {
  account: "/v1/account",
  accountConnectors: "/v1/connectors/account",
  accountTokenUsage: "/v1/account/token-usage",
  assistant: "/v1/assistant",
  assistantHome: "/v1/assistant/home",
  automations: "/v1/automations",
  computers: "/v1/computer",
  conversation: "/v1/threads/{id}/conversation",
  driveChildren: "/v1/drives/{driveId}/items/{itemId}/children",
} as const;
