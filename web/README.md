# dokod Web

dokod 前端工程。Browser Live 是静态页，
源码使用 TypeScript，构建后输出公开 `.js`。工作台部署在 `app.dokod.ai` 根路径（`/`），按云电脑 / Agent
组织真实会话，接入 dokod 对话快照、历史分页、操作回执和公共 WebSocket 增量。产品页面按 capability module 组织（`domain/`、`application/`、`presentation/`）。

## 源码与构建

### 目录与包

- `apps/workbench/`：真实 Agent 工作台（见下方页面与路由拆分），部署在 `app.dokod.ai` 根路径，公开配置是站点根的 `web-config.json`，`pnpm verify` 运行类型检查和构建。
- `apps/browser-live/`：Browser 实时画面、接管和输入（合并到 `output/web-app` 的 `/browser/live/`）。
- `apps/landing/`：产品官网静态页和博客（输出到 `output/web-landing`，部署在 `dokod.ai`）。`pnpm --filter @dokod/web-landing build:standalone` 生成一个可离线打开的单文件，用来看稿。
- `packages/`：UI system、对话渲染和文件预览。
- `apps/workbench/static/web-config.json` 提供本地和静态构建的公开配置。登录地址、`accountAppId` 和站点地址须对应同一部署环境。登录弹窗和账户中心共用此应用 ID。
- 仓库根 `pnpm-workspace.yaml`、`pnpm-lock.yaml`、`turbo.json` 管理 Web 与客户端包。工作台通过包依赖消费 `clients/sdk`；SDK 构建先于工作台检查、测试和构建。Web 组装脚本（`web/scripts/assemble.mjs`）分别输出到仓库根 `output/web-app/` 与 `output/web-landing/`；Web 命令只选择自己的 app 及其构建依赖。

### 工作台页面与边界（`apps/workbench/`）

- **会话核心能力**：包含云电脑创建／唤醒、助理派工与侧聊、图片／文件输入、排队、Steer、取消、审批／问答、关闭及模型 API 来源配置；输入器的 @ 菜单插入文本引用。
- **导航与主页**：左侧导航包括助理、电脑与Agent、IM 连接、自动化和扩展。点击头像，在「设置」下方选择「云盘」即可打开云盘。默认主页是我的助理：主区复用完整 Agent GUI 显示 Router 对话与输入；右侧统一面板在「收件箱」与「任务」间切换，收件箱汇集机主笔记、访客留言、Agent 产出、自动化结果与连接器条目，可在「智能降噪」中调整过滤和折叠。收件箱支持附件查看、置顶、归档与预填「交给助理」，读取与刷新不激活沙箱。助理设置弹窗承载基本设置与 IM 渠道绑定、人设与记忆、路由偏好。
- **任务面板**：从助理主页打开，按进展展示 Task 会话，支持星标、归档历史、原位详情和实时概览。命令面板搜索已有会话。
- **云电脑与 Workspace**：我的云电脑按云电脑管理 Agent、Connectors 和 Skills，不设置独立 Account 级入口。Workspace 复用独立 capability 的真实目录和新建／删除入口，云电脑在 sandbox 建好之前的 `pending` 状态与 `creating` 一样显示为「初始化中」；列表读取和分页由 Workspace service 持有并随 scope 取消，不启动或续租 sandbox，显式新建仍通过既有资源分配流程。
- **扩展页**（`/extensions`）分为连接器和账号技能两个标签。连接器页（`/extensions/connectors`）支持 `view=connected`、`view=custom-mcp` 和添加自定义 MCP。技能页（`/extensions/skills`）管理用户安装到账号的 Skill。
- **环境变量请求与状态约束**：未就绪或不可用的面板保留占位、明确空态或不可用状态，不填入 Demo 数据。环境变量请求卡片只读写 dokod 填写记录，不创建或唤醒沙箱；明文草稿仅留在页面服务内存中，保存确认、取消、到期、离开页面及 Account scope 释放时清除。
- **账户中心**在「设置」中，分为「会员与积分」「账单」两页，积分充值从「会员与积分」进入。Token 和积分用量在点击头像后的「用量」页（`/usage`）。套餐在全屏弹窗中选择，从左侧导航的「升级」或「会员与积分」打开。各页按需读取当前账号的数据，关闭弹窗时取消未完成的请求。
- **支付与续费管理**使用托管页面，在新标签页打开，返回地址为 `/computers`。付款页返回后通知原页面并自动关闭，由原页面向支付服务查单并展示结果；原页面已关闭时，由付款页自己展示。发票和登录验证由对应服务的托管页面完成。
- **账户中心联调**依赖工作台同源的 `/api/commerce/v1/` 和 `/api/account/`。发布前需在目标域名确认这些接口可用，并验证托管支付页面能返回工作台。接口不可用时，对应区域提示加载失败并提供重试。
- **路由与 Scope 生命周期**：客户端路径由 Cloudflare Worker（`deployment/web-worker/app-worker.mjs`）回落到 `/index.html`。全站只有一个 Root 和经 `/v1/account` 校验的 Account scope，各产品页面在该 Account 下按需租用并释放子 scope；Agent 页面切走时释放实时正文需求，不会启动另一个身份 owner 或保留后台轮询。

