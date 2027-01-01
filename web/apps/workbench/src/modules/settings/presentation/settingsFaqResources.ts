import { createElement, type ReactNode } from "react";
import type { DokodLocale } from "../../../i18n";
import { preloadableLazy, retryDynamicImport } from "../../../shared/preloadableLazy";
import { importSettingsFaqCopy, type SettingsFaqCopy } from "./settingsFaqData";
import type { ExtraFaqItem } from "./SettingsFaqPanel";

const { Component: LazySettingsFaqPanel, preload: preloadPanel } = preloadableLazy(
  () => import("./SettingsFaqPanel"),
);

const loadedFaqCache = new Map<DokodLocale, SettingsFaqCopy>();
const faqRequests = new Map<DokodLocale, Promise<SettingsFaqCopy>>();
const failedFaqLoads = new Set<DokodLocale>();

export function getCachedSettingsFaqCopy(locale: DokodLocale): SettingsFaqCopy | null {
  return loadedFaqCache.get(locale) ?? null;
}

export function loadSettingsFaqCopy(locale: DokodLocale): Promise<SettingsFaqCopy> {
  const cached = getCachedSettingsFaqCopy(locale);
  if (cached) return Promise.resolve(cached);
  const pending = faqRequests.get(locale);
  if (pending) return pending;

  const request = retryDynamicImport(() => importSettingsFaqCopy(locale))
    .then((copy) => {
      loadedFaqCache.set(locale, copy);
      faqRequests.delete(locale);
      return copy;
    }, (error: unknown) => {
      // Suspense must read the same rejection until a user action starts a new request.
      failedFaqLoads.add(locale);
      throw error;
    });
  faqRequests.set(locale, request);
  return request;
}

export function preloadSettingsFaq(locale: DokodLocale) {
  if (failedFaqLoads.delete(locale)) faqRequests.delete(locale);
  return Promise.all([preloadPanel(), loadSettingsFaqCopy(locale)]);
}

export default function SettingsFaq({ locale, minutesEnforced, costExtraItems, costFooter }: {
  readonly locale: DokodLocale;
  readonly minutesEnforced: boolean;
  readonly costExtraItems?: readonly ExtraFaqItem[];
  readonly costFooter?: ReactNode;
}) {
  const copy = getCachedSettingsFaqCopy(locale) ?? loadSettingsFaqCopy(locale);
  return createElement(LazySettingsFaqPanel, { copy, minutesEnforced, costExtraItems, costFooter });
}
