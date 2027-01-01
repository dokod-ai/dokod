// The languages dokod's product UI ships in, in language-menu order. They match
// the website; adding one means
// an entry here, its dictionaries in every i18n module, and the check-i18n list.
//
// `code` is the BCP 47 tag used for dictionaries, <html lang> and Intl.
// `sharedCode` is the value persisted in the cross-site `zk.locale` storage and
// cookie, written in the official site's URL-segment form.
// `nativeName` labels the language in the menu, whatever the UI language is.
// `textLayout` groups languages by how their text sets: 'cjk' runs without word
// spaces and stays short; 'alphabetic' breaks at spaces and runs longer.
// `browserPrefixes` are lowercase navigator.languages prefixes; a tag matches
// when equal to a prefix or continuing it after '-', and the longest prefix wins.
export const uiLocaleRegistry = [
  {
    code: "en",
    sharedCode: "en",
    nativeName: "English",
    textLayout: "alphabetic",
    browserPrefixes: ["en"]
  },
  {
    code: "ja",
    sharedCode: "ja",
    nativeName: "日本語",
    textLayout: "cjk",
    browserPrefixes: ["ja"]
  },
  {
    code: "es",
    sharedCode: "es",
    nativeName: "Español",
    textLayout: "alphabetic",
    browserPrefixes: ["es"]
  },
  {
    code: "pt-BR",
    sharedCode: "pt-br",
    nativeName: "Português (Brasil)",
    textLayout: "alphabetic",
    browserPrefixes: ["pt"]
  },
  {
    code: "ko",
    sharedCode: "ko",
    nativeName: "한국어",
    textLayout: "alphabetic",
    browserPrefixes: ["ko"]
  },
  {
    code: "de",
    sharedCode: "de",
    nativeName: "Deutsch",
    textLayout: "alphabetic",
    browserPrefixes: ["de"]
  },
  {
    code: "zh-CN",
    sharedCode: "zh",
    nativeName: "简体中文",
    textLayout: "cjk",
    browserPrefixes: ["zh"]
  },
  {
    code: "zh-TW",
    sharedCode: "zh-tw",
    nativeName: "繁體中文",
    textLayout: "cjk",
    browserPrefixes: ["zh-tw", "zh-hk", "zh-mo", "zh-hant"]
  },
  {
    code: "fr",
    sharedCode: "fr",
    nativeName: "Français",
    textLayout: "alphabetic",
    browserPrefixes: ["fr"]
  },
  {
    code: "it",
    sharedCode: "it",
    nativeName: "Italiano",
    textLayout: "alphabetic",
    browserPrefixes: ["it"]
  },
  {
    code: "tr",
    sharedCode: "tr",
    nativeName: "Türkçe",
    textLayout: "alphabetic",
    browserPrefixes: ["tr"]
  },
  {
    code: "ru",
    sharedCode: "ru",
    nativeName: "Русский",
    textLayout: "alphabetic",
    browserPrefixes: ["ru"]
  }
] as const;

type UiLocaleEntry = (typeof uiLocaleRegistry)[number];

export type UiLocale = UiLocaleEntry["code"];