在根目录执行（Node 24，pnpm 版本由 `packageManager` 固定）：

```sh
corepack pnpm install --frozen-lockfile --ignore-scripts
corepack pnpm --dir web verify
# 或 make web-build / make verify-web
```

本地开发由 `pnpm dev` 先构建一次 SDK（供 Vite 配置加载）再启动 Web，运行期间直接解析并监听 `clients/sdk/src/`，修改或拉取 SDK 源码无需手动重编；不启动后端或沙箱：

```sh
cd web
corepack pnpm dev --whistle --port 8080
```

该命令使用现有本地 Whistle（默认 `127.0.0.1:8899`）的多选规则模式，仅创建并拥有本次
dokod 规则，退出时确认所有权后清理。它不会启动代理、安装证书、修改系统代理或覆盖其他
项目。浏览器需要由操作者配置为经过该代理并信任其证书，然后使用
`https://dokod.ai/workbench/`。工作台、热更新、`/home`、`/landing/`、授权回调与公开 Web 配置命中本地 Vite。
默认使用线上 API、公共 WebSocket 和登录服务。若已有选中规则占用该域名，启动会明确拒绝。
`--whistle-origin` 可指定已有本地 Whistle UI 地址。

接自己启动的后端时用 `--api`，页面的 `/v1/*`、`/internal/*` 和 `/webhooks/*` 都转到这个地址，不需要 Whistle：

```sh
corepack pnpm dev --api http://127.0.0.1:8000
```

登录仍由后端配置的 Account 服务处理。后端要求额外请求头时，用 `--api-header "Name: value"` 加上。

预览 Office 文件用的转换模块来自 npm 包 `@dokod/ooxml-wasm`，随 `pnpm install` 安装，版本锁定在
`web/apps/workbench/package.json`。文档内容留在浏览器中。

输入区的`tools/voice-input/`在浏览器本地识别。Web 构建只在 `/voice-input/` 下发布
`recognizer.js`、`capture-worklet.js` 和从 `tools/voice-input/lock.json` 生成的 `voice-input.json`。给中文补标点的模型也随构建发布，组装时按 `lock.json` 从上游下载并校验（62 MiB，只下一次）。运行时与各语言包不随 Web 构建，
构建和开发服务器都不需要先同步模型：普通 Web 页面输入区出现后会在后台把运行时预热进浏览器的 Cache Storage，语言包只在用户于列表中
点选时下载；文件经同源的 `/voice-input/cdn/` 转发到清单里的 CDN，开发服务器优先读本地 `output/voice-input/`。
要跑满 15 个语言包的同步与校验（发布资源时用），在仓库根目录运行 `node tools/voice-input/sync-voice-input.mjs`。

