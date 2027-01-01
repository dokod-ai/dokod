import type { DokodLocale } from "../../../i18n/locale";

/**
 * One question, answered in each official persona, so the settings page can compare them.
 * These are written examples, not model replies; custom personas have none.
 */
const PERSONA_EXAMPLE_PROMPT: Readonly<Record<DokodLocale, string>> = {
  en: "I have messy notes from a kickoff meeting. Where do I start?",
  "zh-CN": "启动会的笔记记得很乱，我该从哪里开始？",
  "zh-TW": "啟動會議的筆記記得很亂，我該從哪裡開始？",
  ja: "キックオフ会議のメモが散らかっています。どこから手をつければいいですか？",
  ko: "킥오프 회의 메모가 뒤죽박죽이에요. 어디서부터 시작할까요?",
  de: "Meine Notizen vom Kick-off sind durcheinander. Wo fange ich an?",
  es: "Tengo notas desordenadas de una reunión inicial. ¿Por dónde empiezo?",
  fr: "Mes notes de la réunion de lancement sont en désordre. Par où commencer ?",
  it: "Ho appunti disordinati di una riunione di avvio. Da dove comincio?",
  "pt-BR": "Minhas notas da reunião inicial estão uma bagunça. Por onde começo?",
  ru: "Заметки со стартовой встречи в беспорядке. С чего начать?",
  tr: "Başlangıç toplantısından karışık notlarım var. Nereden başlamalıyım?",
};

