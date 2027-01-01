/**
 * `dokod.computer.changed` from the account's realtime connection: something
 * `/v1/computer` returns changed for `computerId`. `reread` is called after a
 * missed or unreadable hint and after a reconnect.
 */
export interface ComputerChangeHints {
  onChanged(handlers: { apply(computerId: string): void; reread(): void }): () => void;
}