开发尚未发布的头像接口时，可加 `--avatar-api-origin http://127.0.0.1:18080`，仅将
`/v1/account/avatar` 及其子路径转到已启动的本地后端；地址必须是本机 HTTP origin。
该选项不会启动后端。账号联调后端应使用 `control_plane.enabled: false` 和现有 Account
服务，以免账号 UI 联调启动共享执行池。其余 API 和登录仍走原有地址，头像路由与本次
Web 规则一起清理。

头像菜单支持积分、充值、账号设置、通用设置和更换头像。头像接受不超过 5 MB 的
PNG/JPEG/WebP，拖动与缩放后输出 512px PNG。上传及账号资料由 Account 服务
持有；浏览器向签名对象 URL 上传时不携带账号凭据。保存完成后更新当前 Account 展示，
保留已有业务 scope；失败保留裁剪以便重试，取消或退出登录终止本次操作。

`corepack pnpm dev --port 8080` 提供普通 localhost 预览，但不能继承 `.dokod.ai` 登录 Cookie。
不要把 localhost 页面可访问当作登录、实时或会话执行验收。

SessionRail、页面容器、Tiptap 输入器、附件展示、模型菜单及来源编辑只负责展示，数据与操作由 services 供给。
未知能力下的 Steer 使用明确的用户操作交给后端准入，失败不会自动换成另一种命令。
Workspace 页面提供文件浏览，查看目录树不会唤醒工作区。
在账号设置连接 GitHub 后，可以查看已安装的账户与组织并安装到更多仓库。`/github/callback` 接收授权结果，先移除 URL 中的授权参数，再用已登录的 dokod 账号完成 PKCE 交换。消息渠道和自动化都使用这份连接。
在 dokod Mac 应用里发起的 GitHub、连接器和自定义 MCP 授权由系统浏览器打开，页面脚本关不掉那个标签页。
客户端声明 `window.dokodDesktop.appLink === true` 时，工作台发起授权带上 `return_target: "mac_app"`（`shared/desktopShell.ts` 的 `desktopReturnTarget`）；
完成接口带回这个值，回调卡片（`shared/AuthCallbackCard.tsx`）就把「返回工作台」和「关闭此页」换成「打开 dokod 客户端」（`dokod://open`）和 ⌘W 提示。
手机应用自己发起授权时带 `mobile_app`，卡片给出「返回 dokod App」（`dokod-preview://open`），授权成功后自动打开一次。
没有这个标记的旧版客户端和网页照旧。规则见连接器。

实时推送服务的 caller 凭据和 Origin 前置见
`dokod realtime`。代码构建不代表这些前置已启用。

本地容器用于预览静态页面；完整联调需要同源入口把 `/v1`、`/internal`、`/webhooks` 转到后端。
Web 服务本身不会转发 API，也不会用前端传来的身份绕过后端鉴权。
生产登录使用 Account 服务的会话 Cookie，由后端通过 Account API 校验。
工作台在当前标签页打开统一 Account 登录页，成功后返回原 dokod 页面；支持工作台路由。
Root 账号条通过后端撤销共享会话，成功后释放 Account 及子 scope，
失败保留身份并允许重试。其他部署域名需要另行接通登录态。

## 工作台主题

`apps/workbench/src/styles.css` 统一导入 UI System 的主题；工作台壳层、云盘和
挂在 `body` 下的 Dialog / DropdownMenu 继承同一个 `:root`，不在页面子树重新定义
`--background`、`--text-primary`、`--text-inverted` 等共享语义变量。

- `html[data-theme="light"]` / `html[data-theme="dark"]` 显式选择主题。
- 没有 `data-theme` 时跟随 `prefers-color-scheme`，系统切换立即生效。
- 主题规则与 `color-scheme` 由 `packages/ui-system/src/styles/theme.css` 及其生成文件
  持有；业务页面只消费公开 token，不维护第二套 palette 或强制浅色声明。

