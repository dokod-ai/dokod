/* 官网将云端 Agent 的用法和云平台的性能分成两问。第一问沿用设置里的问题和编号。 */
const answer = (intro: string, points: [string, string][]) => [
  { kind: 'paragraph', segments: [{ kind: 'text', value: intro }] },
  {
    kind: 'list',
    items: points.map(([title, text]) => [
      { kind: 'strong', value: title },
      { kind: 'text', value: text },
    ]),
  },
];

export const cloudFaq = {
  'zh-CN': {
    q16: answer('用你自己的订阅，运行原版 Claude Code、Codex 等 Agent。不同 Agent、不同电脑，可以围绕同一个任务协作。', [
      ['Agent 随时换。', 'Claude Code 做到一半，额度用完了，或者想换个思路，让 Codex 接着做，已有的代码和近期任务进度都可以继续使用。'],
      ['工作环境随时换。', '从自己的电脑转到云端，连还没提交的代码也能一起带过去，Git 忽略的文件除外。仓库需有可用的远程地址且无合并冲突。'],
      ['电脑之间自由协作。', '通过跨电脑执行环境虚拟化，让原版 Agent 使用另一台已接入且在线的电脑上的文件和开发环境，无需重复安装 Agent。'],
    ]),
    q17: {
      question: 'dokod 的云平台性能和稳定性怎么样？',
      blocks: answer('dokod 针对 AI Agent 高并发、长时间运行、频繁读写文件的特点，从云计算资源调度、运行时到网络传输，做了大量专项优化。', [
        ['高性能开发环境。', '通过虚拟机预热、环境复用、大型仓库按需加载和上下文处理优化，减少任务启动和执行过程中的等待。'],
        ['长时间稳定运行。', '支持部分异常中断后的自动恢复、断线重连、任务状态持久化和结果补发，降低意外中断造成的工作损失。'],
        ['多 Agent 高效并行。', '通过进程复用、智能资源调度和独立工作区，让多个 Agent 同时工作，减少资源争抢和相互干扰。'],
        ['低延迟跨电脑协作。', '通过自研运行时、网络传输优化、文件智能缓存和命令就近执行，让跨电脑操作尽可能接近本地体验。'],
      ]),
    },
  },
  en: {
    q16: answer('Run the original Claude Code, Codex, and other agents with your own subscriptions. Different agents can work together on the same task across computers.', [
      ['Switch agents.', ' If you hit your Claude Code usage limit or want a fresh perspective, Codex can pick up where you left off with your existing code and recent task context.'],
      ['Switch environments.', ' Move a Git project from your computer to the cloud with your uncommitted changes. The repository needs a reachable remote and no unresolved merge conflicts. Files ignored by Git stay behind.'],
      ['Work across computers.', ' By virtualizing the execution environment, dokod lets the original agent use files and tools on another connected, online computer without installing the agent again.'],
    ]),
    q17: {
      question: 'How fast and reliable is the dokod cloud platform?',
      blocks: answer('AI agents often run in parallel for long periods and read and write files frequently. We optimized resource scheduling, the runtime, and network transfers for these workloads.', [
        ['Faster development.', ' Prewarmed virtual machines, reusable environments, on-demand loading for large repositories, and more efficient context processing cut wait times at startup and during tasks.'],
        ['Long-running tasks.', ' dokod saves task status, reconnects after network interruptions, and resends undelivered results. It can also resume some interrupted tasks automatically.'],
        ['Parallel agents.', ' Process reuse, resource scheduling, and separate workspaces help agents run side by side with less competition for resources and less interference.'],
        ['Lower latency across computers.', ' Our runtime optimizes network transfers, caches files, and runs commands close to the files they use to make remote work feel as local as possible.'],
      ]),
    },
  },
  'zh-TW': {
    q16: answer('用你自己的訂閱，執行原版 Claude Code、Codex 等 Agent。不同 Agent、不同電腦，都能圍繞同一個任務協作。', [
      ['Agent 隨時換。', 'Claude Code 做到一半額度用完，或想換個思路，讓 Codex 接著做，現有的程式碼與近期任務進度都能繼續使用。'],
      ['工作環境隨時換。', '從自己的電腦轉到雲端，連尚未提交的程式碼也能一併帶過去，Git 忽略的檔案除外。儲存庫需有可用的遠端位址且無合併衝突。'],
      ['電腦之間自由協作。', '透過跨電腦執行環境虛擬化，讓原版 Agent 直接使用另一台已連線電腦上的檔案與開發環境，不需要重複安裝 Agent。'],
    ]),
    q17: {
      question: 'dokod 的雲端平台效能與穩定性如何？',
      blocks: answer('dokod 針對 AI Agent 高併發、長時間運作、頻繁讀寫檔案的特性，從雲端資源排程、執行環境到網路傳輸都做了大量專項最佳化。', [
        ['高效能開發環境。', '透過虛擬機預熱、重複使用既有環境、大型儲存庫按需載入與上下文處理最佳化，縮短任務啟動與執行過程中的等待時間。'],
        ['長時間穩定運作。', '支援部分異常中斷後的自動恢復、斷線重連、任務狀態持久化與結果補發，降低意外中斷造成的工作損失。'],
        ['多 Agent 高效並行。', '透過重複使用行程、智慧資源排程與獨立工作區，讓多個 Agent 同時工作，減少資源搶佔與相互干擾。'],
        ['低延遲跨電腦協作。', '透過自行開發的執行環境、網路傳輸最佳化、檔案智慧快取與指令就近執行，讓跨電腦操作盡可能接近本機體驗。'],
      ]),
    },
  },
  ja: {
    q16: answer('ご自身のサブスクリプションで、純正の Claude Code や Codex などの Agent をそのまま使えます。異なる Agent や複数のコンピューターが、ひとつのタスクで連携できます。', [
      ['Agent をいつでも切り替え。', ' Claude Code の利用枠に達したときや別視点で進めたいときも、既存のコードや直近の進捗を引き継いで Codex にバトンタッチできます。'],
      ['作業環境をいつでも切り替え。', ' 自分のコンピューターからクラウドへ、コミット前の変更ごと Git プロジェクトを移せます（利用可能なリモートと競合がない状態が必要です。Git の無視対象ファイルは引き継がれません）。'],
      ['コンピューター間で自在に連携。', ' クロスコンピューター実行環境の仮想化により、純正 Agent が接続中・オンラインの別コンピューター上のファイルや開発環境をそのまま使え、Agent の再インストールは不要です。'],
    ]),
    q17: {
      question: 'dokod クラウドプラットフォームの性能と安定性は？',
      blocks: answer('AI Agent 特有の高並列・長時間実行・頻繁なファイル読み書きに合わせて、クラウドの資源スケジューリングからランタイム、ネットワーク転送まで専用に最適化しています。', [
        ['高速な開発環境。', ' 仮想マシンの事前ウォームアップ、環境の再利用、大規模リポジトリのオンデマンド読み込み、コンテキスト処理の最適化により、起動と実行の待ち時間を減らします。'],
        ['長時間でも安定稼働。', ' タスク状態の永続化、切断時の自動再接続、未達結果の再送に加え、一部の異常中断からの自動再開にも対応し、予期せぬ中断によるやり直しを抑えます。'],
        ['複数 Agent の並列実行。', ' プロセス再利用、リソースの最適配分、独立したワークスペースにより、複数の Agent が競合や干渉を抑えて同時に動けます。'],
        ['低遅延のクロスコンピューター連携。', ' 独自ランタイムによる通信最適化、賢いファイルキャッシュ、ファイルに近い側でのコマンド実行で、リモート作業をローカルと変わらない操作感を目指します。'],
      ]),
    },
  },
  ko: {
    q16: answer('본인의 구독으로 원본 Claude Code, Codex 등의 Agent를 그대로 실행합니다. 서로 다른 Agent와 여러 컴퓨터가 하나의 작업을 함께 이어갈 수 있습니다.', [
      ['언제든 Agent 전환.', ' Claude Code 한도에 도달했거나 다른 관점이 필요할 때, 기존 코드와 최근 작업 맥락을 그대로 이어받아 Codex로 계속 진행할 수 있습니다.'],
      ['언제든 작업 환경 전환.', ' 내 컴퓨터에서 클라우드로 커밋하지 않은 변경 사항까지 함께 Git 프로젝트를 옮길 수 있습니다. 접근 가능한 원격 저장소가 있고 미해결 병합 충돌이 없어야 하며, Git 무시 파일은 제외됩니다.'],
      ['컴퓨터 간 자유로운 협업.', ' 컴퓨터 간 실행 환경 가상화를 통해 원본 Agent가 연결되어 온라인 상태인 다른 컴퓨터의 파일과 개발 환경을 그대로 사용하므로 Agent를 다시 설치할 필요가 없습니다.'],
    ]),
    q17: {
      question: 'dokod 클라우드 플랫폼의 성능과 안정성은 어떤가요?',
      blocks: answer('높은 동시성, 장시간 실행, 파일을 자주 읽고 쓰는 작업 같은 AI Agent 특성에 맞춰 클라우드 리소스 스케줄링, 런타임, 네트워크 전송 전반을 최적화했습니다.', [
        ['고성능 개발 환경.', ' 가상 머신 사전 예열, 환경 재사용, 대규모 저장소 온디맨드 로딩, 컨텍스트 처리 최적화로 작업 시작과 실행 대기 시간을 줄입니다.'],
        ['장시간 안정 실행.', ' 작업 상태 영속화, 연결 끊김 시 자동 재연결, 미전달 결과 재전송을 지원하며 일부 비정상 중단 후 자동 복구로 작업 손실을 줄입니다.'],
        ['다중 Agent 효율적 병렬 처리.', ' 프로세스 재사용, 지능형 리소스 스케줄링, 독립된 워크스페이스로 여러 Agent가 자원 경합과 상호 간섭을 줄이면서 동시에 작업합니다.'],
        ['저지연 크로스 컴퓨터 협업.', ' 자체 런타임 기반 네트워크 최적화, 지능형 파일 캐싱, 파일 인접 실행을 통해 원격 작업도 로컬에 가까운 반응 속도를 제공합니다.'],
      ]),
    },
  },
  de: {
    q16: answer('Nutze die originalen Agenten wie Claude Code und Codex mit deinen eigenen Abos. Verschiedene Agenten und Computer können gemeinsam an derselben Aufgabe arbeiten.', [
      ['Agent jederzeit wechseln.', ' Ist dein Claude-Code-Kontingent erschöpft oder willst du eine zweite Perspektive, übernimmt Codex nahtlos mit dem vorhandenen Code und dem aktuellen Aufgabenstand.'],
      ['Arbeitsumgebung jederzeit wechseln.', ' Verschiebe ein Git-Projekt samt uncommitteter Änderungen von deinem Computer in die Cloud. Das Repository benötigt ein erreichbares Remote ohne offene Merge-Konflikte; von Git ignorierte Dateien bleiben lokal.'],
      ['Computerübergreifend zusammenarbeiten.', ' Durch die Virtualisierung der Ausführungsumgebung nutzt der originale Agent Dateien und Werkzeuge auf einem anderen verbundenen, aktiven Computer – ganz ohne erneute Agent-Installation.'],
    ]),
    q17: {
      question: 'Wie schnell und zuverlässig ist die dokod-Cloud-Plattform?',
      blocks: answer('KI-Agenten laufen oft lange parallel und lesen sowie schreiben ständig Dateien. Wir haben Ressourcenplanung, Laufzeitumgebung und Netzwerkübertragung gezielt auf diese Lasten abgestimmt.', [
        ['Schnelle Entwicklungsumgebung.', ' Vorgewärmte VMs, wiederverwendbare Umgebungen, On-Demand-Laden großer Repositories und optimierte Kontextverarbeitung verkürzen Wartezeiten beim Start und während der Arbeit.'],
        ['Stabil bei langen Läufen.', ' dokod speichert den Aufgabenstatus dauerhaft, verbindet sich nach Netzwerkabbrüchen neu, sendet ausstehende Ergebnisse nach und kann bestimmte unterbrochene Läufe automatisch fortsetzen.'],
        ['Effiziente parallele Agenten.', ' Prozess-Wiederverwendung, intelligente Ressourcenverteilung und isolierte Arbeitsbereiche lassen mehrere Agenten mit minimalen Konflikten gleichzeitig arbeiten.'],
        ['Geringe Latenz zwischen Computern.', ' Unsere eigene Laufzeit optimiert Datenübertragungen, speichert Dateien intelligent zwischen und führt Befehle nahe an den Dateien aus, damit sich Remote-Arbeit möglichst lokal anfühlt.'],
      ]),
    },
  },
  es: {
    q16: answer('Ejecuta las versiones originales de Claude Code, Codex y otros agentes con tus propias suscripciones. Distintos agentes y equipos pueden colaborar en la misma tarea.', [
      ['Cambia de agente cuando quieras.', ' Si agotas tu cuota de Claude Code o buscas otro enfoque, Codex puede continuar donde lo dejaste con el código existente y el contexto reciente de la tarea.'],
      ['Cambia de entorno cuando quieras.', ' Pasa un proyecto Git de tu equipo a la nube junto con los cambios sin confirmar. El repositorio necesita un remoto accesible y sin conflictos de fusión pendientes; los archivos ignorados por Git no se transfieren.'],
      ['Colabora entre equipos.', ' Mediante la virtualización del entorno de ejecución, el agente original usa los archivos y herramientas de otro equipo conectado y en línea sin tener que volver a instalarlo.'],
    ]),
    q17: {
      question: '¿Qué tal son el rendimiento y la estabilidad de la plataforma en la nube de dokod?',
      blocks: answer('Los agentes de IA suelen ejecutarse en paralelo durante horas y leer o escribir archivos constantemente. Hemos optimizado la asignación de recursos, el runtime y la red para este tipo de cargas.', [
        ['Entorno de desarrollo rápido.', ' Máquinas virtuales precalentadas, entornos reutilizables, carga bajo demanda para repositorios grandes y procesamiento optimizado del contexto reducen las esperas al iniciar y ejecutar tareas.'],
        ['Estabilidad en tareas largas.', ' dokod guarda el estado de las tareas, vuelve a conectarse tras cortes de red, reenvía resultados pendientes y puede reanudar automáticamente algunas tareas interrumpidas de forma inesperada.'],
        ['Varios agentes en paralelo.', ' La reutilización de procesos, la planificación inteligente de recursos y los espacios de trabajo aislados permiten que trabajen a la vez con menos contención e interferencias.'],
        ['Baja latencia entre equipos.', ' Nuestro runtime optimiza el tráfico de red, almacena archivos en caché de forma inteligente y ejecuta comandos cerca de los archivos para acercarse lo máximo posible a una experiencia local.'],
      ]),
    },
  },
  fr: {
    q16: answer('Exécutez les versions d’origine de Claude Code, Codex et d’autres agents avec vos propres abonnements. Plusieurs agents et ordinateurs peuvent collaborer sur une même tâche.', [
      ['Changez d’agent à tout moment.', ' Si vous atteignez votre limite Claude Code ou souhaitez un autre point de vue, Codex prend le relais avec le code existant et l’avancement récent de la tâche.'],
      ['Changez d’environnement à tout moment.', ' Transférez un projet Git de votre ordinateur vers le cloud avec vos modifications non commitées. Un dépôt distant doit être accessible, et aucun conflit de fusion ne doit rester en suspens ; les fichiers ignorés par Git restent sur place.'],
      ['Collaborez entre ordinateurs.', ' Grâce à la virtualisation de l’environnement d’exécution, l’agent d’origine utilise les fichiers et outils d’un autre ordinateur connecté et en ligne, sans réinstaller l’agent.'],
    ]),
    q17: {
      question: 'Quelles sont les performances et la fiabilité de la plateforme cloud de dokod ?',
      blocks: answer('Les agents d’IA tournent souvent en parallèle sur de longues durées avec de nombreux accès fichiers. Nous avons optimisé l’ordonnancement des ressources, le runtime et le réseau pour ces usages.', [
        ['Environnement de développement rapide.', ' Machines virtuelles préchauffées, environnements réutilisables, chargement à la demande des grands dépôts et gestion optimisée du contexte réduisent les temps d’attente au démarrage comme en cours de tâche.'],
        ['Exécution longue et fiable.', ' dokod enregistre l’état des tâches, se reconnecte après une coupure réseau, renvoie les résultats non livrés et peut reprendre automatiquement certaines tâches interrompues.'],
        ['Agents en parallèle.', ' La réutilisation des processus, la répartition intelligente des ressources et les espaces de travail isolés limitent la contention et les interférences entre agents.'],
        ['Faible latence entre ordinateurs.', ' Notre runtime optimise les transferts réseau, met intelligemment les fichiers en cache et exécute les commandes au plus près des fichiers pour un ressenti proche du local.'],
      ]),
    },
  },
  it: {
    q16: answer('Usa le versioni originali di Claude Code, Codex e altri agenti con i tuoi abbonamenti. Agenti e computer diversi possono collaborare sulla stessa attività.', [
      ['Cambia agente quando vuoi.', ' Se esaurisci la quota di Claude Code o vuoi un altro punto di vista, Codex riparte da dove eri arrivato con il codice esistente e il contesto recente dell’attività.'],
      ['Cambia ambiente quando vuoi.', ' Sposta un progetto Git dal tuo computer al cloud insieme alle modifiche non ancora committate. Il repository deve avere un remote raggiungibile e nessun conflitto di merge irrisolto; i file ignorati da Git restano sul posto.'],
      ['Collabora tra computer.', ' Virtualizzando l’ambiente di esecuzione, dokod permette all’agente originale di usare file e strumenti di un altro computer connesso e online, senza reinstallare l’agente.'],
    ]),
    q17: {
      question: 'Quanto è veloce e affidabile la piattaforma cloud di dokod?',
      blocks: answer('Gli agenti IA lavorano spesso in parallelo per periodi lunghi leggendo e scrivendo molti file. Abbiamo ottimizzato gestione delle risorse, runtime e trasferimenti di rete per questi carichi.', [
        ['Ambiente di sviluppo veloce.', ' Macchine virtuali preriscaldate, ambienti riutilizzabili, caricamento on-demand dei repository di grandi dimensioni e gestione più efficiente del contesto riducono i tempi di attesa all’avvio e durante il lavoro.'],
        ['Stabilità nei processi lunghi.', ' dokod salva lo stato dell’attività, si riconnette dopo interruzioni di rete, reinvia i risultati non consegnati e può riprendere automaticamente alcune attività interrotte in modo imprevisto.'],
        ['Più agenti in parallelo.', ' Riutilizzo dei processi, distribuzione intelligente delle risorse e spazi di lavoro isolati permettono a più agenti di lavorare insieme riducendo contese e interferenze.'],
        ['Bassa latenza tra computer.', ' Il nostro runtime ottimizza la rete, mette in cache i file in modo intelligente ed esegue i comandi vicino ai file per rendere il lavoro remoto il più vicino possibile a quello locale.'],
      ]),
    },
  },
  'pt-BR': {
    q16: answer('Execute as versões originais do Claude Code, Codex e outros agentes com suas próprias assinaturas. Agentes e computadores diferentes podem colaborar na mesma tarefa.', [
      ['Troque de agente quando quiser.', ' Se o limite do Claude Code acabar ou você quiser outra abordagem, o Codex continua de onde parou usando o código atual e o contexto recente da tarefa.'],
      ['Troque de ambiente quando quiser.', ' Leve um projeto Git do seu computador para a nuvem junto com as alterações ainda não commitadas. O repositório precisa de um remoto acessível e sem conflitos de merge pendentes; arquivos ignorados pelo Git ficam para trás.'],
      ['Colabore entre computadores.', ' Com a virtualização do ambiente de execução, o agente original usa arquivos e ferramentas de outro computador conectado e online sem precisar instalar o agente de novo.'],
    ]),
    q17: {
      question: 'Como são o desempenho e a estabilidade da plataforma em nuvem do dokod?',
      blocks: answer('Agentes de IA costumam rodar em paralelo por longos períodos, lendo e gravando arquivos o tempo todo. Otimizamos o agendamento de recursos, o runtime e a rede para esse perfil de uso.', [
        ['Ambiente de desenvolvimento ágil.', ' Máquinas virtuais pré-aquecidas, ambientes reutilizáveis, carregamento sob demanda para repositórios grandes e processamento otimizado de contexto reduzem a espera ao iniciar e executar tarefas.'],
        ['Execução longa e estável.', ' O dokod salva o estado das tarefas, se reconecta após quedas de rede, reenvia resultados pendentes e pode retomar automaticamente algumas tarefas interrompidas de forma inesperada.'],
        ['Vários agentes em paralelo.', ' Reaproveitamento de processos, distribuição inteligente de recursos e workspaces isolados ajudam vários agentes a rodar juntos com menos disputa e interferência.'],
        ['Baixa latência entre computadores.', ' Nosso runtime otimiza o tráfego de rede, faz cache inteligente de arquivos e executa comandos perto dos arquivos para deixar o trabalho remoto o mais próximo possível do local.'],
      ]),
    },
  },
  ru: {
    q16: answer('Запускайте оригинальные Claude Code, Codex и другие агенты по своим подпискам. Разные агенты и компьютеры могут совместно работать над одной задачей.', [
      ['Смена агента в любой момент.', ' Если лимит Claude Code закончился или нужен свежий взгляд, Codex подхватит задачу с существующим кодом и недавним контекстом работы.'],
      ['Смена окружения в любой момент.', ' Перенесите Git-проект со своего компьютера в облако вместе с незакоммиченными изменениями. У репозитория должен быть доступный remote и не должно быть нерешённых конфликтов слияния; файлы, игнорируемые Git, остаются на исходном компьютере.'],
      ['Свободная работа между компьютерами.', ' Благодаря виртуализации среды выполнения оригинальный агент использует файлы и инструменты на другом подключённом компьютере в сети — повторно устанавливать агент не нужно.'],
    ]),
    q17: {
      question: 'Насколько быстра и стабильна облачная платформа dokod?',
      blocks: answer('ИИ-агенты часто работают параллельно, долго и активно обращаются к файлам. Мы специально оптимизировали планирование ресурсов, собственный рантайм и сетевую передачу под такие нагрузки.', [
        ['Быстрая среда разработки.', ' Предварительный прогрев виртуальных машин, повторное использование окружений, загрузка крупных репозиториев по требованию и оптимизация обработки контекста сокращают ожидание при запуске и выполнении задач.'],
        ['Стабильная долгая работа.', ' dokod сохраняет состояние задач, переподключается при обрывах связи, повторно доставляет неотправленные результаты и умеет автоматически возобновлять часть прерванных задач.'],
        ['Параллельная работа нескольких агентов.', ' Повторное использование процессов, умное распределение ресурсов и изолированные рабочие пространства снижают конкуренцию за ресурсы и взаимное влияние агентов.'],
        ['Низкая задержка между компьютерами.', ' Собственный рантайм оптимизирует сетевой обмен, кэширует файлы и запускает команды ближе к данным, чтобы удалённая работа ощущалась максимально близко к локальной.'],
      ]),
    },
  },
  tr: {
    q16: answer('Kendi aboneliklerinizle orijinal Claude Code, Codex ve diğer ajanları çalıştırın. Farklı ajanlar ve bilgisayarlar aynı görev üzerinde birlikte çalışabilir.', [
      ['Ajanı istediğiniz an değiştirin.', ' Claude Code limitiniz dolduğunda veya farklı bir bakış açısı istediğinizde Codex mevcut kod ve son görev bağlamıyla kaldığınız yerden devam edebilir.'],
      ['Çalışma ortamını istediğiniz an değiştirin.', ' Bir Git projesini commit edilmemiş değişikliklerinizle birlikte bilgisayarınızdan buluta taşıyın. Deponun erişilebilir bir uzak adresi olmalı ve çözülmemiş birleştirme çakışması bulunmamalıdır; Git’in yok saydığı dosyalar taşınmaz.'],
      ['Bilgisayarlar arasında iş birliği yapın.', ' Çalışma ortamı sanallaştırması sayesinde orijinal ajan, bağlı ve çevrimiçi başka bir bilgisayardaki dosya ve araçları ajanı yeniden kurmadan doğrudan kullanabilir.'],
    ]),
    q17: {
      question: 'dokod bulut platformunun performansı ve kararlılığı nasıl?',
      blocks: answer('Yapay zeka ajanları sık sık uzun süre paralel çalışır ve yoğun dosya okuma-yazma yapar. Kaynak planlamasını, çalışma zamanını ve ağ aktarımını bu iş yüklerine göre özel olarak optimize ettik.', [
        ['Yüksek performanslı geliştirme ortamı.', ' Ön ısıtmalı sanal makineler, yeniden kullanılabilir ortamlar, büyük depolar için isteğe bağlı yükleme ve daha verimli bağlam işleme sayesinde başlatma ve çalışma sırasındaki beklemeler azalır.'],
        ['Uzun süreli kararlı çalışma.', ' dokod görev durumunu kalıcı olarak saklar, bağlantı kopunca yeniden bağlanır, iletilemeyen sonuçları tekrar gönderir ve bazı beklenmedik kesintilerden sonra görevi otomatik sürdürebilir.'],
        ['Verimli paralel ajanlar.', ' Süreç yeniden kullanımı, akıllı kaynak planlaması ve yalıtılmış çalışma alanları birden fazla ajanın kaynak rekabetini ve karşılıklı müdahaleyi azaltarak birlikte çalışmasına yardımcı olur.'],
        ['Bilgisayarlar arasında düşük gecikme.', ' Kendi çalışma zamanımız ağ aktarımlarını optimize eder, dosyaları akıllıca önbelleğe alır ve komutları dosyaların bulunduğu yere yakın çalıştırarak uzaktan çalışmayı olabildiğince yerel hissettirir.'],
      ]),
    },
  },
};
