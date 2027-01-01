import {
  INTEGRATION_TARGET_LOCALES,
  sortByLocaleAffinity,
} from "../../../shared/localeAffinity";

export type ChannelBrand = "slack" | "telegram" | "discord" | "lark" | "feishu";

export const CHANNEL_BRANDS: readonly ChannelBrand[] = [
  "slack",
  "telegram",
  "discord",
  "lark",
  "feishu",
];

/**
 * Returns all channel brands ordered by locale affinity.
 */
export function orderedChannelBrands(locale: string): readonly ChannelBrand[] {
  return sortByLocaleAffinity(
    CHANNEL_BRANDS,
    locale,
    (brand) => INTEGRATION_TARGET_LOCALES[brand],
  );
}

/** Counts distinct channel brands (all built-in brands plus any extra bound brand). */
export function countConnectableChannels(
  bindings: readonly { readonly brand: string }[],
): number {
  const brands = new Set<string>(CHANNEL_BRANDS);
  for (const binding of bindings) {
    if (binding.brand) brands.add(binding.brand);
  }
  return brands.size;
}

/** Counts distinct brands that have at least one connected binding. */
export function countConnectedChannelBrands<T extends { readonly brand: string }>(
  bindings: readonly T[],
  isConnected: (binding: T) => boolean,
): number {
  const connected = new Set<string>();
  for (const binding of bindings) {
    if (binding.brand && isConnected(binding)) {
      connected.add(binding.brand);
    }
  }
  return connected.size;
}

export interface ChannelBrandGroup<T extends { readonly brand: string }> {
  readonly brand: string;
  readonly bindings: readonly T[];
}

/**
 * Groups bindings so every channel brand occupies a single card slot:
 * connected brands come first (preserving binding order), followed by unbound
 * brands in locale-affinity order.
 */
export function groupChannelBindingsByBrand<T extends { readonly brand: string }>(
  bindings: readonly T[],
  orderedBrands: readonly ChannelBrand[],
): readonly ChannelBrandGroup<T>[] {
  const grouped = new Map<string, T[]>();
  for (const binding of bindings) {
    const key = binding.brand;
    const list = grouped.get(key);
    if (list) list.push(binding);
    else grouped.set(key, [binding]);
  }
  const result: ChannelBrandGroup<T>[] = [];
  for (const [brand, list] of grouped) {
    result.push({ brand, bindings: list });
  }
  for (const brand of orderedBrands) {
    if (!grouped.has(brand)) {
      result.push({ brand, bindings: [] });
    }
  }
  return result;
}