| 用途 | 共享 token |
| --- | --- |
| 主内容、侧栏、浮层 | `--background`、`--background-panel`、`--background-fronted` |
| 文字层级 | `--text-primary`、`--text-secondary`、`--text-tertiary` |
| 选择、悬停、分隔和焦点 | `--surface-selection-subtle`、`--transparency-hover`、`--border-1`、`--border-focus` |
| 状态文字和图标 | `--state-success` / `--state-danger`、`--status-*-strong` |
| 主操作前景和背景 | 复用共享 Button 的 `--text-primary` / `--text-inverted` 配对 |

共享控件的禁用态、焦点及 Agent GUI 发送按钮、消息气泡由组件自身的主题样式管理。
壳层可调整布局，不覆盖这些控件的配色。固定黑白二维码和具有配套前景色的终端画布
属于内容显示，不随页面背景反色；文件预览内的内容也由文件本身决定。

主题验收需覆盖系统浅色、系统深色、两种显式主题覆盖系统偏好、运行中系统主题切换；
同时检查云盘列表、空态、加载、错误重试、移动端目录、排序、新建及预览弹窗、账号菜单，
以及助理输入器、云电脑和 Workspace 页面。弹层与触发页面应采用相同主题，普通主操作文字
对比度至少为 4.5:1。桌面、平板和移动端布局尺寸不应因颜色切换而改变。

## 独立发布

1. `Web / CI`：改动 Web 的 PR 自动运行，也可手动触发，在完整仓库验证 SDK 契约、Web 源码与测试、UI 规则、构建和 Worker 测试。
2. `Web / Deploy Cloudflare`：`dry-run` 构建并校验两个 Worker 包；`deploy` 只能在 `main` 上运行，
   把所选目标对应的产物发布到该 Worker。默认目标为 `app.dokod.ai`（另可选 `dokod.ai-landing`），各目标的 Worker 配置见 `deployment/web-worker/wrangler.app.jsonc` 与 `deployment/web-worker/wrangler.landing.jsonc`。

```sh
gh workflow run dokod-web-cloudflare.yml --ref main -f mode=dry-run
gh workflow run dokod-web-cloudflare.yml --ref main -f mode=deploy -f target=app.dokod.ai
gh workflow run dokod-web-cloudflare.yml --ref main -f mode=deploy -f target=dokod.ai-landing
```

发布环境 `dokod-web-cloudflare` 只持有 `CLOUDFLARE_API_TOKEN`（仅 Workers Scripts 编辑）和
`CLOUDFLARE_ACCOUNT_ID`。Worker 配置见 `deployment/web-worker/`。

Web Worker 只读取公开配置。
`REALTIME_CONNECT_ORIGIN` 限定 CSP 允许连接的 WSS origin，必须与后端发现接口的公开地址匹配；
不是任意 WebSocket 域名通配。React 的布局样式通过 `style-src-attr` 允许，脚本继续要求同源资源。
公开配置的 `ACCOUNT_LOGIN_URL` 由 Worker 生成并内联进页面；前端从 `/web-config.json` 读取。
页面只调用公开 API；普通查询不唤醒沙箱，显式创建才分配资源。

## 入口

`app.dokod.ai` 的入口按 Cloudflare zone route 分流，`dokod.ai` 由 `dokod-web-landing` Worker 承载官网与公开落地页：

| 路径 | 服务 |
| --- | --- |
| `/api/*`、`/v1/*`、`/webhooks/*` | 绕过 Worker，由 GKE Gateway 路由到对应的 API 服务 |
| 其余路径（含 `/browser/live`） | `dokod-web-app` Worker |

Web 日常发布只更新 Worker 产物。分流逻辑见 `deployment/web-worker/app-worker.mjs` 与 `deployment/web-worker/landing-worker.mjs`。
