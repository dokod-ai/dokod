/**
 * The languages of the workbench, by the same rules it picks one with
 * (`cloud/web/apps/workbench/src/i18n/locale.ts`): the shell's own menus and
 * dialogs must not speak another language than the page they surround.
 *
 * `shared` is the value the page keeps in its cookie. `prefixes` match system
 * languages; the longest match wins.
 */
const registry = [
  { code: "en", shared: "en", prefixes: ["en"] },
  { code: "ja", shared: "ja", prefixes: ["ja"] },
  { code: "es", shared: "es", prefixes: ["es"] },
  { code: "pt-BR", shared: "pt-br", prefixes: ["pt"] },
  { code: "ko", shared: "ko", prefixes: ["ko"] },
  { code: "de", shared: "de", prefixes: ["de"] },
  { code: "zh-CN", shared: "zh", prefixes: ["zh"] },
  { code: "zh-TW", shared: "zh-tw", prefixes: ["zh-tw", "zh-hk", "zh-mo", "zh-hant"] },
  { code: "fr", shared: "fr", prefixes: ["fr"] },
  { code: "it", shared: "it", prefixes: ["it"] },
  { code: "tr", shared: "tr", prefixes: ["tr"] },
  { code: "ru", shared: "ru", prefixes: ["ru"] },
] as const;

export type Locale = (typeof registry)[number]["code"];

/** The cookie in which the workbench keeps the language the user chose. */
export const localeCookie = "zk.locale";

export function parseLocale(raw: string | undefined): Locale | undefined {
  const tag = raw?.trim().toLowerCase().replaceAll("_", "-");
  if (!tag) return undefined;
  const exact = registry.find(({ code, shared }) => tag === shared || tag === code.toLowerCase());
  if (exact) return exact.code;
  let best: { code: Locale; length: number } | undefined;
  for (const { code, prefixes } of registry) {
    for (const prefix of prefixes) {
      if ((tag === prefix || tag.startsWith(prefix + "-")) && prefix.length > (best?.length ?? 0))
        best = { code, length: prefix.length };
    }
  }
  return best?.code;
}

/** What Electron's cookie store offers, so the rules run without a window. */
export interface LocaleCookies {
  get(filter: { url: string; name: string }): Promise<readonly { readonly value: string }[]>;
  on(event: "changed", listener: (event: unknown, cookie: { readonly name: string }) => void): unknown;
}

/**
 * Applies the language the workbench at `origin` shows, now and each time the
 * user picks another. The page writes the cookie only when they pick one; until
 * then it goes by the system languages, and so does the shell.
 */
export async function followLocale(
  cookies: LocaleCookies,
  origin: string,
  systemLanguages: () => readonly string[],
  apply: (locale: Locale) => void,
): Promise<void> {
  let applied: Locale | undefined;
  const update = async () => {
    const stored = await cookies.get({ url: origin, name: localeCookie }).catch(() => []);
    const locale = [stored[0]?.value, ...systemLanguages()].map(parseLocale).find(Boolean) ?? "en";
    if (locale === applied) return;
    applied = locale;
    apply(locale);
  };
  // Replacing a cookie reports a removal as well, so the store is asked what
  // holds now instead of trusting the event.
  cookies.on("changed", (_event, { name }) => { if (name === localeCookie) void update(); });
  await update();
}