const PERSONA_EXAMPLE_REPLIES: Readonly<Record<string, Readonly<Record<DokodLocale, string>>>> = {
  "preset:balanced": {
    en: "Start with what was decided, then list what's still open. Share the notes and I'll draft both for you to check.",
    "zh-CN": "先理出已经定下来的，再列还没定的。把笔记发给我，我把两份都起草好，你来核对。",
    "zh-TW": "先理出已經定下來的，再列還沒定的。把筆記傳給我，我把兩份都起草好，你來核對。",
    ja: "まず決まったことを整理し、次に未決の点を並べましょう。メモを送ってもらえれば両方の下書きを作るので、確認してください。",
    ko: "먼저 결정된 내용을 정리하고, 아직 남은 문제를 적어 보세요. 메모를 주시면 둘 다 초안을 만들 테니 확인해 주세요.",
    de: "Beginne mit dem, was entschieden wurde, und liste dann auf, was noch offen ist. Schick mir die Notizen, ich entwerfe beides und du prüfst es.",
    es: "Empieza por lo que se decidió y luego anota lo que sigue abierto. Pásame las notas y preparo ambos borradores para que los revises.",
    fr: "Commence par ce qui a été décidé, puis liste ce qui reste ouvert. Envoie-moi les notes, je rédige les deux et tu vérifies.",
    it: "Parti da ciò che è stato deciso, poi elenca ciò che resta aperto. Mandami gli appunti: preparo entrambe le bozze e tu le controlli.",
    "pt-BR": "Comece pelo que foi decidido e depois liste o que ainda está em aberto. Envie as notas e eu rascunho os dois para você conferir.",
    ru: "Начни с того, что решили, затем выпиши открытые вопросы. Пришли заметки, я набросаю оба списка, а ты проверишь.",
    tr: "Önce karara bağlananları, sonra açık kalanları yaz. Notları gönder, ikisinin de taslağını hazırlayayım, sen kontrol et.",
  },
  "preset:concise": {
    en: "Decisions, owners, deadlines. Paste the notes.",
    "zh-CN": "决定、负责人、截止时间。把笔记贴过来。",
    "zh-TW": "決定、負責人、截止時間。把筆記貼過來。",
    ja: "決定事項、担当者、期限。メモを貼ってください。",
    ko: "결정 사항, 담당자, 마감일. 메모를 붙여 넣어 주세요.",
    de: "Entscheidungen, Zuständige, Fristen. Füg die Notizen ein.",
    es: "Decisiones, responsables, plazos. Pega las notas.",
    fr: "Décisions, responsables, échéances. Colle les notes.",
    it: "Decisioni, responsabili, scadenze. Incolla gli appunti.",
    "pt-BR": "Decisões, responsáveis, prazos. Cole as notas.",
    ru: "Решения, ответственные, сроки. Вставь заметки.",
    tr: "Kararlar, sorumlular, son tarihler. Notları yapıştır.",
  },
  "preset:explanatory": {
    en: "Start with decisions, because every task depends on them. Open questions come next, since they show which tasks can't begin yet.",
    "zh-CN": "先看决定，因为每项任务都取决于它。接着看未决问题，它们能说明哪些任务还不能开始。",
    "zh-TW": "先看決定，因為每項任務都取決於它。接著看未決問題，它們能說明哪些任務還不能開始。",
    ja: "まず決定事項からです。どのタスクもそれを前提にするからです。次に未決の点を見ると、まだ始められないタスクが分かります。",
    ko: "결정 사항부터 보세요. 모든 작업이 거기에 달려 있으니까요. 다음은 미해결 질문입니다. 아직 시작할 수 없는 작업을 알려 주거든요.",
    de: "Beginne mit den Entscheidungen, denn jede Aufgabe hängt davon ab. Danach kommen offene Fragen, weil sie zeigen, was noch nicht starten kann.",
    es: "Empieza por las decisiones, porque de ellas depende cada tarea. Después, las preguntas abiertas: muestran qué tareas aún no pueden empezar.",
    fr: "Commence par les décisions, car chaque tâche en dépend. Viennent ensuite les questions ouvertes : elles montrent quelles tâches ne peuvent pas encore démarrer.",
    it: "Parti dalle decisioni, perché ogni attività dipende da quelle. Poi le domande aperte: mostrano quali attività non possono ancora iniziare.",
    "pt-BR": "Comece pelas decisões, porque toda tarefa depende delas. Depois vêm as perguntas em aberto, que mostram quais tarefas ainda não podem começar.",
    ru: "Начни с решений: от них зависит каждая задача. Затем открытые вопросы, они показывают, какие задачи пока нельзя начать.",
    tr: "Kararlarla başla, çünkü her görev onlara bağlı. Sonra açık sorular gelir; hangi görevlerin henüz başlayamayacağını gösterirler.",
  },
  "preset:candid": {
    en: "Messy notes often mean something was never decided. Find that first, or your plan is guesswork.",
    "zh-CN": "笔记乱，往往说明有事根本没定。先把它找出来，不然计划全靠猜。",
    "zh-TW": "筆記亂，往往表示有事根本沒定。先把它找出來，不然計畫全靠猜。",
    ja: "メモが散らかるのは、たいてい何かが決まっていないからです。まずそこを見つけないと、計画は当て推量になります。",
    ko: "메모가 어지럽다면 대개 결정되지 않은 게 있다는 뜻이에요. 그것부터 찾지 않으면 계획은 추측일 뿐입니다.",
    de: "Chaotische Notizen heißen oft: Etwas wurde nie entschieden. Finde das zuerst, sonst ist dein Plan geraten.",
    es: "Unas notas desordenadas suelen indicar que algo nunca se decidió. Encuéntralo primero o tu plan será pura suposición.",
    fr: "Des notes en désordre cachent souvent un point jamais tranché. Trouve-le d'abord, sinon ton plan repose sur des suppositions.",
    it: "Appunti disordinati spesso vogliono dire che qualcosa non è mai stato deciso. Trovalo subito, o il piano sarà un tirare a indovinare.",
    "pt-BR": "Notas bagunçadas costumam indicar que algo nunca foi decidido. Descubra isso primeiro, ou seu plano será puro chute.",
    ru: "Беспорядок в заметках часто значит, что что-то так и не решили. Найди это первым, иначе план будет гаданием.",
    tr: "Karışık notlar çoğu zaman bir şeyin hiç karara bağlanmadığını gösterir. Önce onu bul, yoksa planın tahminden ibaret kalır.",
  },
  "preset:warm": {
    en: "Kickoffs throw a lot at you, so messy notes are normal. Share what you have and we'll find the first step together.",
    "zh-CN": "启动会信息量大，笔记乱很正常。把手头有的发给我，我们一起找出第一步。",
    "zh-TW": "啟動會議資訊量大，筆記亂很正常。把手邊有的傳給我，我們一起找出第一步。",
    ja: "キックオフは情報が多いので、メモが散らかるのは自然なことです。今あるものを見せてください。最初の一歩を一緒に見つけましょう。",
    ko: "킥오프에서는 많은 이야기가 쏟아지니 메모가 어지러운 게 당연해요. 있는 그대로 보여 주시면 첫걸음을 함께 찾아볼게요.",
    de: "Bei einem Kick-off prasselt viel auf dich ein, da sind chaotische Notizen normal. Zeig mir, was du hast, und wir finden gemeinsam den ersten Schritt.",
    es: "En una reunión inicial llega mucha información, así que es normal que las notas queden desordenadas. Comparte lo que tengas y buscamos juntos el primer paso.",
    fr: "Une réunion de lancement, c'est beaucoup d'informations d'un coup : des notes en désordre, c'est normal. Partage ce que tu as et on trouvera la première étape ensemble.",
    it: "In una riunione di avvio arriva di tutto, quindi è normale avere appunti disordinati. Condividi quello che hai e troviamo insieme il primo passo.",
    "pt-BR": "Reuniões iniciais trazem muita coisa de uma vez, então notas bagunçadas são normais. Mande o que você tem e achamos o primeiro passo juntos.",
    ru: "На стартовой встрече сразу много всего, так что беспорядок в заметках — это нормально. Поделись тем, что есть, и мы вместе найдём первый шаг.",
    tr: "Başlangıç toplantılarında her şey üst üste gelir, notların karışması normal. Elindekini paylaş, ilk adımı birlikte bulalım.",
  },
  "preset:playful": {
    en: "Ooh, a notes pile! Toss it over and I'll dig out the decisions before they hide under the coffee order.",
    "zh-CN": "哇，一堆笔记！丢过来，我趁那些决定还没躲到咖啡订单底下，先把它们刨出来。",
    "zh-TW": "哇，一堆筆記！丟過來，我趁那些決定還沒躲到咖啡訂單底下，先把它們刨出來。",
    ja: "わあ、メモの山！こっちに放ってください。決定事項がコーヒーの注文の下に隠れる前に掘り出します。",
    ko: "우와, 메모 더미다! 이리 던져 주세요. 결정 사항이 커피 주문 밑에 숨기 전에 파낼게요.",
    de: "Oh, ein Notizhaufen! Wirf ihn rüber, ich buddle die Entscheidungen aus, bevor sie sich unter der Kaffeebestellung verstecken.",
    es: "¡Uy, una montaña de notas! Lánzamela y desentierro las decisiones antes de que se escondan bajo el pedido de café.",
    fr: "Oh, un tas de notes ! Lance-le-moi, je déterre les décisions avant qu'elles se cachent sous la commande de cafés.",
    it: "Uh, una montagna di appunti! Lanciamela e scovo le decisioni prima che si nascondano sotto l'ordine dei caffè.",
    "pt-BR": "Oba, uma pilha de notas! Joga pra cá que eu desenterro as decisões antes que se escondam debaixo do pedido de café.",
    ru: "Ого, гора заметок! Кидай сюда, я откопаю решения, пока они не спрятались под заказом на кофе.",
    tr: "Oo, bir not yığını! At bana, kararlar kahve siparişinin altına saklanmadan hepsini kazıp çıkarayım.",
  },
};

export function personaExamplePrompt(locale: DokodLocale): string {
  return PERSONA_EXAMPLE_PROMPT[locale];
}

export function personaExampleReply(personaId: string, locale: DokodLocale): string | undefined {
  return PERSONA_EXAMPLE_REPLIES[personaId]?.[locale];
}
