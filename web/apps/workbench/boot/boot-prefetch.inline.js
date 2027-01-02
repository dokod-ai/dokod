(function () {
  if (typeof window === "undefined") return;
  var manifest = null;
  try {
    var manifestEl = typeof document !== "undefined" ? document.getElementById("dokod-boot-manifest") : null;
    if (manifestEl && manifestEl.textContent) {
      manifest = JSON.parse(manifestEl.textContent);
    }
  } catch (_) {}

  var LOCALE_URLS = manifest && manifest.locales ? manifest.locales : null;
  var API_PREFETCH_ROUTES = manifest && manifest.apiRoutes ? manifest.apiRoutes : null;
  var SURFACE_ASSET_URLS = manifest && manifest.surfaceAssets ? manifest.surfaceAssets : null;
  var TTL_MS = manifest && typeof manifest.ttlMs === "number" && manifest.ttlMs > 0 ? manifest.ttlMs : 15000;
  var HOME_DEFAULTS = manifest && manifest.homeDefaults ? manifest.homeDefaults : { pageSize: 20, maxBodyBytes: 2048 };

  if (SURFACE_ASSET_URLS) {
    window.__dokodSurfaceAssets = SURFACE_ASSET_URLS;
  }

  var DEFAULT_DOCUMENT_TITLE = "doko - dokod";
  var earlyLocaleMeta = {
    en: { layout: "alphabetic", opening: "Opening dokod Workbench", reload: "Reload", slow: "The workbench is taking longer than usual to open. You can wait a little longer or reload." },
    ja: { layout: "cjk", opening: "dokod Workbench を開いています", reload: "再読み込み" },
    es: { layout: "alphabetic", opening: "Abriendo dokod Workbench", reload: "Recargar" },
    "pt-BR": { layout: "alphabetic", opening: "Abrindo dokod Workbench", reload: "Recarregar" },
    ko: { layout: "alphabetic", opening: "dokod 워크벤치 여는 중", reload: "다시 불러오기" },
    de: { layout: "alphabetic", opening: "dokod Workbench wird geöffnet", reload: "Neu laden" },
    "zh-CN": { layout: "cjk", opening: "正在打开 dokod 工作台", reload: "重新加载", slow: "工作台打开得比平时慢。可以再等一会儿，或重新加载。" },
    "zh-TW": { layout: "cjk", opening: "正在開啟 dokod 工作台", reload: "重新載入" },
    fr: { layout: "alphabetic", opening: "Ouverture de dokod Workbench", reload: "Recharger" },
    it: { layout: "alphabetic", opening: "Apertura di dokod Workbench", reload: "Ricarica" },
    tr: { layout: "alphabetic", opening: "dokod Workbench açılıyor", reload: "Yeniden yükle" },
    ru: { layout: "alphabetic", opening: "Открытие dokod Workbench", reload: "Перезагрузить" }
  };

  var bootSlogans = {
    en: [
      "Zero setup. Your environment goes wherever you go.",
      "Manage all your tasks, Agents and computers in one chat.",
      "Heading out? Say “Continue on another computer” and keep your progress.",
      "Leave the heavy lifting to background tasks. Just say what you need and review the results."
    ],
    ja: [
      "設定不要。どこにいても、いつもの環境で。",
      "タスクも Agent もパソコンも、ひとつのチャットで管理。",
      "外出時は「別のパソコンで続けて」の一言で、作業を止めずに引き継げます。",
      "手間のかかる作業はバックグラウンドタスクに任せて、依頼と結果の確認だけ。"
    ],
    es: [
      "Sin configuración. Tu entorno va contigo.",
      "Gestiona todas tus tareas, agentes y equipos desde un solo chat.",
      "¿Sales? Di «Continúa en otro equipo» y conserva tu progreso.",
      "Deja el trabajo pesado a las tareas en segundo plano. Solo pide lo que necesitas y revisa el resultado."
    ],
    "pt-BR": [
      "Sem configuração. Seu ambiente vai com você.",
      "Gerencie todas as suas tarefas, agentes e computadores em um só chat.",
      "Vai sair? Diga “Continue em outro computador” e mantenha seu progresso.",
      "Deixe o trabalho pesado para as tarefas em segundo plano. É só pedir o que precisa e conferir o resultado."
    ],
    ko: [
      "설정 없이 어디서나 내 작업 환경을 그대로 사용하세요.",
      "모든 작업과 에이전트, 컴퓨터를 한 채팅창에서 관리하세요.",
      "외출할 땐 “다른 컴퓨터에서 계속해 줘” 한마디로 작업을 이어 가세요.",
      "번거로운 일은 백그라운드 작업에 맡기고 원하는 것을 요청한 뒤 결과만 확인하세요."
    ],
    de: [
      "Keine Einrichtung nötig. Deine Arbeitsumgebung ist überall dabei.",
      "Verwalte alle Aufgaben, Agenten und Computer in einem Chat.",
      "Du musst los? Sag „Mach auf einem anderen Computer weiter“ und behalte deinen Fortschritt.",
      "Überlass die mühsame Arbeit den Hintergrundaufgaben. Sag einfach, was du brauchst, und prüfe das Ergebnis."
    ],
    "zh-CN": [
      "0配置，人在哪，环境就在哪",
      "一个对话框，搞定你所有任务、Agent和电脑",
      "出门一句「转到其他电脑继续跑」，进度不中断",
      "脏活累活交给后台任务，你只管提需求和验收"
    ],
    "zh-TW": [
      "免設定，人在哪，環境就在哪",
      "一個對話框，搞定你所有的任務、Agent 和電腦",
      "出門一句「換台電腦繼續跑」，進度不中斷",
      "繁瑣的工作交給背景任務，你只管提需求和驗收"
    ],
    fr: [
      "Aucune configuration. Votre environnement vous suit partout.",
      "Gérez vos tâches, vos agents et vos ordinateurs dans une seule conversation.",
      "Vous partez ? Dites « Continue sur un autre ordinateur » sans perdre votre progression.",
      "Confiez le travail fastidieux aux tâches en arrière-plan. Exprimez vos besoins et vérifiez le résultat."
    ],
    it: [
      "Nessuna configurazione. Il tuo ambiente ti segue ovunque.",
      "Gestisci tutte le attività, gli agenti e i computer in una sola chat.",
      "Stai uscendo? Di’ «Continua su un altro computer» senza perdere i progressi.",
      "Lascia il lavoro pesante alle attività in background. Chiedi ciò che ti serve e verifica il risultato."
    ],
    tr: [
      "Kurulum gerekmez. Çalışma ortamın her yerde seninle.",
      "Tüm görevlerini, ajanlarını ve bilgisayarlarını tek sohbetten yönet.",
      "Dışarı mı çıkıyorsun? “Başka bir bilgisayarda devam et” de, işin kesintiye uğramasın.",
      "Zahmetli işleri arka plan görevlerine bırak. Sen sadece ne istediğini söyle ve sonucu kontrol et."
    ],
    ru: [
      "Без настройки. Рабочая среда всегда с вами.",
      "Управляйте всеми задачами, агентами и компьютерами в одном чате.",
      "Уходите? Скажите «Продолжай на другом компьютере», и работа не прервётся.",
      "Оставьте рутину фоновым задачам. Просто скажите, что нужно, и проверьте результат."
    ]
  };

  var activeLocale = "en";
  var activeLocaleMeta = earlyLocaleMeta.en;
  var bootReadsStarted = Boolean(window.__dokodBootReadsStarted);

  // Apply saved conversation and sound preferences before first paint.
  try {
    if (typeof document !== "undefined" && document.documentElement && window.localStorage) {
      var rawPrefs = window.localStorage.getItem("dokod.settings.general.v1");
      if (rawPrefs) {
        var parsedPrefs = JSON.parse(rawPrefs);
        document.documentElement.removeAttribute("data-brand-color");
        document.documentElement.setAttribute(
          "data-transcript-size",
          parsedPrefs && (parsedPrefs.transcriptSize === "small" || parsedPrefs.transcriptSize === "medium" || parsedPrefs.transcriptSize === "large")
            ? parsedPrefs.transcriptSize
            : "small"
        );
        document.documentElement.setAttribute(
          "data-transcript-width",
          parsedPrefs && (parsedPrefs.transcriptWidth === "narrow" || parsedPrefs.transcriptWidth === "medium" || parsedPrefs.transcriptWidth === "wide")
            ? parsedPrefs.transcriptWidth
            : "medium"
        );
        document.documentElement.setAttribute(
          "data-assistant-message-style",
          parsedPrefs && parsedPrefs.assistantMessageStyle === "plain" ? "plain" : "bubbles"
        );
        document.documentElement.setAttribute(
          "data-hidden-composer-triggers",
          parsedPrefs && Array.isArray(parsedPrefs.hiddenComposerTriggers) ? parsedPrefs.hiddenComposerTriggers.join(" ") : ""
        );
        document.documentElement.setAttribute("data-ui-sound", parsedPrefs && parsedPrefs.uiSoundEnabled === true ? "on" : "off");
        document.documentElement.setAttribute("data-task-completion-sound", parsedPrefs && parsedPrefs.taskCompletionSoundEnabled === true ? "on" : "off");
      }
    }
  } catch (_) {}

  try {
    if (typeof document !== "undefined") {
      var parseLocale = function (raw) {
        if (!raw) return null;
        var norm = String(raw).trim().toLowerCase().replace(/_/g, "-");
        if (
          norm === "zh-tw" || norm.indexOf("zh-tw-") === 0 ||
          norm === "zh-hk" || norm.indexOf("zh-hk-") === 0 ||
          norm === "zh-mo" || norm.indexOf("zh-mo-") === 0 ||
          norm === "zh-hant" || norm.indexOf("zh-hant-") === 0
        ) return "zh-TW";
        if (norm === "zh" || norm === "zh-cn" || norm.indexOf("zh-") === 0) return "zh-CN";
        if (norm === "en" || norm.indexOf("en-") === 0) return "en";
        if (norm === "ja" || norm.indexOf("ja-") === 0) return "ja";
        if (norm === "es" || norm.indexOf("es-") === 0) return "es";
        if (norm === "pt" || norm.indexOf("pt-br") === 0 || norm.indexOf("pt-") === 0) return "pt-BR";
        if (norm === "ko" || norm.indexOf("ko-") === 0) return "ko";
        if (norm === "de" || norm.indexOf("de-") === 0) return "de";
        if (norm === "fr" || norm.indexOf("fr-") === 0) return "fr";
        if (norm === "it" || norm.indexOf("it-") === 0) return "it";
        if (norm === "tr" || norm.indexOf("tr-") === 0) return "tr";
        if (norm === "ru" || norm.indexOf("ru-") === 0) return "ru";
        return null;
      };
      var locale = null;
      try { locale = parseLocale(window.localStorage.getItem("zk.locale")); } catch (_) {}
      if (!locale && document.cookie) {
        var parts = document.cookie.split(";");
        for (var ci = 0; ci < parts.length; ci++) {
          var trimmed = parts[ci].trim();
          if (trimmed.indexOf("zk.locale=") === 0) {
            locale = parseLocale(decodeURIComponent(trimmed.slice(10)));
            break;
          }
        }
      }
      if (!locale && typeof navigator !== "undefined") {
        var langs = Array.isArray(navigator.languages) && navigator.languages.length > 0
          ? navigator.languages
          : (navigator.language ? [navigator.language] : []);
        for (var ni = 0; ni < langs.length; ni++) {
          locale = parseLocale(langs[ni]);
          if (locale) break;
        }
      }
      activeLocale = locale || "en";
      activeLocaleMeta = earlyLocaleMeta[activeLocale] || earlyLocaleMeta.en;
      if (document.documentElement) {
        document.documentElement.lang = activeLocale;
        document.documentElement.setAttribute("data-text-layout", activeLocaleMeta.layout);
      }
      if (typeof document.title === "string") {
        document.title = DEFAULT_DOCUMENT_TITLE;
      }
      if (!bootReadsStarted && LOCALE_URLS && document.head) {
        var href = LOCALE_URLS[activeLocale];
        if (href) {
          var preload = document.createElement("link");
          preload.rel = "modulepreload";
          preload.href = href;
          document.head.appendChild(preload);
        }
      }
    }
  } catch (_) {}

  // Wire localized accessibility labels and 18s failsafe reload button for the pure CSS boot screen.
  try {
    if (!window.__dokodBootFinished && typeof document !== "undefined") {
      var setupBootOverlay = function () {
        if (window.__dokodBootFinished) return;
        var loader = document.getElementById("dokod-boot-loader");
        if (!loader) return;
        loader.setAttribute("aria-label", activeLocaleMeta.opening);
        var retryBtn = document.getElementById("dokod-boot-retry");
        if (retryBtn) {
          retryBtn.textContent = activeLocaleMeta.reload;
          retryBtn.addEventListener("click", function () {
            window.location.reload();
          });
        }
        var previewPinned = false;
        try {
          previewPinned = new URLSearchParams(window.location.search || "").get("boot-preview") === "1";
        } catch (_) {}
        if (!previewPinned && typeof window.setTimeout === "function") {
          window.setTimeout(function () {
            if (window.__dokodBootFinished) return;
            var btn = document.getElementById("dokod-boot-retry");
            if (btn) btn.classList.add("is-visible");
            var box = document.getElementById("dokod-boot-slogans");
            if (!box) return;
            window.clearInterval(window.__dokodBootSloganTimer);
            var notice = document.createElement("span");
            notice.className = "is-active";
            notice.textContent = activeLocaleMeta.slow || earlyLocaleMeta.en.slow;
            box.textContent = "";
            box.removeAttribute("aria-hidden");
            box.appendChild(notice);
          }, 18000);
        }

        var slogans = document.getElementById("dokod-boot-slogans");
        if (!slogans) return;
        var lines = bootSlogans[activeLocale].map(function (text) {
          var line = document.createElement("span");
          line.textContent = text;
          return slogans.appendChild(line);
        });
        var current = Math.floor(Math.random() * lines.length);
        lines[current].classList.add("is-active");
        window.__dokodBootSloganTimer = window.setInterval(function () {
          lines[current].classList.remove("is-active");
          current = (current + 1) % lines.length;
          lines[current].classList.add("is-active");
        }, 3200);
      };
      // Interactive precedes deferred module execution, even on a slow connection.
      if (document.readyState === "loading" && typeof document.addEventListener === "function") {
        document.addEventListener("readystatechange", setupBootOverlay, { once: true });
      } else {
        setupBootOverlay();
      }
    }
  } catch (_) {}

  if (typeof window.fetch !== "function") return;

  // Start read-only dokod GET reads at t=0 in parallel with JS/CSS download so
  // the SDK transport claims already-warm Responses on mount (never wakes sandboxes).
  try {
    var apiPath = window.location.pathname || "/";
    var apiSearch = window.location.search || "";
    var searchParams = new URLSearchParams(apiSearch);
    var canonicalPath =
      apiPath === "/workbench" || apiPath === "/workbench/"
        ? "/"
        : apiPath.indexOf("/workbench/") === 0
          ? apiPath.slice("/workbench".length)
          : apiPath;
    var isLegacyTasks = canonicalPath === "/tasks" || canonicalPath === "/tasks/";
    if (isLegacyTasks && searchParams.get("view") === "transcript") return;
    var isHomeRootPath = canonicalPath === "/";
    var assistantSettingsParam = isHomeRootPath
      ? (searchParams.get("assistantSettings") || "").trim().toLowerCase()
      : "";
    var routesToChannels =
      assistantSettingsParam === "channels" ||
      assistantSettingsParam === "im" ||
      assistantSettingsParam === "platforms";
    var isHome =
      canonicalPath === "/activity" ||
      isLegacyTasks ||
      (isHomeRootPath && !routesToChannels);
    var isComputersOrWorkspaces =
      canonicalPath === "/computers" || canonicalPath.indexOf("/computers/") === 0 ||
      canonicalPath === "/workspaces" || canonicalPath.indexOf("/workspaces/") === 0;
    var isKnownSurface =
      canonicalPath === "/drive" || canonicalPath.indexOf("/drive/") === 0 ||
      canonicalPath === "/usage" ||
      isComputersOrWorkspaces ||
      canonicalPath === "/channels" || canonicalPath.indexOf("/channels/") === 0 ||
      canonicalPath === "/extensions" || canonicalPath.indexOf("/extensions/") === 0 ||
      canonicalPath === "/automations" || canonicalPath.indexOf("/automations/") === 0;
    var isWorkbench = isHome || isHomeRootPath || isKnownSurface || apiPath.indexOf("/workbench/") === 0;

    if (!bootReadsStarted && !window.__dokodBootReadsStarted && isWorkbench && API_PREFETCH_ROUTES && API_PREFETCH_ROUTES.account) {
      var restoredRailTab = function () {
        try {
          if (typeof window.innerWidth === "number" && window.innerWidth > 0 && window.innerWidth < 720) {
            return "";
          }
          if (!window.localStorage) return "";
          if (window.localStorage.getItem("dokod.workbench.right-inspector-open") === "0") return "";
          var rawLayout = window.localStorage.getItem("dokod.assistant.home-layout");
          var parsedLayout = rawLayout ? JSON.parse(rawLayout) : null;
          if (!parsedLayout || typeof parsedLayout !== "object") return "tasks";
          if (parsedLayout.activePanelTab === "inbox" || parsedLayout.activePanelTab === "tasks") {
            return parsedLayout.activePanelTab;
          }
          return Array.isArray(parsedLayout.panelTabOrder) && parsedLayout.panelTabOrder[0] === "inbox"
            ? "inbox"
            : "tasks";
        } catch (_) {
          return "";
        }
      };

      var canonicalKey = function (rawUrl) {
        if (!rawUrl || rawUrl.indexOf("//") === 0) return null;
        var base = (window.location && window.location.origin && window.location.origin !== "null")
          ? window.location.origin
          : "https://dokod.invalid";
        var parsed;
        try { parsed = new URL(rawUrl, base); } catch (_) { return null; }
        if (parsed.origin !== base || parsed.pathname.indexOf("/") !== 0) return null;
        var pairs = [];
        var idx = 0;
        parsed.searchParams.forEach(function (v, k) {
          pairs.push([k, v, idx]);
          idx += 1;
        });
        if (pairs.length === 0) return "GET " + parsed.pathname;
        pairs.sort(function (a, b) {
          if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
          return a[2] - b[2];
        });
        var norm = new URLSearchParams();
        for (var pi = 0; pi < pairs.length; pi++) norm.append(pairs[pi][0], pairs[pi][1]);
        return "GET " + parsed.pathname + "?" + norm.toString();
      };

      // Twin of `readLastAccountSideRouterId`: the side conversation the last
      // confirmed account was on. Its Home is used only once the account matches.
      var lastAccountSideConvId = function () {
        try {
          if (!window.localStorage) return "";
          var accountId = window.localStorage.getItem("dokod.readCache.account.v1");
          if (!accountId) return "";
          var rawTabs = window.localStorage.getItem("dokod.assistant.tabs.v1." + accountId);
          var saved = rawTabs ? JSON.parse(rawTabs) : null;
          if (!saved || typeof saved !== "object" || !Array.isArray(saved.openTabOrder)) return "";
          var order = saved.openTabOrder.filter(function (id) { return typeof id === "string" && id.length > 0; });
          var active = typeof saved.activeTabId === "string" && order.indexOf(saved.activeTabId) >= 0
            ? saved.activeTabId
            : "";
          if (!active || active.indexOf("draft-") === 0 || (saved.drafts && active in saved.drafts)) return "";
          var isMain = typeof saved.mainId === "string"
            ? saved.mainId !== "" && active === saved.mainId
            : order[0] === active;
          return isMain ? "" : active;
        } catch (_) {
          return "";
        }
      };

      var apiUrls = [API_PREFETCH_ROUTES.account];
      if (isHome) {
        var primaryConvId = (searchParams.get("routerConversationId") || "").trim();
        var fallbackConvId = (searchParams.get("conversation") || "").trim();
        var explicitConvId = primaryConvId || fallbackConvId;
        var homeConvId = explicitConvId && explicitConvId.indexOf("draft-") !== 0
          ? explicitConvId
          : lastAccountSideConvId();
        if (homeConvId && API_PREFETCH_ROUTES.assistantHome) {
          var homeParams = new URLSearchParams({
            pageSize: String(HOME_DEFAULTS.pageSize || 20),
            maxBodyBytes: String(HOME_DEFAULTS.maxBodyBytes || 2048),
            routerConversationId: homeConvId
          });
          apiUrls.push(API_PREFETCH_ROUTES.assistantHome + "?" + homeParams.toString());
        } else if (Array.isArray(API_PREFETCH_ROUTES.home) && API_PREFETCH_ROUTES.home.length > 0) {
          apiUrls.push(API_PREFETCH_ROUTES.home[0]);
        }
        if (API_PREFETCH_ROUTES.agents) {
          apiUrls.push(API_PREFETCH_ROUTES.agents);
        } else if (Array.isArray(API_PREFETCH_ROUTES.home)) {
          for (var hi = 1; hi < API_PREFETCH_ROUTES.home.length; hi++) {
            apiUrls.push(API_PREFETCH_ROUTES.home[hi]);
          }
        }
        if (API_PREFETCH_ROUTES.computers) {
          apiUrls.push(API_PREFETCH_ROUTES.computers);
        }
        if (API_PREFETCH_ROUTES.pendingItems) {
          apiUrls.push(API_PREFETCH_ROUTES.pendingItems);
        }
        if (API_PREFETCH_ROUTES.realtimeEndpoint) {
          apiUrls.push(API_PREFETCH_ROUTES.realtimeEndpoint);
        }
        var railTab = restoredRailTab();
        if (API_PREFETCH_ROUTES.inbox && railTab === "inbox") {
          apiUrls.push(API_PREFETCH_ROUTES.inbox);
        }
        if (API_PREFETCH_ROUTES.threadDirectory && railTab === "tasks") {
          apiUrls.push(API_PREFETCH_ROUTES.threadDirectory);
        }
      } else {
        if (API_PREFETCH_ROUTES.realtimeEndpoint) {
          apiUrls.push(API_PREFETCH_ROUTES.realtimeEndpoint);
        }
        if (isComputersOrWorkspaces) {
          if (API_PREFETCH_ROUTES.computers) {
            apiUrls.push(API_PREFETCH_ROUTES.computers);
          }
          if (API_PREFETCH_ROUTES.agents) {
            apiUrls.push(API_PREFETCH_ROUTES.agents);
          }
          if (API_PREFETCH_ROUTES.routerProfile) {
            apiUrls.push(API_PREFETCH_ROUTES.routerProfile);
          }
        }
      }

      if (isLegacyTasks) {
        var threadId = (searchParams.get("thread") || "").trim();
        if (threadId && Array.isArray(API_PREFETCH_ROUTES.threadDetail)) {
          var encodedThreadId = encodeURIComponent(threadId);
          for (var si = 0; si < API_PREFETCH_ROUTES.threadDetail.length; si++) {
            apiUrls.push(API_PREFETCH_ROUTES.threadDetail[si].replace("{id}", encodedThreadId));
          }
        }
      }

      var entries = {};
      var discardEntry = function (item) {
        if (!item || item.claimed) return;
        item.aborted = true;
        window.clearTimeout(item.timer);
        if (item.controller) {
          try { item.controller.abort(); } catch (_) {}
        }
        if (item.promise) {
          item.promise.then(function (res) {
            if (!item.claimed && res && res.body && typeof res.body.cancel === "function") {
              res.body.cancel().catch(function () {});
            }
          }, function () {});
        }
      };
      var pool = {
        entries: entries,
        generation: 1,
        ttlMs: TTL_MS,
        clear: function () {
          pool.generation += 1;
          var keys = Object.keys(entries);
          for (var ki = 0; ki < keys.length; ki++) {
            var k = keys[ki];
            var item = entries[k];
            delete entries[k];
            discardEntry(item);
          }
        }
      };

      var startApiPrefetch = function (url) {
        var key = canonicalKey(url);
        if (!key || entries[key]) return;
        var controller = typeof AbortController === "function" ? new AbortController() : null;
        var now = Date.now();
        var entry = {
          key: key,
          controller: controller,
          createdAt: now,
          expiresAt: now + TTL_MS,
          aborted: false,
          claimed: false,
          timer: 0,
          promise: null
        };
        var promise = window.fetch(url, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller ? controller.signal : undefined
        });
        promise.catch(function () {});
        entry.promise = promise;
        entry.timer = window.setTimeout(function () {
          if (entry.claimed || entry.aborted) return;
          entry.aborted = true;
          delete entries[key];
          if (controller) {
            try { controller.abort(); } catch (_) {}
          }
          promise.then(function (res) {
            if (!entry.claimed && res && res.body && typeof res.body.cancel === "function") {
              res.body.cancel().catch(function () {});
            }
          }, function () {});
        }, TTL_MS);
        entries[key] = entry;
      };

      for (var ai = 0; ai < apiUrls.length; ai++) {
        startApiPrefetch(apiUrls[ai]);
      }
      window.__dokodBootApiPrefetch = pool;
      if (typeof window.addEventListener === "function") {
        window.addEventListener("pagehide", function () {
          pool.clear();
        });
      }
    }
  } catch (_) {}
})();
