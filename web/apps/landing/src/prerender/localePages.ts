// Build-time prerender of the Landing page. `scripts/build.mjs` renders the template once per
// locale, so the edge Worker answers every locale URL with a page already in that language.
import { DEFAULT, LOCALES, route, type Locale } from "../landing/i18n/registry.ts";
import { render } from "../landing/render.ts";

/** Asset path of the page for `locale`; the default locale keeps `/landing/index.html`. */
function localePagePath({ code }: Locale): string {
  return code === DEFAULT ? "/landing/index.html" : `/landing/locales/${code}/index.html`;
}

/** Asset path of the manifest the edge Worker resolves locale pages from. */
export const LOCALE_PAGES_MANIFEST_PATH = "/landing/locales/index.json";

/** What the edge Worker needs to route each locale: its codes, public path and page file. */
export function localePagesManifest() {
  return {
    defaultLocale: DEFAULT,
    locales: LOCALES.map((locale) => ({
      code: locale.code,
      sharedCode: locale.path,
      path: route(locale),
      page: localePagePath(locale),
    })),
  };
}

/** Renders the Landing template once per supported locale. */
export function renderLocalePages(template: string) {
  return LOCALES.map((locale) => ({
    code: locale.code,
    path: localePagePath(locale),
    html: render(template, locale),
  }));
}
