# dokod Desktop

dokod Desktop 是 dokod 的开源 macOS（Apple Silicon，macOS 14+）桌面运行时、本机 VM 宿主与 AI 浏览器引擎，采用 [MIT License](../LICENSE) 开源：

- **桌面壳层（Electron）**：承载工作台窗口、单账号共享登录态、系统通知、本地文件直读、语音输入与内置更新。
- **本机电脑与 VM 宿主（`DokodDaemon` + `dokod-agent-host`）**：通过 Apple `Virtualization.framework` 按需启动 Linux ARM64 Agent VM，协同本机 Workspace Service、命令网关与隧道，为 Agent 提供本机执行与网络隔离能力。
- **内置 AI 浏览器引擎（`src/browser/` + `dokod-browser`）**：基于单 Chromium 实例的多标签页隔离架构、独占锁表与独立 `utilityProcess` 页面驱动，支持人类与 Agent 协作接管。

> **关于后端服务**：dokod 云端后端与工作台 Web 服务当前暂未开源。本客户端默认连接官方服务 `https://app.dokod.ai/`（自动更新源默认 `https://dokod.ai/desktop/stable`），并支持通过环境变量或构建期参数覆写目标端点与签名 Team ID（见下方「本地开发与构建」）。官网和法律条款链接在系统浏览器中打开。

## 登录与退出

Electron 主进程与 Daemon 通过 `@dokod/auth` 共享 `~/Library/Application Support/ai.dokod.mac/auth.json` 中的单账号会话。
默认使用 `https://app.dokod.ai`，appId 为 `dokod`。首次加载工作台前，主进程监听并读取本机会话，
写入工作台分区的 HttpOnly Cookie `session_id`，域为 `.dokod.ai`，供工作台与 `wss://ws.dokod.ai/v2` 共享。
每次启动和会话变化时重写或删除，并立即落盘。Cookie 不能只存在内存里：
Chromium 的网络服务进程崩溃或被系统结束后会自动重启，只从磁盘读回 Cookie，只在内存里的会话 Cookie 会丢失，
页面随之报登录已失效。启动时无需联网获取登录配置。其他进程登录、退出或切号时，工作台同步刷新。
关闭授权对话框会取消登录。

从 `dokod.ai` 升级到 `app.dokod.ai` 后，客户端只清除旧正式站点下 `dokod` 应用的当前登录记录，用户需重新登录。旧站点的待撤销记录由认证库在下次登录或退出时通过新站点撤销，撤销失败时保留供重试。其他部署或应用的登录文件保持原样。

工作台主框架调用 `window.dokodDesktop.auth.logout()`。Desktop 向账号服务撤销会话，成功后清除本机登录态。
网络故障时保留会话文件，提示用户重试。登出无需等待 Daemon。它观察到会话消失后自行下线并退出，保留设备登记和该账号的接入偏好。

## 接入本机电脑

