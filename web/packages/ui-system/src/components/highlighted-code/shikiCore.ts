import type {
  HighlighterCore,
  LanguageRegistration,
  ThemedTokenWithVariants
} from "@shikijs/core";
import { dokodCodeThemeDark, dokodCodeThemeLight } from "./dokodCodeTheme";

export interface CodeToken {
  readonly content: string;
  readonly light: string;
  readonly dark: string;
}

export type CodeLine = readonly CodeToken[];

const languageLoaders: Readonly<
  Record<string, () => Promise<LanguageRegistration[]>>
> = {
  c: () => import("@shikijs/langs/c").then((module) => module.default),
  cpp: () => import("@shikijs/langs/cpp").then((module) => module.default),
  csharp: () =>
    import("@shikijs/langs/csharp").then((module) => module.default),
  css: () => import("@shikijs/langs/css").then((module) => module.default),
  diff: () => import("@shikijs/langs/diff").then((module) => module.default),
  docker: () =>
    import("@shikijs/langs/docker").then((module) => module.default),
  go: () => import("@shikijs/langs/go").then((module) => module.default),
  html: () => import("@shikijs/langs/html").then((module) => module.default),
  java: () => import("@shikijs/langs/java").then((module) => module.default),
  javascript: () =>
    import("@shikijs/langs/javascript").then((module) => module.default),
  json: () => import("@shikijs/langs/json").then((module) => module.default),
  json5: () => import("@shikijs/langs/json5").then((module) => module.default),
  jsonc: () => import("@shikijs/langs/jsonc").then((module) => module.default),
  jsx: () => import("@shikijs/langs/jsx").then((module) => module.default),
  kotlin: () =>
    import("@shikijs/langs/kotlin").then((module) => module.default),
  less: () => import("@shikijs/langs/less").then((module) => module.default),
  lua: () => import("@shikijs/langs/lua").then((module) => module.default),
  make: () => import("@shikijs/langs/make").then((module) => module.default),
  markdown: () =>
    import("@shikijs/langs/markdown").then((module) => module.default),
  php: () => import("@shikijs/langs/php").then((module) => module.default),
  powershell: () =>
    import("@shikijs/langs/powershell").then((module) => module.default),
  python: () =>
    import("@shikijs/langs/python").then((module) => module.default),
  ruby: () => import("@shikijs/langs/ruby").then((module) => module.default),
  rust: () => import("@shikijs/langs/rust").then((module) => module.default),
  scss: () => import("@shikijs/langs/scss").then((module) => module.default),
  shellscript: () =>
    import("@shikijs/langs/shellscript").then((module) => module.default),
  sql: () => import("@shikijs/langs/sql").then((module) => module.default),
  swift: () => import("@shikijs/langs/swift").then((module) => module.default),
  toml: () => import("@shikijs/langs/toml").then((module) => module.default),
  tsx: () => import("@shikijs/langs/tsx").then((module) => module.default),
  typescript: () =>
    import("@shikijs/langs/typescript").then((module) => module.default),
  xml: () => import("@shikijs/langs/xml").then((module) => module.default),
  yaml: () => import("@shikijs/langs/yaml").then((module) => module.default)
};

const loadedLanguages = new Map<string, Promise<void>>();

/** Runs `create` on the first call and hands the same result back after. */
function once<T>(create: () => T): () => T {
  let value: { readonly current: T } | null = null;
  return () => (value ??= { current: create() }).current;
}

const loadHighlighter = once(async (): Promise<HighlighterCore> => {
  const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] =
    await Promise.all([
      import("@shikijs/core"),
      import("@shikijs/engine-javascript")
    ]);
  return createHighlighterCore({
    engine: createJavaScriptRegexEngine(),
    langs: [],
    themes: [dokodCodeThemeLight, dokodCodeThemeDark]
  });
});

function loadLanguage(language: string): Promise<void> {
  const loader = languageLoaders[language];
  if (!loader) {
    return Promise.reject(new Error(`Unsupported Shiki language: ${language}`));
  }
  const existing = loadedLanguages.get(language);
  if (existing) return existing;
  const work = (async () => {
    const [core, registration] = await Promise.all([
      loadHighlighter(),
      loader()
    ]);
    if (!core.getLoadedLanguages().includes(language)) {
      await core.loadLanguage(registration);
    }
  })();
  // A failed load must not poison the language for the rest of the session.
  loadedLanguages.set(
    language,
    work.catch((error: unknown) => {
      loadedLanguages.delete(language);
      throw error;
    })
  );
  return loadedLanguages.get(language)!;
}

function toLines(tokens: ThemedTokenWithVariants[][]): readonly CodeLine[] {
  return tokens.map((line) =>
    line.map((token) => ({
      content: token.content,
      // Keyed by the names the call below gives them, not by theme name, and
      // lower-cased so a token's colour is comparable to the palette it came
      // from however shiki spells it.
      light: (token.variants.light?.color ?? "").toLowerCase(),
      dark: (token.variants.dark?.color ?? "").toLowerCase()
    }))
  );
}

export async function tokenizeCodeWithShiki(
  code: string,
  language: string
): Promise<readonly CodeLine[] | null> {
  try {
    await loadLanguage(language);
    const core = await loadHighlighter();
    return toLines(
      core.codeToTokensWithThemes(code, {
        lang: language,
        themes: { light: "dokod-light", dark: "dokod-dark" }
      })
    );
  } catch {
    return null;
  }
}
