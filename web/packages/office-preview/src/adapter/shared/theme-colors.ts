export type OoxmlThemeColorSchemeKey =
  | "colorSchemeAccent1"
  | "colorSchemeAccent2"
  | "colorSchemeAccent3"
  | "colorSchemeAccent4"
  | "colorSchemeAccent5"
  | "colorSchemeAccent6"
  | "colorSchemeBackground1"
  | "colorSchemeBackground2"
  | "colorSchemeFollowedHyperlink"
  | "colorSchemeHyperlink"
  | "colorSchemeText1"
  | "colorSchemeText2";

const THEME_COLOR_KEYS: Record<string, OoxmlThemeColorSchemeKey> = {
  accent1: "colorSchemeAccent1",
  accent2: "colorSchemeAccent2",
  accent3: "colorSchemeAccent3",
  accent4: "colorSchemeAccent4",
  accent5: "colorSchemeAccent5",
  accent6: "colorSchemeAccent6",
  background1: "colorSchemeBackground1",
  background2: "colorSchemeBackground2",
  bg1: "colorSchemeBackground1",
  bg2: "colorSchemeBackground2",
  dark1: "colorSchemeText1",
  dark2: "colorSchemeText2",
  dk1: "colorSchemeText1",
  dk2: "colorSchemeText2",
  followedhyperlink: "colorSchemeFollowedHyperlink",
  folhlink: "colorSchemeFollowedHyperlink",
  hyperlink: "colorSchemeHyperlink",
  hlink: "colorSchemeHyperlink",
  light1: "colorSchemeBackground1",
  light2: "colorSchemeBackground2",
  lt1: "colorSchemeBackground1",
  lt2: "colorSchemeBackground2",
  text1: "colorSchemeText1",
  text2: "colorSchemeText2",
  tx1: "colorSchemeText1",
  tx2: "colorSchemeText2"
};

export function themeColorSchemeKey(
  value: string | undefined
): OoxmlThemeColorSchemeKey | undefined {
  const key = value?.trim().toLowerCase() ?? "";
  return Object.hasOwn(THEME_COLOR_KEYS, key)
    ? THEME_COLOR_KEYS[key]
    : undefined;
}

export interface OoxmlThemeColor {
  name?: string;
  rgb?: string;
}

/** The parser lists the theme colours by name; colour lookups need them by key. */
export function themeColorSchemeFromOoxml(
  colors: OoxmlThemeColor[] | undefined
): Partial<Record<OoxmlThemeColorSchemeKey, string>> {
  return Object.fromEntries(
    (colors ?? []).map(({ name, rgb }) => [themeColorSchemeKey(name), rgb])
  );
}
