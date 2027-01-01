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
    en: "Start with what everyone agreed on. I'll separate that from the open questions so you can see what needs attention first.",
    "zh-CN": "先把会上定下来的事圈出来。剩下的我帮你分一分，看看哪些今天就得跟进。",
    "zh-TW": "先把會上定下來的事圈出來。剩下的我幫你分一分，看看哪些今天就得跟進。",
    ja: "まず会議で決まったことを押さえましょう。残りは私が整理するので、今日中に動くべき点から確認できます。",
    ko: "먼저 회의에서 합의된 내용부터 추려 보세요. 나머지는 제가 정리해서 오늘 바로 챙길 일부터 보여 드릴게요.",
    de: "Fang mit dem an, worauf sich alle geeinigt haben. Den Rest sortiere ich für dich, damit du siehst, was heute noch ansteht.",
    es: "Empieza por lo que todos acordaron. Yo separo eso de las dudas abiertas para que veas qué requiere atención hoy mismo.",
    fr: "Commence par ce qui a été convenu par tous. Je vais trier le reste pour repérer ce qu'il faut traiter aujourd'hui.",
    it: "Parti dai punti già concordati. Al resto penso io, così vediamo cosa va seguito oggi.",
    "pt-BR": "Comece pelo que todos concordaram. Eu separo isso das dúvidas em aberto para você ver o que precisa de atenção primeiro.",
    ru: "Начни с того, о чём все договорились. Остальное я разберу и покажу, чем стоит заняться сегодня.",
    tr: "Önce herkesin üzerinde anlaştığı noktaları ayır. Gerisini açık sorularla birlikte ben sınıflandırayım, bugün hangisine bakman gerektiği netleşsin.",
  },
  "preset:concise": {
    en: "I’d look for dates that came up twice. Did ‘Friday’ start as a suggestion and end up as a deadline? Let’s check the wording.",
    "zh-CN": "我会先找反复出现的日期。比如两处都写着「周五」，一处是提议，另一处是拍板了吗？对照前后几句就有线索。",
    "zh-TW": "我會先找反覆出現的日期。比如兩處都寫著「週五」，一處是提議，另一處是拍板了嗎？對照前後幾句就有線索。",
    ja: "まず繰り返し出てくる日付を探します。たとえば2か所に「金曜」とあったら、片方は提案で、もう片方は確定の締切かもしれません。前後の言い回しを比べると手がかりが見えます。",
    ko: "먼저 반복해서 나오는 날짜부터 찾아볼게요. 예를 들어 두 곳에 ‘금요일’이 적혀 있다면 한쪽은 제안이고 다른 쪽은 확정 마감일일 수 있거든요. 앞뒤 문장을 대조해 보면 단서가 보입니다.",
    de: "Ich würde zuerst nach Daten suchen, die zweimal auftauchen. War „Freitag“ erst nur ein Vorschlag und am Ende schon eine Frist? Schauen wir uns den Wortlaut an.",
    es: "Yo buscaría primero las fechas que se repiten. ¿‘Viernes’ empezó como una sugerencia y acabó siendo la fecha límite? Revisemos cómo está redactado.",
    fr: "Je chercherais d'abord les dates qui reviennent deux fois. Est-ce que « vendredi » a commencé comme une suggestion avant de devenir une échéance ? Regardons la formulation.",
    it: "Cercherei prima le date che compaiono due volte. ‘Venerdì’ era partito come proposta ed è finito per diventare una scadenza? Controlliamo come è scritto.",
    "pt-BR": "Eu procuraria primeiro datas que aparecem duas vezes. Será que ‘sexta’ começou como sugestão e virou prazo? Vamos conferir o que está escrito.",
    ru: "Я бы сначала поискал даты, которые встречаются дважды. Не стала ли «пятница» из простого предложения жёстким сроком? Давай сравним формулировки.",
    tr: "Ben önce iki kez geçen tarihlere bakardım. ‘Cuma’ başta bir öneri olup sonradan teslim tarihine mi dönüştü? İfadelere birlikte bakalım.",
  },
  "preset:explanatory": {
    en: "Try writing tomorrow’s team update. ‘We agreed on ___, I’m starting ___, and I need ___ from you.’ Fill in the blanks from your notes.",
    "zh-CN": "试试倒着来，先写一条明早发给团队的消息：「昨天定了___，今天先做___，还差___。」再去笔记里找答案。",
    "zh-TW": "試試倒過來，先寫一則明早傳給團隊的訊息：「昨天定了___，今天先做___，還差___。」再去筆記裡找答案。",
    ja: "逆から考えて、明朝チームに送る連絡を先に書いてみましょう。「昨日決まったのは___、今日進めるのは___、まだ必要なのは___」——その空欄をメモから埋めていきます。",
    ko: "거꾸로 접근해 보세요. 내일 아침 팀에 보낼 메시지부터 먼저 써 보는 거예요. ‘어제 정한 건 ___, 오늘 시작할 건 ___, 아직 필요한 건 ___.’ 그런 다음 메모에서 빈칸을 채워 보세요.",
    de: "Probier es rückwärts und schreib schon mal das Team-Update für morgen früh: „Geeinigt auf ___, ich starte mit ___, mir fehlt noch ___.“ Die Lücken füllst du aus deinen Notizen.",
    es: "Prueba al revés: redacta primero el mensaje de mañana para el equipo: «Acordamos ___, hoy empiezo con ___ y necesito ___». Luego rellena los huecos con tus notas.",
    fr: "Essaie à l'envers : rédige d'abord le message de demain matin pour l'équipe : « On s'est mis d'accord sur ___, je commence ___, il me manque ___. » Puis remplis les blancs depuis tes notes.",
    it: "Prova al contrario: scrivi prima l'aggiornamento di domani per il team: «Abbiamo concordato ___, inizio da ___, mi serve ___». Poi riempi gli spazi dai tuoi appunti.",
    "pt-BR": "Tente de trás para frente: escreva primeiro a mensagem de amanhã para o time: “Combinamos ___, vou começar ___ e preciso de ___”. Depois preencha as lacunas com suas notas.",
    ru: "Попробуй от обратного: напиши утреннее сообщение команде: «Договорились о ___, я беру в работу ___, от вас нужно ___». А потом заполни пропуски из заметок.",
    tr: "Tersten gitmeyi dene: yarın sabah ekibe atacağın mesajı şimdiden yaz — “___ konusunda anlaştık, ___ ile başlıyorum, sizden ___ gerekiyor.” Sonra boşlukları notlardan doldur.",
  },
  "preset:candid": {
    en: "Skip the rewrite. A tidy task list is useless if nobody owns the work. Put a name next to each task and flag the gaps.",
    "zh-CN": "先别忙着誊清。待办写得再漂亮，没人接也白搭。给每一项标上负责人，空着的优先确认。",
    "zh-TW": "先別忙著謄清。待辦寫得再漂亮，沒人接也白搭。給每一項標上負責人，空著的優先確認。",
    ja: "清書は後回しでいいです。きれいに並べても担当者が決まっていなければ動きません。各タスクに名前を振り、空いている項目から確認しましょう。",
    ko: "깔끔하게 다시 정리하는 건 미루세요. 할 일 목록이 아무리 예뻐도 담당자가 없으면 소용없습니다. 항목마다 이름을 붙이고 비어 있는 것부터 확인하세요.",
    de: "Spar dir das Schönschreiben. Eine ordentliche Aufgabenliste bringt nichts, wenn niemand zuständig ist. Schreib neben jede Aufgabe einen Namen und markiere die Lücken.",
    es: "No pierdas tiempo pasándolas a limpio. Una lista ordenada no sirve si nadie se hace cargo. Pon un nombre junto a cada tarea y marca las que queden vacías.",
    fr: "Oublie la mise au propre. Une belle liste de tâches ne sert à rien si personne n'en est responsable. Mets un nom en face de chaque point et signale les trous.",
    it: "Lascia perdere la bella copia. Una lista ordinata non serve a niente se nessuno se ne fa carico. Metti un nome accanto a ogni attività e segnala i vuoti.",
    "pt-BR": "Pule a parte de passar a limpo. Uma lista bonita não serve para nada se ninguém for dono das tarefas. Coloque um nome ao lado de cada item e marque o que ficou sem dono.",
    ru: "Не трать время на переписывание начисто. Красивый список бесполезен, если за задачи никто не отвечает. Поставь имя напротив каждого пункта и отметь пробелы.",
    tr: "Notları temize çekmeyi boş ver. Sahibi belli olmayan derli toplu bir liste hiçbir işe yaramaz. Her görevin yanına bir isim yaz ve boş kalanları işaretle.",
  },
  "preset:warm": {
    en: "There’s a lot to take in at a kickoff. Send the notes as they are. We can start with anything you’re worried you might forget.",
    "zh-CN": "启动会一下子要记那么多，乱点很正常。原样发我就好，咱们先把你最怕漏掉的事找出来。",
    "zh-TW": "啟動會議一下子要記那麼多，亂一點很正常。原樣傳給我就好，我們先把你最怕漏掉的事找出來。",
    ja: "キックオフは一気にたくさんの話が出るので、メモが散らかるのは自然なことです。そのまま送ってください。まず抜け漏れが気になる点から一緒に拾いましょう。",
    ko: "킥오프에서는 한꺼번에 적을 게 많으니 메모가 뒤죽박죽인 게 당연해요. 있는 그대로 보내 주시면, 가장 놓칠까 걱정되는 일부터 함께 찾아볼게요.",
    de: "Bei einem Kick-off kommt so viel auf einmal zusammen, da sind chaotische Notizen ganz normal. Schick sie mir einfach so, wie sie sind – wir fangen mit dem an, was du auf keinen Fall vergessen willst.",
    es: "En una reunión inicial hay demasiado por anotar, es normal que quede revuelto. Mándame las notas tal cual y empezamos por lo que más te preocupa olvidar.",
    fr: "Il y a beaucoup à noter lors d'une réunion de lancement, c'est normal que ce soit en vrac. Envoie les notes telles quelles, on commencera par ce que tu crains le plus d'oublier.",
    it: "In una riunione di avvio c'è tantissimo da segnare, è normale che sia tutto sparso. Mandami gli appunti così come sono: partiamo da ciò che temi di dimenticare.",
    "pt-BR": "Em uma reunião inicial entra muita coisa de uma vez, então é normal ficar bagunçado. Mande as notas do jeito que estão e começamos pelo que você tem mais receio de esquecer.",
    ru: "На стартовой встрече наваливается столько всего, что беспорядок в заметках — это нормально. Присылай как есть, начнём с того, что ты больше всего боишься упустить.",
    tr: "Başlangıç toplantısında aynı anda çok fazla şey konuşulur, notların dağılması çok normal. Olduğu gibi gönder, en çok unutmaktan çekindiğin şeyle başlayalım.",
  },
  "preset:playful": {
    en: "A pile of notes? My paws are ready. Send them over and I’ll dig out the decisions and who’s doing what.",
    "zh-CN": "一团毛线？这我熟。把笔记丢过来，我先帮你捋出两根线，定了什么、谁来做。",
    "zh-TW": "一團毛線？這我熟。把筆記丟過來，我先幫你理出兩條線，定了什麼、誰來做。",
    ja: "メモの山？お手のものです。こっちに放ってくれれば、決まったことと担当者をサクッと掘り出しますよ。",
    ko: "엉킨 메모 뭉치요? 제가 딱 좋아하는 거네요. 이리 던져 주시면 결정된 일과 담당자부터 쏙쏙 골라낼게요.",
    de: "Ein Haufen Notizen? Meine Pfoten sind bereit. Wirf sie rüber, dann fische ich heraus, was beschlossen wurde und wer was macht.",
    es: "¿Una pila de notas? Mis patitas están listas. Pásamelas y saco de ahí qué se decidió y quién hace cada cosa.",
    fr: "Un tas de notes ? Mes pattes sont prêtes. Balance-les ici, je te démêle ce qui a été décidé et qui fait quoi.",
    it: "Un mucchio di appunti? Ho già le zampe pronte. Mandameli e tiro fuori cosa è stato deciso e chi fa cosa.",
    "pt-BR": "Uma pilha de notas? Minhas patinhas estão prontas. Joga pra cá que eu puxo o que foi decidido e quem vai fazer o quê.",
    ru: "Клубок заметок? Это я люблю. Кидай сюда — вытяну две главные ниточки: что решили и кто за что отвечает.",
    tr: "Bir yığın not mu? Patilerim hazır. At buraya, nelerin karara bağlandığını ve kimin ne yapacağını hemen ayıklayayım.",
  },
};

export function personaExamplePrompt(locale: DokodLocale): string {
  return PERSONA_EXAMPLE_PROMPT[locale];
}

export function personaExampleReply(personaId: string, locale: DokodLocale): string | undefined {
  return PERSONA_EXAMPLE_REPLIES[personaId]?.[locale];
}
