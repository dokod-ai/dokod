# macOS 客户端发布

## 发布一次

在 [Desktop Release](https://github.com/dokod-ai/dokod/actions/workflows/desktop-build.yml) 中点击 **Run workflow**，选择 `main`。
常规发版只需把 `channel` 选为 `stable`，留空 `version`，然后运行一次。无需先修改仓库版本、发 CLI 或单独发布组件。

| 参数 | 选择 | 结果 |
| --- | --- | --- |
| `channel` | `preview`（默认） | 发布签名公证的预览版，运行摘要提供公开 DMG 直链，正式版更新源保持不变 |
| `channel` | `stable` | 从本次运行选定的 main 提交构建并发布，更新稳定版下载 |
| `version` | 留空 | 将线上稳定版的补丁版本加一。例如 `0.0.1` 变为 `0.0.2` |
| `version` | 指定 `X.Y.Z` | 以指定版本为目标，须高于线上稳定版。使用未占用的版本号 |

给测试用户发包时选 `preview`。等发布任务成功后，从运行摘要复制 `Preview DMG` 链接。持有链接的人均可下载，无需 GitHub 账号。预览版只在 dokod.ai 的独立版本路径发布安装包，跳过 `stable/`。GitHub artifact 保留完整构建产物，供流水线校验和重试。

也可以用 GitHub CLI 运行正式发布。

```sh
gh workflow run desktop-build.yml --ref main -f channel=stable
```

## 正式发布与 CI

合入 main 后即可启动 stable 构建。源代码测试由同一提交的 Desktop CI 执行，正式构建同时进行签名、公证和成品验证。上传到发布站点前，publish 只接受本仓库 main 分支 push 触发、提交 SHA 与本次构建相同的 Desktop CI 成功结果。后续合入不会取消前一提交的检查。

CI 仍在运行时，publish 最多等 30 分钟。检查失败、取消或查不到时停止发布。确认原提交的 push CI 通过后，可在原发布运行中重跑失败的任务，复用已经构建的签名包。Preview 和分支测试包仍在构建时执行完整检查。

## 停止支持旧版本

最低版本在 Server 配置，与发版分开。先发布 stable 并确认 `stable/latest-mac.yml` 已提供该版本，再按Server 端启用顺序设置。首次设置时，不得低于第一个在 User-Agent 中带 `dokod-desktop/` 的正式版。

更早的正式版不报版本，Server 按 Electron 45（Chromium 156）的 User-Agent 识别。第一个报版本的 stable 发布之前，不要升级 Electron 大版本。

## 飞书发布通知

在仓库的 Actions secrets 中配置 `DOKOD_RELEASE_FEISHU_WEBHOOK_URL`，使用发布群的飞书自定义机器人。缺少配置时流水线会记录警告并跳过通知。
只有 main 的 `stable` 发布会运行独立的 `Notify Feishu` 任务。预览版、分支测试包和已被更新版本取代的发布不推送。

成功卡片提供 Desktop 和 Computer 版本、触发人、提交、流水线及该版本的 macOS ARM64 DMG 下载链接。失败卡片不提供下载链接。
通知从最近十次已结束的发布运行中查找上一个正式版本的成功发布步骤，找到后附上变更对比。首次接入或找不到记录时只列近期提交，GitHub 查询失败时省略提交列表。
通知失败不会重发安装包或切换更新源。手动重跑前先检查群里是否已经收到卡片。

## 分支测试包（合入前真机体验）

在 [Desktop Test Build](https://github.com/dokod-ai/dokod/actions/workflows/desktop-test-build.yml) 中点击 **Run workflow**，可直接选择任意分支触发，或在 `main` 上通过可选参数 `ref` 指定目标分支、Tag 或提交 SHA（适合尚未合入最新 `main` 的功能分支）。

```sh
# 方式一：目标分支已包含该工作流文件时直接选分支触发
gh workflow run desktop-test-build.yml --ref <branch>

# 方式二：从 main 触发并指定任意目标分支（无需先 rebase 分支）
gh workflow run desktop-test-build.yml --ref main -f ref=<branch>
```

- 该流水线不需要 `dokod-desktop-release` 环境和 Apple 签名密钥，在 `macos-latest` 上使用 ad-hoc 签名打包 macOS arm64 的 `.dmg` 与 `.zip`，并通过 GitHub Actions Artifact 上传（产物名包含分支与短 SHA，保留 14 天）。
- 测试版本号形如 `0.0.1-preview.<run>.<attempt>.g<sha>`，且未注入 `DOKOD_APPLE_TEAM_ID`，客户端自动禁用正式版更新检查；流水线**绝不**写入正式/preview 更新源、发布 GitHub Release 或上传 `latest-mac.yml`。
- 可在 Actions 运行页面直接下载 Artifact，或通过 `gh run download <run-id> -n <artifact-name>` 下载；如 macOS Gatekeeper 阻止打开下载的测试包，将 `dokod.app` 拖入「应用程序」或解压后执行 `xattr -dr com.apple.quarantine /Applications/dokod.app`。

## DMG 压缩格式

DMG 使用 LZMA 压缩（`ULMO`，需要 macOS 10.15，客户端最低 14.0），由 `electron-builder.cjs` 的 `beforePack` 设置，正式版、预览版和分支测试包共用。`scripts/verify-dmg.mjs` 检查格式、镜像校验和以及包内 App 签名，任何一项不符都会让流水线失败。更新 ZIP 不受影响。

要退回 zlib，回退引入该格式的提交后重新发布即可，已安装的客户端不受影响。

## 版本如何确定

- Desktop 和 Daemon 共用版本。流水线读取 `stable/latest-mac.yml`，只在构建机的工作目录更新 `package.json` 版本，不向 main 提交版本变更。读取线上记录失败时停止。
- 预览版本附加运行编号和尝试次数，例如 `0.0.2-preview.41.1`。预览包不自动检查正式版更新。每次 stable 独立构建，使用触发时的 main 提交，无需先跑 preview。
- Computer 组件从 `0.0.1` 独立计数，清单键为 `computer`。流水线对图标、Swift 源码、组件打包和签名脚本、Workspace Service、Gateway、隧道和 agent-desktop 依赖计算摘要，与已发布的 `components.json` 对比。输入相同就下载并核对已公证的归档，跳过重建和重新上传。输入变化时只给组件的补丁版本加一。只改 Desktop 或 Daemon 不会触发组件更新。
- 安装包和更新 ZIP 都自带 Computer 归档和 VM 镜像，客户端不再从 CDN 下载它们。发布任务仍把两者上传到 CDN：下一次构建从那里复用未变的组件，已安装的旧客户端也从那里下载。预览版新组件带独立的预览版本号，已发布的相同组件和镜像按摘要复用。发布任务先校验组件和镜像，再上传预览 DMG 并逐字节核对公开下载。
- `workspace-release.json` 分别固定原生网关、隧道、agent-desktop、Workspace Service 和 Agent 虚拟机镜像。

## 校验与重试

PR 和 main 的 Desktop CI 只有一个任务 `Checks & Package`。它匿名拉取公开 GHCR 原生组件，再由 [ci-checks.sh](../scripts/ci-checks.sh) 同时运行两部分，外部 Fork PR 也能完整跑完：

- `pnpm run test:daemon`，大部分时间在等待。
- `go test`、`pnpm run typecheck`、`pnpm test` 和 `pnpm run package:dir`，依次执行。

其中一项失败不影响其余各项，最后统一列出失败的命令。

CI 不启动客户端或浏览器，也不向 macOS 申请防休眠。浏览器端到端测试可单独运行 `pnpm run test:browser`。

分支测试包和签名发布流程会用独立的临时用户目录启动打包后的应用。主窗口加载本地测试页，页面调用预加载脚本提供的 `dokodDesktop.ready()` 后回传确认。应用提前退出或 30 秒内未收到确认时，打包检查失败。正式签名流水线还会在临时用户目录中解包客户端更新 ZIP，检查签名并运行[组件升级准备](component-lifecycle.md#客户端升级)。正式签名任务验证 Apple 签名、公证、组件校验和、实际安装和停止后保留，DMG 装订后重新计算摘要。
发布任务直接使用同一次运行的签名产物，先验证组件，再验证客户端的 CDN 下载，最后切换 `stable/latest-mac.yml`。
如果发布中断，优先重跑失败的发布任务，复用同一批签名文件。已发布文件不可覆盖。若期间已有新版发布，旧任务不能回退更新源，请从 main 开启新运行。

## 更新 agent-desktop

在 `workspace-release.json` 的 `agentDesktop` 中填写 [Vercel 官方发布](https://github.com/vercel-labs/agent-desktop/releases)的版本和 `aarch64-apple-darwin.tar.gz` 的 SHA-256，同时核对该版本的 LICENSE 并更新 `native/licenses/agent-desktop.LICENSE`。
重建组件时直接下载并校验归档，将主程序、macOS helper 和许可证一起放入组件的 `desktop/` 目录。复用组件时无需下载。

## 升级执行网关与本地 Agent 虚拟机镜像

按上游升级顺序，先升级执行网关，再升级连接它的 VM。旧 VM 可以连接受支持的新网关，反向组合没有兼容保证。Desktop 同批升级时将 Mac 网关和镜像一起准备，切换完成后再启动 VM。

云端 Agent 也会访问尚未更新的 Mac。发新版运行时之前，验证旧客户端上的文件读写、大文件传输和 Bash。若确实不兼容，先落实最低客户端版本并确认旧版无法继续接入，再切换云端。不能仅凭新版已发布就假定所有 Mac 都已更新。

更换本地 Agent 虚拟机镜像时核对以下两项：

- 保留 `tcp_diag` 和 `inet_diag`。切换网络时用 `ss -K` 验证旧目标连接断开、回环保留、新连接成功。
- 活动查询失败时保留管理通道。Host 每 15 秒查询一次。在隔离副本里暂停 Agent Service 跨两轮查询，确认 VM 不重启，恢复后 Describe 成功。

`workspace-release.json` 的 `agentVM.version` 取上游发布的镜像标签，`agentVM.sha256` 取同次构建输出的 `manifest.json` 文件摘要。镜像随 Computer 一起准备和升级，压缩后放在应用包的 `Contents/Resources/agent-vm/`。镜像摘要不变时复用已校验的本机文件。所有必需产物都准备成功才切换版本。签名流水线在临时用户目录验证从应用包安装。

Computer 归档是 `.tar.xz`，由 macOS 自带的 `tar` 解包。镜像各层是 `.xz`，由 `dokod-agent-host` 用系统解码器解压，清单字段为 `*_xz_sha256`。旧镜像的 `.zst` 层仍可安装，发布脚本按清单选择文件。

控制下载体积时分别测量根盘、内核和 initrd 的压缩大小。优先裁剪根盘中运行时不需要的内容，对比下载体积、解压和冷启动耗时，并验证安装、登录和跨电脑执行。

在仓库根目录验证固定的镜像（通过公开 GHCR 匿名拉取，无需 `oras login`）：

```sh
pnpm run setup:workspace    # 拉取到 dist/agent-vm 并核对清单摘要
```

按[宿主验证说明](../agent-host/README.md)用测试 Boot 启动。镜像来源指向 `dist/agent-vm` 的绝对路径，`--sha256` 使用固定的清单摘要。

## 更新 Workspace Service、原生网关和隧道

4 个原生组件与 VM 镜像均发布在公开的 `ghcr.io/dokod-ai/*`，本地和 CI 均使用 `oras` 匿名拉取，无需 `oras login`。

`workspace-release.json` 的 `version` 记录上游版本，`sha256` 是要下载的二进制或归档摘要。两者一起更新。运行 `pnpm run setup:workspace` 直接按摘要拉取 Mac 产物并校验；如仅运行 Daemon 集成测试，可使用 `bash scripts/setup-workspace.sh --daemon` 仅拉取 Workspace Service 与隧道二进制。

- `workspaceService`：对应 `ghcr.io/dokod-ai/dokod-workspace-service-darwin-arm64`，记录版本标签和 `dokod-workspace-service` 可执行文件的 SHA-256。Daemon 测试和组件签名使用同一份二进制。本机联调可事先放到 `dist/cloud/bin/dokod-workspace-service`，准备脚本同样校验摘要和版本。
- `nativeGateway`：对应 `ghcr.io/dokod-ai/tsh-runtime`，记录版本与归档 SHA-256。
- `tunnelNative`：对应 `ghcr.io/dokod-ai/tunnel-native`，记录版本与 `tunnel-native-darwin-arm64.tar.gz` 的 SHA-256。
- `agentVM`：对应 `ghcr.io/dokod-ai/dokod-agent-vm`，记录版本标签与 `manifest.json` 的 SHA-256。

## 更新认证包

`@dokod/auth` 通过 `file:../clients/auth` 直接链接同仓产物。在仓库根目录执行 `make build-auth` 后，
再于 `desktop/` 下执行 `pnpm install --frozen-lockfile`。
上线前确认工作台已经接入 `window.dokodDesktop.auth.logout()`，由主进程撤销共享会话并清除工作台 Cookie。

## 更新页面驱动

本地浏览器与云端浏览器共用公开 npm 包 `@dokod/page-driver`。
执行 `pnpm add --save-exact @dokod/page-driver@<版本>`，再把 `node_modules/@dokod/page-driver/operations.json` 复制到 `native/dokod-browser/internal/command/`（CLI 由它生成命令，单测会比对两份是否一致）。
一并提交 `package.json`、`pnpm-lock.yaml` 和这份副本，再运行 `pnpm run test:browser`。
它在 Electron 里用本地页面检查浏览器宿主和页面驱动。

## 一次性配置

### 1. 环境 secrets 与变量

正式发布工作流跑在 `dokod-desktop-release` 环境里（仅允许受保护分支）。在该环境里配置：

| 类型 | 名称 | 内容 |
| --- | --- | --- |
| Secret | `MACOS_CSC_LINK` | Developer ID Application 的 `.p12`，base64 |
| Secret | `MACOS_CSC_KEY_PASSWORD` | 该 `.p12` 的密码 |
| Secret | `APPLE_API_KEY_P8_BASE64` | App Store Connect API Key（`.p8`），base64 |
| Secret | `APPLE_API_KEY_ID` | 该 Key 的 ID |
| Secret | `APPLE_API_ISSUER` | 该 Key 的 Issuer |
| Variable | `DOKOD_APPLE_TEAM_ID` | 10 位 Apple Developer Team ID（构建期注入，用于 `codesign -R` 校验与自动更新） |

录入示例：

```sh
base64 -i /path/to/DeveloperID.p12 | gh secret set MACOS_CSC_LINK \
  -R dokod-ai/dokod --env dokod-desktop-release
gh secret set MACOS_CSC_KEY_PASSWORD -R dokod-ai/dokod --env dokod-desktop-release
gh variable set DOKOD_APPLE_TEAM_ID -R dokod-ai/dokod --env dokod-desktop-release --body "<TEAM_ID>"
```

包必须在配置的 Developer ID 下签名：工作流会校验 `codesign -dv` 里的 `Authority=Developer ID Application:` 与 `TeamIdentifier=$DOKOD_APPLE_TEAM_ID`，不匹配直接失败，不会发出未签名或签错证书的包。

### 2. 发布目标配置

正式版与预览版统一通过 GitHub OIDC（Workload Identity Federation）发布到对象存储，不存长期密钥。在 `dokod-desktop-release` 环境配置以下变量：

| 变量 | 内容 |
| --- | --- |
| `DOKOD_GCP_WORKLOAD_IDENTITY_PROVIDER` | GCP Workload Identity Provider 资源名 |
| `DOKOD_GCP_DESKTOP_PUBLISHER_SA` | 仅拥有发布桶写入权限的发布服务账号 |
| `DOKOD_DESKTOP_RELEASE_BUCKET` | 目标发布存储桶名称 |

## 产物与更新源

- 更新源（客户端默认轮询的地址）：`https://dokod.ai/desktop/stable/latest-mac.yml`，对应 `daemon/src/config.ts` 的 `OFFICIAL_UPDATE_FEED_URL`（构建期可通过 `DOKOD_DEFAULT_UPDATE_FEED` 覆写）。
- `scripts/publish-gcs.sh` 将构建产物上传至 `DOKOD_DESKTOP_RELEASE_BUCKET` 的 `desktop/` 前缀并校验公开下载。
- `latest-mac.yml` 里的文件名是相对的，所以 DMG / ZIP 必须与它同放在 `desktop/stable/` 下；每次发版的文件名带版本号，新旧版本不会互相覆盖。
- 正式版同时归档一份到 `desktop/v<version>/`。预览版在自己的 `desktop/v<version>/` 下只发布 `dokod-<version>-mac-arm64.dmg`。
- `latest-mac.yml` 用 `no-cache` 发布，它引用的安装包用一年不可变缓存。

## 校验一次发布

```sh
codesign --verify --deep --strict release/mac-arm64/dokod.app
spctl -a -vv -t exec release/mac-arm64/dokod.app
curl -s https://dokod.ai/desktop/stable/latest-mac.yml
```

`latest-mac.yml` 里的 `version` 应与刚发布的版本一致，`sha512` 与 CDN 上那个 ZIP 的内容对得上。
