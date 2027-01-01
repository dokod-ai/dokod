const LOCAL_RUN_FILE_ID_PREFIX = "local-run-file:";

/** Names a file read from this Mac. It means nothing outside this page, so it never goes to the Server. */
export function newLocalRunFileId(): string {
  return `${LOCAL_RUN_FILE_ID_PREFIX}${crypto.randomUUID()}`;
}

export function isLocalRunFileId(id: string): boolean {
  return id.startsWith(LOCAL_RUN_FILE_ID_PREFIX);
}
