import { DokodServerError, type AgentThreadPrewarmTarget } from "@dokod/sdk";
import type { DokodPort } from "../ports/dokodPort";

/**
 * Returns true when the draft is solely a leading `/`, `$`, `¥`, or `￥` trigger token
 * (e.g. `/` or `/cheap`) being typed to open or filter the slash palette,
 * rather than manual prose composition.
 */
export function isComposerSlashMenuPrefix(text: string): boolean {
  const trimmed = text.trimStart();
  if (!trimmed) return false;
  return (
    (trimmed.startsWith("/") ||
      trimmed.startsWith("$") ||
      trimmed.startsWith("\u00a5") ||
      trimmed.startsWith("\uffe5")) &&
    !/\s/.test(trimmed)
  );
}

export class ComposerPrewarm {
  private timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * `quotaChanged` hears whether the last prewarm was refused for used-up Cloud Computer time (true) or went through
   * (false); other failures stay silent and change nothing.
   */
  constructor(
    private readonly port: DokodPort,
    private readonly signal: AbortSignal,
    private readonly quotaChanged: (exhausted: boolean) => void = () => {},
  ) {}

  changed(wasEmpty: boolean, hasText: boolean, target: () => AgentThreadPrewarmTarget | null): void {
    if (!hasText) this.cancel();
    if (!hasText || !wasEmpty || this.signal.aborted) return;
    const initial = target();
    if (!initial) return;
    this.cancel();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.signal.aborted) return;
      const current = target();
      if (current && JSON.stringify(current) === JSON.stringify(initial))
        void this.port.prewarmComposer(current, this.signal).then(
          () => {
            if (!this.signal.aborted) this.quotaChanged(false);
          },
          (error: unknown) => {
            if (!this.signal.aborted && error instanceof DokodServerError && error.reason === "COMPUTER_QUOTA_EXHAUSTED")
              this.quotaChanged(true);
          },
        );
    }, 350);
  }

  cancel(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
