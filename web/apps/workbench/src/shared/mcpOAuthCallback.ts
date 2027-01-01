export interface MCPOAuthCallbackInput {
  state: string;
  code: string;
  error: string;
}

export function captureMCPOAuthCallback(rawUrl: string, replacePath: (path: string) => void): MCPOAuthCallbackInput {
  const url = new URL(rawUrl);
  const input = {
    state: url.searchParams.get("state") ?? "",
    code: url.searchParams.get("code") ?? "",
    error: url.searchParams.get("error") ?? "",
  };
  if (url.search) replacePath(url.pathname);
  return input;
}
