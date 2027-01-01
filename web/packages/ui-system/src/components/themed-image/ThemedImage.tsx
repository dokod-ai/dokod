import type { ComponentProps } from "react";

/** Native image semantics; an empty source renders no `src` attribute. */
export function ThemedImage({ src, alt, ...props }: ComponentProps<"img">) {
  return <img {...props} alt={alt} src={src || undefined} />;
}
