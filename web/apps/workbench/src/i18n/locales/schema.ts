export type DeepTranslationShape<T> = T extends string
  ? string
  : T extends Record<string, unknown>
    ? { readonly [K in keyof T]: DeepTranslationShape<T[K]> } & {
        readonly [K in keyof T as K extends `${infer Base}_other`
          ? `${Base}_${Intl.LDMLPluralRule}`
          : never]?: string;
      }
    : never;
