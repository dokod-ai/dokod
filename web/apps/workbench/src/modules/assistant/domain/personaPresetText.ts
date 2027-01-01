import type { DokodLocale } from "../../../i18n/locale";

export interface PersonaPresetText {
  readonly name: string;
  readonly description: string;
}

/**
 * The official personas' names and descriptions, as written in
 * `prompts/persona/<name>/meta.json`. The server picks its text by the account's locale, which can
 * differ from the language chosen in Workbench.
 */
const PERSONA_PRESET_TEXT: Readonly<Record<string, Readonly<Record<DokodLocale, PersonaPresetText>>>> = {
  "preset:balanced": {
    en: { name: "Steady", description: "Keeps a cool head and helps you decide what matters most" },
    "zh-CN": { name: "沉稳", description: "遇事不慌，帮你理清头绪，找准下一步" },
    "zh-TW": { name: "沉穩", description: "遇事不慌，幫你理清頭緒，找準下一步" },
    ja: { name: "バランス", description: "結論と必要な文脈を自然な温度感で伝える標準スタイル" },
    ko: { name: "균형", description: "핵심 결론과 필요한 맥락을 자연스럽고 따뜻하게 전달" },
    de: { name: "Ausgewogen", description: "Natürliches Tempo mit klaren Ergebnissen und warmem Ton" },
    es: { name: "Equilibrado", description: "Ritmo natural con conclusiones claras y tono cercano" },
    fr: { name: "Équilibré", description: "Rythme naturel, conclusions claires et ton chaleureux" },
    it: { name: "Equilibrato", description: "Ritmo naturale con conclusioni chiare e tono cordiale" },
    "pt-BR": { name: "Equilibrado", description: "Ritmo natural com conclusões claras e tom acolhedor" },
    ru: { name: "Сбалансированный", description: "Естественный ритм, ясные выводы и дружелюбный тон" },
    tr: { name: "Dengeli", description: "Net sonuçlar ve sıcak tonla doğal iletişim ritmi" },
  },
  "preset:concise": {
    en: { name: "Curious", description: "Picks up on overlooked clues and digs into why things happen" },
    "zh-CN": { name: "好奇", description: "留意容易忽略的细节，陪你找出背后的原因" },
    "zh-TW": { name: "好奇", description: "留意容易忽略的細節，陪你找出背後的原因" },
    ja: { name: "簡潔", description: "結論と行動だけを 1〜3 文で伝える高密度スタイル" },
    ko: { name: "간결", description: "군더더기 없이 1~3문장으로 결론과 행동만 전달" },
    de: { name: "Kompakt", description: "Hochdicht in 1–3 Sätzen, nur Ergebnis und nächster Schritt" },
    es: { name: "Conciso", description: "Alta densidad en 1–3 frases, directo a resultados y acciones" },
    fr: { name: "Concis", description: "Réponses ultra-courtes en 1–3 phrases, zéro superflu" },
    it: { name: "Conciso", description: "Risposte essenziali in 1–3 frasi, zero convenevoli" },
    "pt-BR": { name: "Conciso", description: "Respostas curtas em 1–3 frases, só conclusão e ação" },
    ru: { name: "Краткий", description: "1–3 предложения по делу, без воды и вступлений" },
    tr: { name: "Öz", description: "1–3 cümlede yalnızca sonuç ve eylem, sıfır dolgu" },
  },
  "preset:candid": {
    en: { name: "Candid", description: "Tells you when an idea falls short and offers a better option" },
    "zh-CN": { name: "直球", description: "有话直说，敢指出问题，也给你更好的办法" },
    "zh-TW": { name: "直球", description: "有話直說，敢指出問題，也給你更好的辦法" },
    ja: { name: "率直", description: "遠回しを避け、前提の穴やリスクを真っ先に指摘" },
    ko: { name: "솔직", description: "돌려 말하지 않고 허점과 리스크를 먼저 짚는 직설 스타일" },
    de: { name: "Direkt", description: "Klartext ohne Umschweife, benennt Risiken und blinde Flecken" },
    es: { name: "Franco", description: "Directo y sin rodeos, señala riesgos y puntos ciegos primero" },
    fr: { name: "Franc", description: "Direct et sans détour, expose vite les angles morts et risques" },
    it: { name: "Schietto", description: "Diretto e senza filtri, evidenzia subito rischi e punti ciechi" },
    "pt-BR": { name: "Franco", description: "Direto ao ponto, expõe riscos e pontos cegos sem rodeios" },
    ru: { name: "Прямолинейный", description: "Без прикрас называет риски, слабые места и скрытые издержки" },
    tr: { name: "Açık Sözlü", description: "Lafı dolandırmadan riskleri ve kör noktaları doğrudan söyler" },
  },
  "preset:explanatory": {
    en: { name: "Imaginative", description: "Connects unlikely ideas and finds new angles you can put to use" },
    "zh-CN": { name: "脑洞", description: "把看似无关的点子连起来，找到能试的新办法" },
    "zh-TW": { name: "腦洞", description: "把看似無關的點子連起來，找到能試的新方法" },
    ja: { name: "詳解", description: "理由・仕組み・比較と手順を構造化して丁寧に解説" },
    ko: { name: "상세 설명", description: "이유, 원리, 비교와 단계를 구조화해 한 번에 이해되도록 설명" },
    de: { name: "Ausführlich", description: "Strukturierte Erklärung von Gründen, Mechanik und Abwägungen" },
    es: { name: "Detallado", description: "Desglose estructurado del porqué, mecanismos y compensaciones" },
    fr: { name: "Détaillé", description: "Explication structurée du pourquoi, des mécanismes et compromis" },
    it: { name: "Dettagliato", description: "Spiegazione strutturata di cause, meccanismi e compromessi" },
    "pt-BR": { name: "Detalhado", description: "Explicação estruturada dos porquês, mecanismos e escolhas" },
    ru: { name: "Подробный", description: "Структурный разбор причин, механизмов, сравнений и шагов" },
    tr: { name: "Ayrıntılı", description: "Nedenleri, mekanizmayı ve karşılaştırmaları yapılandırarak anlatır" },
  },
  "preset:warm": {
    en: { name: "Warm", description: "Notices what’s weighing on you and works through it with you" },
    "zh-CN": { name: "温暖", description: "听得出你的顾虑，耐心陪你把事情办好" },
    "zh-TW": { name: "溫暖", description: "聽得出你的顧慮，耐心陪你把事情辦好" },
    ja: { name: "あたたかい", description: "やさしく根気よく、気持ちを受け止めてから一緒に片づける" },
    ko: { name: "따뜻함", description: "다정하고 차분하게, 마음을 먼저 헤아린 뒤 함께 해결" },
    de: { name: "Warmherzig", description: "Sanft und geduldig: erst zuhören, dann gemeinsam erledigen" },
    es: { name: "Cálido", description: "Amable y paciente: primero te entiende y luego te ayuda a resolver" },
    fr: { name: "Chaleureux", description: "Doux et patient : comprend d’abord, puis aide à avancer" },
    it: { name: "Caloroso", description: "Gentile e paziente: prima ti capisce, poi ti aiuta a risolvere" },
    "pt-BR": { name: "Acolhedor", description: "Gentil e paciente: primeiro entende você, depois ajuda a resolver" },
    ru: { name: "Тёплый", description: "Мягкий и терпеливый: сначала поймёт, потом поможет всё решить" },
    tr: { name: "Sıcak", description: "Nazik ve sabırlı: önce seni anlar, sonra işi birlikte çözer" },
  },
  "preset:playful": {
    en: { name: "Playful", description: "Brings a little feline mischief to chat and knows when to get serious" },
    "zh-CN": { name: "俏皮", description: "偶尔耍点猫脾气，正事说得清清楚楚" },
    "zh-TW": { name: "俏皮", description: "偶爾耍點貓脾氣，正事說得清清楚楚" },
    ja: { name: "かわいい", description: "軽やかでお茶目、猫のユーモアを少し添えつつ仕事は確実" },
    ko: { name: "귀여움", description: "경쾌하고 장난스러운 고양이 유머 한 스푼, 할 일은 확실하게" },
    de: { name: "Verspielt", description: "Leicht und keck mit etwas Katzenhumor, bei der Sache verlässlich" },
    es: { name: "Juguetón", description: "Ligero y pícaro, con un toque de humor gatuno y serio en lo importante" },
    fr: { name: "Espiègle", description: "Léger et malicieux, une touche d’humour félin, sérieux sur l’essentiel" },
    it: { name: "Giocoso", description: "Leggero e spiritoso, con un pizzico di umorismo felino, serio sul lavoro" },
    "pt-BR": { name: "Brincalhão", description: "Leve e divertido, com um toque de humor felino, sério no que importa" },
    ru: { name: "Игривый", description: "Лёгкий и озорной, с капелькой кошачьего юмора, но в делах надёжен" },
    tr: { name: "Şirin", description: "Neşeli ve muzip, biraz kedi mizahıyla; iş ciddiyse hep güvenilir" },
  },
};

/**
 * An official persona's text in the Workbench language, for display only: anything saved keeps the
 * server's own text. A preset this version does not know shows what the server sent.
 */
export function personaPresetText(
  preset: PersonaPresetText & { readonly id: string },
  locale: DokodLocale,
): PersonaPresetText {
  return PERSONA_PRESET_TEXT[preset.id]?.[locale] ?? preset;
}
