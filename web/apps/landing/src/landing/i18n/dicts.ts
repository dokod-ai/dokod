/* 所有语言的词条。只给构建和检查用，浏览器里按需取，见 load.ts */
import type { Dictionary } from './en.ts';
import { LOAD } from './load.ts';

export const DICTS: Record<string, Dictionary> = Object.fromEntries(
  await Promise.all(Object.entries(LOAD).map(async ([code, load]) => [code, await load()] as const)),
);
