import { parseDokodLocale, type DokodLocale } from "../../../i18n/locale.ts";
import type { AssistantLocalePort } from "../ports/locale";

/** The language of the interface, kept in this browser and shared by its tabs. */
export interface UiLocalePort {
  /** The language this page shows. */
  current(): DokodLocale;
  /** The language kept in this browser, which another tab may have changed; null when none is. */
  stored(): DokodLocale | null;
  show(locale: DokodLocale): Promise<void>;
  keep(locale: DokodLocale): void;
  onShown(listener: (locale: DokodLocale) => void): () => void;
}

/** What this browser and the account last agreed on. `locale` is null after a choice the account does not have yet. */
export interface AgreedLocale {
  readonly locale: string | null;
}

export interface AgreedLocalePort {
  /** Null when this browser last agreed with another account, or never did. */
  read(): AgreedLocale | null;
  write(agreed: AgreedLocale): void;
}

export interface AssistantLocaleInput {
  readonly api: AssistantLocalePort;
  readonly ui: UiLocalePort;
  readonly agreed: AgreedLocalePort;
  /** Calls once the page has settled, and on every return to it. */
  onForeground(returned: () => void): () => void;
  /** The account has another language, or this page shows another: texts the server wrote are in the old one. */
  changed(): void;
}

/** One return to the page reports several events, and pages ask on their own. */
const CHECK_GAP_MS = 5_000;

/**
 * Keeps one language per account: the interface here, the mobile app, and what the server writes (official personas,
 * voice greetings, IM notices) all follow it. A language chosen here goes to the account; one chosen elsewhere is
 * taken over when the user returns to this page. Failures keep the language on screen and are tried again on the next
 * return, so nothing is shown for them.
 */
export class AssistantLocaleService {
  declare readonly _serviceBrand: undefined;
  private readonly input: AssistantLocaleInput;
  private readonly lifetime = new AbortController();
  private readonly releases: readonly (() => void)[];
  private running: Promise<void> | null = null;
  private adopting: DokodLocale | null = null;
  private choices = 0;
  private checkedAt = -Infinity;

  constructor(input: AssistantLocaleInput) {
    this.input = input;
    this.releases = [
      input.ui.onShown((locale) => this.chosen(locale)),
      input.onForeground(() => void this.sync()),
    ];
  }

  /** Agrees on a language with the account. Never rejects. */
  sync(force = false): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.running) return this.running;
    if (!force && Date.now() - this.checkedAt < CHECK_GAP_MS) return Promise.resolve();
    const run = this.settle().finally(() => {
      if (this.running === run) this.running = null;
    });
    this.running = run;
    return run;
  }

  dispose(): void {
    this.lifetime.abort();
    for (const release of this.releases) release();
  }

  private chosen(locale: DokodLocale): void {
    if (this.adopting === locale) return;
    this.choices++;
    this.input.agreed.write({ locale: null });
    void this.sync(true);
  }

  private async settle(): Promise<void> {
    const { signal } = this.lifetime;
    while (!signal.aborted) {
      const before = this.snapshot();
      let account = "";
      try {
        account = await this.exchange();
      } catch {
        // The next return to the page tries again.
      }
      if (signal.aborted) return;
      // The user chose a language here or in another tab meanwhile, so the answer is out of date.
      if (this.snapshot() !== before) continue;
      const locale = parseDokodLocale(account);
      if (!locale) return;
      this.checkedAt = Date.now();
      const { choices } = this;
      await this.adopt(locale);
      // Go round again only for a choice made while the account's language was loading.
      if (this.choices === choices) return;
    }
  }

  /** The account's language, after giving it the one chosen here if there is one. */
  private async exchange(): Promise<string> {
    const { api } = this.input;
    const { signal } = this.lifetime;
    const local = this.local();
    const agreed = this.input.agreed.read();
    if (!agreed || agreed.locale === local) {
      const { locale } = await api.get(signal);
      // Another tab may have chosen while this was out; `settle` sees that and starts over.
      if (locale || signal.aborted || this.local() !== local) return locale;
    }
    return (await api.save(local, signal)).locale;
  }

  private async adopt(locale: DokodLocale): Promise<void> {
    const { ui, agreed } = this.input;
    const shown = ui.current() === locale;
    if (shown) {
      ui.keep(locale);
    } else {
      this.adopting = locale;
      try {
        await ui.show(locale);
      } catch {
        return; // Its texts did not load; the next return tries again.
      } finally {
        this.adopting = null;
      }
      if (this.lifetime.signal.aborted || ui.current() !== locale) return;
    }
    const known = agreed.read()?.locale === locale;
    agreed.write({ locale });
    if (!shown || !known) this.input.changed();
  }

  private local(): DokodLocale {
    return this.input.ui.stored() ?? this.input.ui.current();
  }

  private snapshot(): string {
    return JSON.stringify([this.local(), this.input.agreed.read()]);
  }
}
