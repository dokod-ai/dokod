export type HtmlStaticResourceAttributeKind = "srcset" | "url";

export interface HtmlStaticResourceAttributeRule {
  readonly kind: HtmlStaticResourceAttributeKind;
  readonly name: string;
}

const STATIC_RESOURCE_ATTRIBUTES: ReadonlyMap<
  string,
  readonly HtmlStaticResourceAttributeRule[]
> = new Map([
  ["audio", [{ name: "src", kind: "url" }]],
  ["embed", [{ name: "src", kind: "url" }]],
  ["iframe", [{ name: "src", kind: "url" }]],
  [
    "img",
    [
      { name: "src", kind: "url" },
      { name: "srcset", kind: "srcset" },
    ],
  ],
  ["input", [{ name: "src", kind: "url" }]],
  ["link", [{ name: "href", kind: "url" }]],
  ["object", [{ name: "data", kind: "url" }]],
  ["script", [{ name: "src", kind: "url" }]],
  [
    "source",
    [
      { name: "src", kind: "url" },
      { name: "srcset", kind: "srcset" },
    ],
  ],
  ["track", [{ name: "src", kind: "url" }]],
  [
    "video",
    [
      { name: "poster", kind: "url" },
      { name: "src", kind: "url" },
    ],
  ],
]);

export function hasHtmlStaticResourceRules(tagName: string): boolean {
  return (
    STATIC_RESOURCE_ATTRIBUTES.has(tagName) ||
    STATIC_RESOURCE_ATTRIBUTES.has(tagName.toLowerCase())
  );
}

export function htmlStaticResourceRuleFor(
  tagName: string,
  attributeName: string,
): HtmlStaticResourceAttributeRule | null {
  const rules =
    STATIC_RESOURCE_ATTRIBUTES.get(tagName) ??
    STATIC_RESOURCE_ATTRIBUTES.get(tagName.toLowerCase());
  if (!rules) {
    return null;
  }
  const normalizedAttr = attributeName.toLowerCase();
  return rules.find((rule) => rule.name === normalizedAttr) ?? null;
}