[组件生命周期与换账号验收](docs/component-lifecycle.md) 串起了工作台、Daemon 和本机服务的调用流程。安装包自带 Computer 和 VM 镜像。正式版客户端打开时在后台解包安装，无需登录和联网，不影响工作台加载。会话同步且安装完成后自动接入本机，复用当前账号的登记。已停止或解绑的电脑须通过「添加电脑 → 本地电脑」重新接入。Workspace Service 在 Mac 上运行，Agent Host 按需启动 Linux VM 并代理 Agent Service 调用。
Daemon [登记本机电脑](docs/component-lifecycle.md#与-server-的对接范围)，使用节点凭据连接 Server。[建流时同步配置](docs/component-lifecycle.md#建流时同步配置)，更新验签公钥、上报直连地址并恢复网页预览。

从 DMG 或 macOS 的只读隔离位置（App Translocation）打开正式包时，客户端先提示移到「应用程序」，见[安装位置](docs/component-lifecycle.md#安装位置)。

关窗后客户端继续驻留。按 ⌘Q 直接退出客户端，不弹窗，已开启的工作区继续运行。

工作台通过 `window.dokodDesktop.localWorkspace` 在「电脑与 Agent」展示本机状态，设置页不再提供接入开关。
方法返回 `{ code: "OK", data }` 或错误码。改变状态的操作需要用户点击等直接交互。

- `initialization(accountId)` 按当前会话返回本机名称、登记 ID、进度和阶段。安装时复用初始化卡片，登记后按 ID 切换为正式电脑。占位不能执行任务。
- `onInstallProgress(listener)` 订阅本机安装进度，返回取消订阅函数。订阅后立即收到当前值。安装中为 0 到 100 的整数百分比，按已读取的压缩文件计算，100 表示读取结束，仍需完成校验和安装。没有安装任务时为 `null`。进度与账号接入偏好独立。
- `status()` 只读。接入偏好看 `desired === "online"`，此刻能否执行任务看 `remoteExecutionAvailable`。已开启但 Daemon 尚未响应时，客户端正在连接 Daemon 则返回 `channel: "starting"`，否则返回 `"stopped"`。未开启且 Daemon 未运行时返回空数据。Daemon 运行时，已安装看 `component.installed`，连接阶段看 `channel`。
- `start(accountId)` 用于显式重试或重新接入，等待正在进行的安装，安装失败后再次调用可重试。启动前会再次校验账号和会话。自动接入由 Desktop 在登录同步后发起。
- `stop()` 停止 Computer 并取消尚在准备的启动请求。已安装的组件保留在本机，客户端不提供卸载入口。
- `diskAccess()` 只查询权限。未授权时在本机卡片提供 `openDiskSettings(accountId)` [引导入口](docs/component-lifecycle.md#完全磁盘访问权限)。初始化只涉及网络权限，普通任务无需完全磁盘访问。受保护目录的访问由 macOS 按需处理，可能直接拒绝。

[应用内更新](docs/component-lifecycle.md#客户端升级)定时检查 stable 清单。有新版时，点击工作台左下角入口才下载。应用验签和已安装的 Computer 准备完成后，用户可以选择立即重启或稍后再从原入口确认。普通退出不会安装。
Desktop 和 Daemon 从同一次 main 提交构建，共用流水线计算的版本。组件独立签名、随安装包分发，
构建输入变化时自动更新版本。`workspace-release.json` 固定 Workspace Service 及配套程序的版本和摘要。
详见[发布说明](docs/release.md)。

### 节点通道与工作区

Mac 主动建连，Server 发起 RPC。Daemon 的[节点通道](daemon/src/node-channel.ts)负责重连、截止时间检查、并发限制和结果回传。
调用编号与回传路由由通道保留，组件接收方法名、请求体和截止时间。连接轮换时，已开始的调用按原路由返回，结果投递失败不重发。

[Computer](daemon/src/computer/runtime.ts) 统一启停 Workspace Service、Agent Host、Command Gateway 和 Tunnel Owner。四个进程[独立恢复](docs/component-lifecycle.md#四个子进程)。Daemon 按服务名转发标准 Connect RPC，新增普通 RPC 无需登记方法。
Workspace Service 直接向 Tunnel Owner 声明网页预览和项目代理端口，每次开启 Computer 时，Daemon 等 Gateway [首次同步账号环境变量](docs/component-lifecycle.md#四个子进程)成功后，向 Owner 登记监听地址并向 Agent Host 提供端口。

## 语音输入

识别在页面的 Web Worker 里跑，运行时和模型由客户端保管。客户端启动不下载语音资源，只在后台核对磁盘上已有的文件并清掉上次中断留下的暂存目录和缺少文件的残包，
窗口不等这一步；页面的语音请求会等它结束，所以已安装的包不会被误报为未安装。用户第一次点麦克风（或麦克风旁的语言按钮）时
弹出语言包列表，用户选中哪个包，主进程才下载哪个包（以及首次需要的 sherpa-onnx 运行时）。软件随包发布 `Resources/voice-input.json`，
列出运行时文件和各语言包（实时 `streaming` 与离线 `offline` 两类），共 55 个文件、约 1.42 GiB。

下载到 `~/Library/Application Support/dokod/voice-input/`：运行时在 `runtime/<版本>/`，每个包在 `packages/<id>/<摘要>/`，
摘要覆盖该清单里这个包的大小与 sha256，清单变了就下新的，没变就留在原处。文件逐个流式下载并核对大小和 sha256，先写入同目录的
暂存目录，完整后才原子替换到位；失败或中断会清掉暂存目录，不留半截文件。运行时只下一次，之后下载的包复用已有的运行时。

工作台通过 `window.dokodDesktop.voiceInput` 使用它，只在主文档里存在，只接受工作台主框架的调用：

- `catalog()` 列出可安装的语言包：`{ id, kind, modelType, languages, sizeBytes, installed, files }`。
- `state(packageId?)` 只读，返回 `{ packageId, status, progress }`。`status` 是 `unavailable`（清单缺失）、`absent`、
  `downloading`、`ready` 或 `failed`；`progress` 是该包连同它需要的运行时已下载的比例。
- `prepare(packageId)` 触发下载并等待就绪，需要用户点击（点击手势内发起）。同一个包的重复调用共用一次下载。
- `removePackage(packageId)` 需要用户点击，卸载清单内已就绪的整包，删除失败可重试。同包覆盖的语言一起移除，保留共用运行时和其他包。
  删除完成后返回并推送 `absent`。同包重新下载会等待卸载完成。启动时清不掉的残包报告为 `failed`，同样可以重试卸载或重新下载。
- `read(path, offset)` 从 `offset` 起读已安装文件的一片（最多 8 MiB），返回 `{ size, bytes }`，`size` 是整个文件的大小。
  `path` 按发布目录结构写，`runtime/<名字>` 或 `packages/<id>/<名字>`；清单之外或没装完整的文件返回 `FAILED_PRECONDITION`。
- `requestMicrophone()` 请求系统麦克风权限；授权框里的说明见「界面语言」。
- `onState(listener)` 订阅进度变化（`voice-input:state` 事件，约每 100ms 一次），返回取消订阅的函数。

页面用 `read` 分片取回运行时和选中的包：Chromium 单条 IPC 消息不能超过 128 MiB，最大的模型文件比这还大。客户端不接管工作台
所在协议上的请求：Electron 只能整条协议接管，转发出去的请求会丢掉 `Origin`、`Sec-Fetch-Site` 变成 `none`，服务端会以
`PERMISSION_DENIED` 拒绝所有写操作（发消息等）。页面把两段运行时脚本和随 Web 发布的 `recognizer.js` 拼成 blob Worker，
再把 wasm 和模型字节交给它，不经过任何 URL。`recognizer.js` 和采集用的 AudioWorklet 与页面逻辑耦合，仍随 Web 一起发布，不在清单里。

`voice-input.json` 由发布出来的资源目录生成，不要手写：

```sh
node scripts/voice-input-manifest.mjs --from <资源目录> --origin https://dokod.ai/desktop/voice-input/2.0.0/ --version 2.0.0 --out voice-input.json
node scripts/voice-input-manifest.mjs --from <资源目录> --check --out voice-input.json   # 核对与已提交的清单一致
```

`--origin` 是资源下载的来源，须为 `https` 且以 `/` 结尾指向版本目录；资源目录保持 `runtime/` 与 `packages/<id>/` 的目录结构，
整个上传到 `--origin` 对应的版本目录。清单改动要先上传这 55 个文件到对应版本目录，再随客户端发版，否则用户选包只会看到下载失败。
开发时用 `DOKOD_VOICE_INPUT_MANIFEST=<路径>` 换一份清单指向本机资源，用 `DOKOD_APP_URL=http://127.0.0.1:<端口>/`
让客户端连本地工作台。

## 保存文件

工作台通过 `window.dokodDesktop.fileDownload.save(url, fileName)` 保存文件：客户端弹出系统保存框，填好文件名，边下边写到用户选的位置，不经过页面内存，也不打开系统浏览器。
一次只弹一个保存框，后面的文件等前一个框关掉再弹；`queuesSaves: true` 表示客户端会排队，没有它的旧客户端由工作台逐个调用。
下载结束后返回 `saved`、`cancelled`（用户取消）或 `failed`，失败提示由工作台显示。只接受工作台主框架的调用，地址须为不带账号密码的 `http`、`https`，或页面自己生成的 `blob:`。
没有这个接口的旧客户端由工作台自行处理。下载中退出客户端会中断下载。

## 直接显示本机文件

任务回复交付的文件如果就在这台 Mac 上，工作台可以直接显示本机那份：上传完成前先看到，上传后只要内容没变也继续用它。工作台通过 `window.dokodDesktop.runFiles` 读取，只接受正式工作台主框架的调用，`DOKOD_APP_URL` 指向其他站点时一律拒绝：

- `computerId()` 返回当前账号给这台 Mac 登记的电脑 ID，工作台用它跳过其他电脑的文件；能不能读仍由下面的核实决定。
- `stat({ threadId, messageId, path })` 返回文件大小，`read(...)` 一次返回全部内容和修改时间。两者都只读，没有写入和列目录的能力。
- 失败只返回 `code`：`INVALID_ARGUMENT`、`PERMISSION_DENIED`（核实不通过）、`NOT_FOUND`（文件不在、不是普通文件，或修改时间比回复完成晚一分钟以上）、`RESOURCE_EXHAUSTED`（超过 100 MiB）、`UNAVAILABLE`（暂时无法核实或读取）。

页面给的路径不算凭证。主进程用客户端自己的登录向 Server 读取那条消息，以下全部成立才会碰磁盘：

- 会话属于当前账号，且不是访客对话。
- 消息是已完成的助手回复，不是子 Agent 的输出，并且 Agent 服务记录的交付清单（`workspaceFiles`）里有这个路径，逐字相同。
- 那一轮的工作区电脑 ID 与这台 Mac 的登记 ID 相同。路径相同但在另一台电脑上的文件不会读。

核实结果按登录和消息记在内存里，断线后仍能显示已核实过的文件；每次读取前、以及读完并关好文件之后，都重新比对当前登录和这台 Mac 的登记。
打开文件时，路径任何一层是符号链接都会失败（系统自带的 `/tmp`、`/var`、`/etc` 除外），设备、管道和目录也不会读。

## 页面加载与恢复

工作台主文档加载失败、渲染进程反复崩溃，或打开后迟迟没有画出首屏，窗口都会换成本地错误页 `recovery.html`。
错误页的重试回到出错的工作台地址，深链不会丢；不在工作台来源上的地址回到工作台首页。

启动时主进程先对工作台域名预连接，握手与登录态同步并行进行。预连接不发请求，也不带 Cookie，工作台文档仍在 Cookie 写好后才加载。

工作台的 `index.html` 带 `<meta name="dokod-desktop-ready-signal">`，首屏画好后调用 `window.dokodDesktop.ready()`。
调用时 preload 一并报告页面底色，主进程设为窗口底色并随窗口位置存入 `window-state.json`。下次启动时，页面画出来之前窗口显示这个颜色。
主题是工作台自己的设置，和系统外观无关，所以以页面实际画出的颜色为准，第一次启动为白色。用户切换主题后，要到下一次首屏画好才更新。
主框架每开始加载一个工作台文档，主进程就计时 45 秒，收到信号即停止；超时仍未收到，就换成错误页。
页面没有这个标记时，preload 在文档解析完后通知主进程不必等待。只采纳工作台主框架发来的消息。

`window.dokodDesktop.assetCache` 为 `true`，表示允许工作台在这台机器上缓存带内容 hash 的构建产物。
工作台据此注册 Service Worker `/asset-cache.js`，把 `/assets/` 下的文件存进工作台分区，
下次启动直接从磁盘读取。Service Worker 和缓存按来源隔离，切换到新域名后首次加载需要重新下载资源。
缓存范围、上限和部署侧开关 `WORKBENCH_ASSET_CACHE` 都由 Web 负责。

「设置 → 开发者 → 清理客户端缓存」由用户点击后调用 `window.dokodDesktop.appCache.clear()`，返回是否清理成功。
它只清工作台分区里能重新下载或编译的内容：HTTP 缓存、脚本和着色器的编译缓存、Service Worker 及其保存的构建产物和离线页面。
登录状态、设置、IndexedDB 里的本地数据（含 doko 预览快照）、内置浏览器分区和本机电脑的数据都不受影响。

## 设置

应用菜单里的「设置…」用 Cmd+, 打开，Windows 上是 Ctrl+,。快捷键只挂在这个菜单项上，所以在输入框里按下也会打开。工作台不要再注册同一组合键。

点击后主进程把窗口带到前面，并向工作台主框架发送 `settings:open-requested`。工作台用 `window.dokodDesktop.settings.onOpenRequested(listener)` 订阅，打开自己已有的设置对话框，返回退订函数。没有这个接口的工作台忽略该菜单项。

## 界面语言

顶部菜单、弹窗和客户端自带的页面（加载失败页、磁盘权限引导、独立浏览器窗口、浏览器数据导入、Agent 状态条）跟随工作台「设置 → 通用 → 语言」，支持同样的 12 种语言。用户选择语言时，工作台把它写入 Cookie `zk.locale`，
主进程启动时从工作台分区读取，并监听它的变化，切换后立即重建菜单、更新开着的窗口，不需要工作台调用接口，断网时也有效。
用户没选过时没有这个 Cookie，按系统语言匹配，规则与工作台相同，都不支持时用英文。

导入弹窗和 Agent 状态条由工作台打开时，优先用工作台传来的文案。

主进程从 `src/app/i18n/current.ts` 取当前语言和文案，一直显示着的界面用 `onLocaleChange` 更新；页面不写死文案，由主进程发送或随地址传入。
文案在 `src/app/i18n/messages/`，以 `en.ts` 为准，其他语言缺少条目时类型检查不通过。工作台增减语言时，`src/app/i18n/locale.ts` 要同步修改。
系统自带的界面（保存框按钮、麦克风授权框等）由 macOS 按系统语言显示，不跟随工作台。授权框里的说明也来自上面的文案，
打包时由 `scripts/localize-bundle.cjs` 写进各语言的 `InfoPlist.strings`，没有翻译的系统语言看到英文。

## 目录

按业务域组织 `src/`，顶层只保留进程入口与主窗口 preload；测试文件与被测文件同名同目录。

```
src/
  main.ts                  进程入口：单实例、生命周期、把各域能力接到窗口上
  preload.ts               向工作台暴露桌面能力
  app/                     应用壳层：主窗口、导航/弹窗策略、深链、恢复页、菜单、状态
    auth/                  登录流程、共享会话与工作台 Cookie 同步
    i18n/                  界面语言：跟随工作台的语言设置，菜单与弹窗的各语言文案
    updater/               更新检查、下载、暂存与重启安装
  browser/                 内置浏览器：多 Tab 宿主、锁表、分区池、休眠、CdpRelay、IPC 与布局
    driver/                独立 utilityProcess 浏览器驱动子进程与管家，加载与云端共用的页面驱动
    import/                Chrome/Chromium 书签/Cookie/密码导入流程
    ui/                    工具条、页面及导入弹窗的 HTML 与 preload
  computer/                本机电脑（DokodDaemon、LaunchAgent、终端、磁盘权限引导与工作区 IPC）
  voice-input/             语音输入清单、安装、分片读取、快捷键与 IPC
daemon/src/
  daemon-entry.ts          启动 Computer 和本机控制接口，处理进程退出
  account.ts               Desktop 和 Daemon 共享的账号目录与接入偏好
  node-channel.ts          连接、转发 RPC 和回传结果
  service-process.ts       子进程通信和独立恢复
  computer/                按账号启停和恢复 Computer，管理安装和服务接入
native/scripts/build.mjs   打包 Daemon 和 Computer 组件
scripts/
  build.mjs                esbuild 打包主进程、浏览器驱动子进程和 preload，并复制 src 下本地页面
  localize-bundle.cjs      把系统授权框里的说明按语言写进应用包
  build.test.mjs           在临时项目里跑一遍构建，确认产物齐全
  pack-computer.mjs        装入后台服务、清单、Computer 归档和 VM 镜像
  verify-desktop.mjs       启动打包后的客户端，用本地工作台验证窗口和预加载脚本
  verify-computer.mjs      在临时用户目录内验证签名组件安装及停止后保留
electron-builder.cjs       打包配置；afterPack 校验 asar 里确实有全部资源
```

本地页面由 `src/**/*.html` 递归发现（按文件名输出到 `dist/`，不允许重名），不在脚本里维护清单；`electron-builder.cjs` 用同一份规则推导校验列表。

## 本地开发与构建

本仓库提供两层开发流程，纯源码开发和单测无需下载任何外部二进制制品。

### 第一层：纯源码开发与单测（零二进制依赖）

前置依赖：Node.js 24+、pnpm（版本固定在 `package.json` 的 `packageManager` 字段）、Go 1.24+（`agent-host` 自动使用 `go.mod` 指定工具链）、macOS Xcode Command Line Tools。

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm exec tsc -p daemon
pnpm test                             # src 与 scripts 下的全部单元测试
(cd agent-host && go test ./...)     # Agent VM 宿主 Go 单测
(cd native/dokod-browser && go test ./...)  # 本地浏览器 CLI 单测
pnpm run build                        # 构建 Electron 主进程、preload 与本地页面
pnpm start                            # 启动开发态客户端（默认加载 https://app.dokod.ai/）
DOKOD_APP_URL=http://localhost:5173/ pnpm start   # 指向本地工作台
```

`DOKOD_APP_URL` 只接受 `https`，或回环地址上的 `http`；其它值在启动时报错退出。
非官方地址（含自定义的 `DOKOD_DEFAULT_APP_ORIGIN` 或 `DOKOD_APP_URL`）的登录态按 Origin 隔离到 `~/Library/Application Support/ai.dokod.mac/desktop-dev/<sha256>/` 下，避免与官方 `https://app.dokod.ai` 账号冲突；临时 `DOKOD_APP_URL` 会话不会控制使用默认账号的本机工作区。

### 第二层：Daemon 集成测试与完整本地打包

需要 Apple Silicon Mac、Xcode、Node.js 24 和 [ORAS CLI](https://oras.land/)。4 个原生组件与 VM 镜像均托管在公开的 `ghcr.io/dokod-ai/*`，通过 `oras` 匿名拉取，**无需 `oras login`**。

```sh
# 仅运行 Daemon 集成测试（只拉取 workspace-service + tunnel-native）
bash scripts/setup-workspace.sh --daemon
pnpm run test:daemon

# 完整拉取全部原生组件与 VM 镜像，并在本地打包 ad-hoc .app
pnpm run setup:workspace
pnpm run build
pnpm run package:dir                  # 只构建应用目录（release/mac-arm64/dokod.app）
pnpm run package:ci                   # 本地完整验收：打包、启动验证预加载并校验组件安装
pnpm run test:browser                 # 在 Electron 里检查本地浏览器；ONLY="名称片段" 只跑一部分
```

### 构建期配置（Team ID 与默认端点）

默认构建不注入 Apple Developer Team ID（ad-hoc 签名）：本地构建放行 `dokod Computer.app` 安装与调试，并自动禁用官方自动更新。官方 CI 发布或自定义分发可通过以下环境变量在构建期注入：

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DOKOD_APPLE_TEAM_ID` | 未设置（ad-hoc） | 10 位 Apple Developer Team ID；设置后启用 `codesign -R` 强校验与自动更新 |
| `DOKOD_DEFAULT_APP_ORIGIN` | `https://app.dokod.ai` | 客户端与 Daemon 默认工作台 Origin（官方默认沿用原登录目录，自定义 Origin 按来源隔离并与本机 Daemon 共享） |
| `DOKOD_SESSION_COOKIE_DOMAIN` | `.dokod.ai`（仅默认 Origin） | 工作台与实时网关共享会话 Cookie 的域；自定义 Origin 未设置时仅限当前主机 |
| `DOKOD_DEFAULT_UPDATE_FEED` | `https://dokod.ai/desktop/stable`（仅默认 Origin） | 自动更新清单与网络诊断对照探测地址；自定义 Origin 未设置时默认禁用 |

启动后台服务需要运行打包后的应用。Desktop 将用户登录项写到 `~/Library/LaunchAgents/ai.dokod.mac.daemon.plist`，指向包内的 `Contents/Helpers/dokod-daemon`。包内同名 plist 仅供[清理旧版登记](docs/component-lifecycle.md#账号与进程)。
构建和测试直接读取 `daemon/src/`。首次准备依赖或更新 `workspace-release.json` 后执行 `pnpm run setup:workspace`。

## 发布与贡献

- [Desktop CI](../.github/workflows/desktop-ci.yml) 在一台 Mac 上检查每个 PR 和 main：源码检查、Daemon 测试与打包校验，原生组件来自公开制品，外部 Fork PR 也能跑绿。
- [Desktop Test Build](../.github/workflows/desktop-test-build.yml) 支持按任意分支手动打 macOS arm64 测试包（ad-hoc 签名，仅上传 GitHub Actions Artifact，不写入更新源或 Release）。
- [Desktop Release](../.github/workflows/desktop-build.yml) 从 main 手动触发。默认 `preview` 会在运行摘要中提供公开的 DMG 直链，正式版更新源保持不变；正式发版选择 `stable`，版本号留空即可。操作步骤和版本规则见[发布说明](docs/release.md)。
- 参与方式请阅读 [CONTRIBUTING.md](../CONTRIBUTING.md)，安全漏洞请通过 [SECURITY.md](../SECURITY.md) 私密上报，第三方开源声明见 [NOTICE](../NOTICE)。
