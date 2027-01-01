/* 首屏演示里的示例需求、工序、完成态、收箱单位和任务标签。 */
export interface HeroTasks {
  steps: [string, string, string];
  done: string;
  unit: string;
  making?: string;
  prompt: string;
  labels: {
    site: string;
    chart: string;
    app: string;
    slides: string;
    pr: string;
    report: string;
    test: string;
    mail: string;
    deploy: string;
    sheet: string;
    login: string;
    calendar: string;
  };
}

export const enTasks: HeroTasks = {
  steps: ['1', '2', '3'],
  done: 'Done',
  unit: 'items',
  prompt: 'Launch our new website',
  labels: {
    site: 'Launch website', chart: 'Quarterly dashboard', app: 'iOS prototype', slides: 'Make slides',
    pr: 'Open PR', report: 'Compare rivals', test: 'Load test API', mail: 'Send weekly report',
    deploy: 'Deploy service', sheet: 'Financial model', login: 'Fix sign-in', calendar: 'Book meeting',
  },
};

export const zhTasks: HeroTasks = {
  steps: ['写', '审', '测'],
  done: '做好了',
  unit: '件',
  making: '制作中',
  prompt: '帮我上线一个新官网',
  labels: {
    site: '上线官网', chart: '季度看板', app: 'iOS 原型', slides: '做一版 PPT',
    pr: '提 PR', report: '竞品调研', test: '接口压测', mail: '发送周报',
    deploy: '服务部署', sheet: '财务模型', login: '修登录 Bug', calendar: '安排会议',
  },
};

export const HERO_TASKS: Record<string, HeroTasks> = {
  en: enTasks,
  'zh-CN': zhTasks,
  'zh-TW': {
    steps: ['寫', '審', '測'],
    done: '做好了',
    unit: '件',
    making: '製作中',
    prompt: '幫我發布新官網',
    labels: {
      site: '發布官網', chart: '每季儀表板', app: 'iOS 原型', slides: '做一版簡報',
      pr: '發 PR', report: '競品分析', test: 'API 壓測', mail: '寄出週報',
      deploy: '服務部署', sheet: '財務模型', login: '修登入 Bug', calendar: '安排會議',
    },
  },
  ja: {
    steps: ['1', '2', '3'],
    done: '完了',
    unit: '件',
    making: '作業中',
    prompt: '新サイトを公開して',
    labels: {
      site: 'サイト公開', chart: '四半期ダッシュボード', app: 'iOS プロトタイプ', slides: 'スライド作成',
      pr: 'PR 作成', report: '競合調査', test: 'API 負荷試験', mail: '週報を送信',
      deploy: 'デプロイ', sheet: '財務モデル', login: 'ログイン修正', calendar: '会議を予約',
    },
  },
  ko: {
    steps: ['1', '2', '3'],
    done: '완료',
    unit: '건',
    making: '작업 중',
    prompt: '새 홈페이지를 공개해 줘',
    labels: {
      site: '홈페이지 공개', chart: '분기별 대시보드', app: 'iOS 프로토타입', slides: '발표 자료 만들기',
      pr: 'PR 올리기', report: '경쟁사 분석', test: 'API 부하 테스트', mail: '주간 보고서 발송',
      deploy: '서비스 배포', sheet: '재무 모델', login: '로그인 수정', calendar: '회의 잡기',
    },
  },
  de: {
    steps: ['1', '2', '3'],
    done: 'Fertig',
    unit: 'Stk.',
    prompt: 'Bring unsere neue Website online',
    labels: {
      site: 'Website starten', chart: 'Quartalsdashboard', app: 'iOS-Prototyp', slides: 'Folien erstellen',
      pr: 'PR öffnen', report: 'Konkurrenzanalyse', test: 'API-Lasttest', mail: 'Wochenbericht senden',
      deploy: 'Deployen', sheet: 'Finanzmodell', login: 'Login fixen', calendar: 'Termin buchen',
    },
  },
  es: {
    steps: ['1', '2', '3'],
    done: 'Listo',
    unit: 'ítems',
    prompt: 'Publica nuestra nueva web',
    labels: {
      site: 'Publicar web', chart: 'Panel trimestral', app: 'Prototipo iOS', slides: 'Crear diapositivas',
      pr: 'Abrir PR', report: 'Analizar rivales', test: 'Carga de API', mail: 'Enviar informe semanal',
      deploy: 'Desplegar', sheet: 'Modelo financiero', login: 'Arreglar login', calendar: 'Agendar cita',
    },
  },
  fr: {
    steps: ['1', '2', '3'],
    done: 'Fait',
    unit: 'tâches',
    prompt: 'Mets notre nouveau site en ligne',
    labels: {
      site: 'Publier le site', chart: 'Tableau de bord trimestriel', app: 'Prototype iOS', slides: 'Créer les slides',
      pr: 'Ouvrir une PR', report: 'Analyse concurrentielle', test: 'Test de charge', mail: 'Envoyer le bilan hebdo',
      deploy: 'Déployer', sheet: 'Modèle financier', login: 'Corriger la connexion', calendar: 'Planifier réunion',
    },
  },
  it: {
    steps: ['1', '2', '3'],
    done: 'Fatto',
    unit: 'attività',
    prompt: 'Pubblica il nostro nuovo sito',
    labels: {
      site: 'Pubblica il sito', chart: 'Dashboard trimestrale', app: 'Prototipo iOS', slides: 'Prepara slide',
      pr: 'Apri una PR', report: 'Analisi rivali', test: 'Load test API', mail: 'Invia report settimanale',
      deploy: 'Fai deploy', sheet: 'Modello finanziario', login: 'Correggi l’accesso', calendar: 'Fissa riunione',
    },
  },
  'pt-BR': {
    steps: ['1', '2', '3'],
    done: 'Pronto',
    unit: 'itens',
    prompt: 'Publique nosso novo site',
    labels: {
      site: 'Publicar site', chart: 'Painel trimestral', app: 'Protótipo iOS', slides: 'Criar slides',
      pr: 'Abrir PR', report: 'Análise da concorrência', test: 'Teste de carga', mail: 'Enviar relatório semanal',
      deploy: 'Fazer deploy', sheet: 'Modelo financeiro', login: 'Corrigir login', calendar: 'Agendar reunião',
    },
  },
  ru: {
    steps: ['1', '2', '3'],
    done: 'Готово',
    unit: 'шт.',
    prompt: 'Запусти наш новый сайт',
    labels: {
      site: 'Запустить сайт', chart: 'Дашборд за квартал', app: 'iOS-прототип', slides: 'Сделать слайды',
      pr: 'Открыть PR', report: 'Анализ конкурентов', test: 'Нагрузка API', mail: 'Выслать отчёт за неделю',
      deploy: 'Выкатить релиз', sheet: 'Финмодель', login: 'Починить вход', calendar: 'Назначить встречу',
    },
  },
  tr: {
    steps: ['1', '2', '3'],
    done: 'Bitti',
    unit: 'adet',
    prompt: 'Yeni web sitemizi yayına al',
    labels: {
      site: 'Siteyi yayınla', chart: 'Çeyreklik pano', app: 'iOS prototipi', slides: 'Sunum hazırla',
      pr: 'PR aç', report: 'Rakip analizi', test: 'API yük testi', mail: 'Haftalık rapor gönder',
      deploy: 'Yayınla', sheet: 'Finansal model', login: 'Girişi düzelt', calendar: 'Toplantı ayarla',
    },
  },
};
