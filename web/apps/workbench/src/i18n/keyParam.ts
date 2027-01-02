/** Separates an unresolved key from its params, which have to stay with it until it resolves. */
export const UNRESOLVED_PARAMS = "\u2063";

/** Marks a param of `t` as a key, so it is given in the language of the text around it. */
export function keyParam(key: string): string {
  return `${key}${UNRESOLVED_PARAMS}{}`;
}
