export interface RouterControlCommandInput {
  readonly text: string;
  readonly hasAttachments?: boolean;
  readonly hasReplyTo?: boolean;
  readonly hasWebsiteComments?: boolean;
}

function isBareRouterCommand(
  input: RouterControlCommandInput,
  command: "/stop" | "/clear",
): boolean {
  if (
    input.hasAttachments ||
    input.hasReplyTo ||
    input.hasWebsiteComments
  ) {
    return false;
  }
  return input.text.trim().toLowerCase() === command;
}

/**
 * Recognizes the Web Router `/stop` control command with the same matching rules
 * as IM channels: case-insensitive whole message after trimming whitespace, with
 * no attachments, reply quotes, or website comments.
 */
export function isRouterStopCommand(input: RouterControlCommandInput): boolean {
  return isBareRouterCommand(input, "/stop");
}

/**
 * Recognizes the Web Router `/clear` control command with the same matching rules
 * as `/stop` and IM channels.
 */
export function isRouterClearCommand(input: RouterControlCommandInput): boolean {
  return isBareRouterCommand(input, "/clear");
}

/** Recognizes any Web Router slash control command (`/stop` or `/clear`). */
export function isRouterControlCommand(input: RouterControlCommandInput): boolean {
  return isBareRouterCommand(input, "/stop") || isBareRouterCommand(input, "/clear");
}
