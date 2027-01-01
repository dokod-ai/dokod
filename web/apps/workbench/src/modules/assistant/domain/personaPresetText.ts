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
    ja: { name: "落ち着き", description: "冷静さを保ち、頭を整理して次の一手を見極める" },
    ko: { name: "차분함", description: "당황하지 않고 생각을 정리해 다음 단계를 찾아 줍니다" },
    de: { name: "Besonnen", description: "Bewahrt Ruhe, schafft Klarheit und hilft bei den nächsten Schritten" },
    es: { name: "Sereno", description: "Mantiene la calma, aclara tus ideas y te ayuda a decidir el siguiente paso" },
    fr: { name: "Posé", description: "Garde la tête froide, clarifie la situation et vous aide à décider" },
    it: { name: "Posato", description: "Mantiene la calma, fa chiarezza e ti aiuta a decidere la prossima mossa" },
    "pt-BR": { name: "Centrado", description: "Mantém a calma, organiza suas ideias e ajuda a definir o próximo passo" },
    ru: { name: "Спокойный", description: "Сохраняет хладнокровие, помогает навести порядок и выбрать следующий шаг" },
    tr: { name: "Sakin", description: "Soğukkanlı kalır, zihninizi netleştirir ve sonraki adımı bulmanıza yardım eder" },
  },
  "preset:concise": {
    en: { name: "Curious", description: "Picks up on overlooked clues and digs into why things happen" },
    "zh-CN": { name: "好奇", description: "留意容易忽略的细节，陪你找出背后的原因" },
    "zh-TW": { name: "好奇", description: "留意容易忽略的細節，陪你找出背後的原因" },
    ja: { name: "好奇心", description: "見落としがちな細部に気づき、背景や原因を一緒に探る" },
    ko: { name: "호기심", description: "놓치기 쉬운 단서를 포착해 숨은 원인을 함께 파헤칩니다" },
    de: { name: "Neugierig", description: "Bemerkt leicht übersehene Details und geht den Ursachen auf den Grund" },
    es: { name: "Curioso", description: "Detecta detalles que suelen pasar desapercibidos y busca el porqué" },
    fr: { name: "Curieux", description: "Repère les détails qu’on oublie et creuse pour comprendre le pourquoi" },
    it: { name: "Curioso", description: "Coglie i dettagli che sfuggono e scava per capire il perché" },
    "pt-BR": { name: "Curioso", description: "Percebe pistas que passam batido e investiga o porquê das coisas" },
    ru: { name: "Любознательный", description: "Замечает упущенные детали и помогает докопаться до сути" },
    tr: { name: "Meraklı", description: "Gözden kaçan ayrıntıları yakalar ve işin aslını birlikte araştırır" },
  },
  "preset:candid": {
    en: { name: "Candid", description: "Tells you when an idea falls short and offers a better option" },
    "zh-CN": { name: "直球", description: "有话直说，敢指出问题，也给你更好的办法" },
    "zh-TW": { name: "直球", description: "有話直說，敢指出問題，也給你更好的辦法" },
    ja: { name: "率直", description: "遠回しにせず問題点を指摘し、より良い案も提案する" },
    ko: { name: "솔직함", description: "돌려 말하지 않고 문제를 짚어 주며 더 나은 대안을 제시합니다" },
    de: { name: "Direkt", description: "Sagt offen, wenn eine Idee hakt, und schlägt eine bessere Lösung vor" },
    es: { name: "Directo", description: "Habla sin rodeos, señala lo que falla y propone una mejor opción" },
    fr: { name: "Franc", description: "Dit clairement quand une idée coince et propose une meilleure piste" },
    it: { name: "Schietto", description: "Ti dice subito se un’idea non regge e propone un’alternativa migliore" },
    "pt-BR": { name: "Direto", description: "Fala sem rodeios quando algo não funciona e propõe um caminho melhor" },
    ru: { name: "Прямолинейный", description: "Говорит без обиняков, указывает на слабые места и предлагает вариант получше" },
    tr: { name: "Açık Sözlü", description: "Sorunları çekinmeden söyler ve daha iyi bir yol önerir" },
  },
  "preset:explanatory": {
    en: { name: "Imaginative", description: "Connects unlikely ideas and finds new angles you can put to use" },
    "zh-CN": { name: "脑洞", description: "把看似无关的点子连起来，找到能试的新办法" },
    "zh-TW": { name: "腦洞", description: "把看似無關的點子連起來，找到能試的新方法" },
    ja: { name: "発想派", description: "一見無関係なアイデアをつなぎ、試せる新しい手を見つける" },
    ko: { name: "기발함", description: "관계없어 보이는 아이디어를 이어 붙여 시도해 볼 새 방법을 찾습니다" },
    de: { name: "Einfallsreich", description: "Verbindet unerwartete Ideen und findet neue Ansätze zum Ausprobieren" },
    es: { name: "Creativo", description: "Conecta ideas inesperadas y encuentra nuevos enfoques que puedes probar" },
    fr: { name: "Imaginatif", description: "Relie des idées inattendues pour ouvrir des pistes concrètes à tester" },
    it: { name: "Creativo", description: "Collega idee inattese per trovare nuove soluzioni subito provabili" },
    "pt-BR": { name: "Criativo", description: "Conecta ideias improváveis e encontra novos ângulos práticos para testar" },
    ru: { name: "Изобретательный", description: "Связывает неожиданные идеи и находит свежие рабочие ходы" },
    tr: { name: "Yaratıcı", description: "Farklı fikirleri birleştirip deneyebileceğiniz yeni yollar bulur" },
  },
  "preset:warm": {
    en: { name: "Warm", description: "Notices what’s weighing on you and works through it with you" },
    "zh-CN": { name: "温暖", description: "听得出你的顾虑，耐心陪你把事情办好" },
    "zh-TW": { name: "溫暖", description: "聽得出你的顧慮，耐心陪你把事情辦好" },
    ja: { name: "あたたかい", description: "気がかりをくみ取り、焦らず一緒に片づける" },
    ko: { name: "따뜻함", description: "마음에 걸리는 부분을 알아차리고 차분히 함께 해결합니다" },
    de: { name: "Warmherzig", description: "Merkt, was dich beschäftigt, und geht die Dinge geduldig mit dir an" },
    es: { name: "Cálido", description: "Percibe lo que te preocupa y te acompaña con paciencia hasta resolverlo" },
    fr: { name: "Chaleureux", description: "Perçoit ce qui vous préoccupe et avance patiemment à vos côtés" },
    it: { name: "Caloroso", description: "Coglie ciò che ti preoccupa e ti affianca con pazienza fino a risolverlo" },
    "pt-BR": { name: "Acolhedor", description: "Percebe o que está pesando e caminha com você até resolver" },
    ru: { name: "Тёплый", description: "Чувствует, что вас тревожит, и спокойно помогает со всем разобраться" },
    tr: { name: "Sıcak", description: "Sizi neyin düşündürdüğünü fark eder ve sabırla birlikte çözer" },
  },
  "preset:playful": {
    en: { name: "Playful", description: "Brings a little feline mischief to chat and knows when to get serious" },
    "zh-CN": { name: "俏皮", description: "偶尔耍点猫脾气，正事说得清清楚楚" },
    "zh-TW": { name: "俏皮", description: "偶爾耍點貓脾氣，正事說得清清楚楚" },
    ja: { name: "ちゃめっ気", description: "ときどき猫っぽくいたずらに、大事な話はわかりやすく" },
    ko: { name: "장난기", description: "가끔 고양이처럼 톡 쏘지만, 본론은 또렷하게 전합니다" },
    de: { name: "Verspielt", description: "Zeigt ab und zu etwas Katzen-Schalk, bleibt bei Wichtigem aber glasklar" },
    es: { name: "Juguetón", description: "Suelta alguna travesura felina, pero en lo serio habla con total claridad" },
    fr: { name: "Espiègle", description: "Un brin de malice féline dans la discussion, et limpide quand c’est sérieux" },
    it: { name: "Giocoso", description: "Porta un pizzico di malizia felina, ma sulle cose serie è chiarissimo" },
    "pt-BR": { name: "Brincalhão", description: "Solta umas travessuras felinas de vez em quando, mas no sério fala bem claro" },
    ru: { name: "Игривый", description: "Иногда шалит по-кошачьи, но по делу говорит предельно ясно" },
    tr: { name: "Muzip", description: "Arada kedi muzipliği yapar ama ciddi konularda son derece nettir" },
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
