/**
 * Saves a switch the owner may flip again while it is being saved. One request
 * runs at a time, so the last choice is also the last one the server saves.
 * `saved` is the latest successful reply; `failure` is set when the last request failed.
 */
export async function saveLatestChoice<T>(
  first: boolean,
  latest: () => boolean | undefined,
  save: (choice: boolean) => Promise<T>,
  signal: AbortSignal,
): Promise<{ saved?: T; failure?: { error: unknown } }> {
  let sent = first;
  let saved: T | undefined;
  for (;;) {
    let failure: { error: unknown } | undefined;
    try {
      saved = await save(sent);
    } catch (error) {
      failure = { error };
    }
    const choice = latest() ?? sent;
    if (signal.aborted || choice === sent) return { saved, failure };
    sent = choice;
  }
}
