import type { DokodLocale } from "../../../i18n";

export type FaqTextSegment =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "strong"; readonly value: string }
  | { readonly kind: "code"; readonly value: string };

export type FaqAnswerBlock =
  | { readonly kind: "paragraph"; readonly segments: readonly FaqTextSegment[] }
  | { readonly kind: "list"; readonly items: ReadonlyArray<readonly FaqTextSegment[]> };

const faqGroups = [
  { id: "product", questions: ["q13", "q14", "q16", "q11", "q1"] },
  { id: "safety", questions: ["q3", "q8"] },
  { id: "tasks", questions: ["q9", "q10"] },
  { id: "cost", questions: ["q12", "q7"] },
] as const;

type GroupId = typeof faqGroups[number]["id"];
type QuestionId = typeof faqGroups[number]["questions"][number];

interface FaqEntry {
  readonly question: string;
  readonly blocks: readonly FaqAnswerBlock[];
  /** Replaces `blocks` once machine minutes are enforced for the account. */
  readonly enforcedBlocks?: readonly FaqAnswerBlock[];
}

export interface SettingsFaqLocale {
  readonly titles: Readonly<Record<GroupId, string>>;
  readonly items: Readonly<Record<QuestionId, FaqEntry>>;
}

export interface SettingsFaqCopy {
  readonly groups: readonly {
    readonly id: GroupId;
    readonly title: string;
    readonly items: readonly (FaqEntry & { readonly id: QuestionId })[];
  }[];
}

const faqLoaders: Record<DokodLocale, () => Promise<SettingsFaqLocale>> = {
  de: () => import("./faqLocales/de").then((m) => m.faqCopy),
  en: () => import("./faqLocales/en").then((m) => m.faqCopy),
  es: () => import("./faqLocales/es").then((m) => m.faqCopy),
  fr: () => import("./faqLocales/fr").then((m) => m.faqCopy),
  it: () => import("./faqLocales/it").then((m) => m.faqCopy),
  ja: () => import("./faqLocales/ja").then((m) => m.faqCopy),
  ko: () => import("./faqLocales/ko").then((m) => m.faqCopy),
  "pt-BR": () => import("./faqLocales/pt-BR").then((m) => m.faqCopy),
  ru: () => import("./faqLocales/ru").then((m) => m.faqCopy),
  tr: () => import("./faqLocales/tr").then((m) => m.faqCopy),
  "zh-CN": () => import("./faqLocales/zh-CN").then((m) => m.faqCopy),
  "zh-TW": () => import("./faqLocales/zh-TW").then((m) => m.faqCopy),
};

export async function importSettingsFaqCopy(locale: DokodLocale): Promise<SettingsFaqCopy> {
  const loader = faqLoaders[locale] ?? faqLoaders.en;
  const { titles, items } = await loader();
  return {
    groups: faqGroups.map(({ id, questions }) => ({
      id,
      title: titles[id],
      items: questions.map(questionId => ({ id: questionId, ...items[questionId] })),
    })),
  };
}
