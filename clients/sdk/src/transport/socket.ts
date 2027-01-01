/** Standard WebSocket surface, supplied by Web or a Node host. No global constructor is used. */
export type DokodSocket = Pick<
  WebSocket,
  | "readyState"
  | "binaryType"
  | "send"
  | "close"
  | "addEventListener"
  | "removeEventListener"
  | "onopen"
  | "onmessage"
  | "onerror"
  | "onclose"
>;
export type DokodSocketFactory = (url: string) => DokodSocket;
