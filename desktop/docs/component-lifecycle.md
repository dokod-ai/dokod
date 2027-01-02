# DokodDaemon 与 Computer 生命周期

正式版 Desktop 按当前登录账号自动接入这台 Mac。**Computer 统一启停，内部服务独立运行、独立恢复。** 关闭客户端不会中断已开启的服务。

## 电脑与 Agent 服务的生命周期约定

云端 Sandbox 对应整台 Mac。Mac 是否在线取决于节点通道，AgentVM 只是 Agent 服务的 Linux 运行环境。即使 VM 闲置停止，云端 Agent 仍能在这台 Mac 上读文件、执行命令，期间无需启动本机 VM。

- **首次启动客户端**。Desktop 在登录前从应用包内解包安装 Computer 组件和[独立压缩的 VM 镜像](release.md#升级执行网关与本地-agent-虚拟机镜像)，无需联网，工作台并行加载。
- **接入电脑**。共享会话同步后，Desktop 等待组件就绪，再自动登记或复用现有登记。停止或解绑后保持停用。镜像已安装、VM 正在运行、用户已安装 Agent 是三个独立状态。
- **打开客户端时预热 VM**。每次启动 Desktop，首次自动接入请求带上 `prewarm: true`。Daemon 等节点通道连通、Agent Host 就绪后，在后台调用一次 `AgentVM/Prewarm`。工作台和接入请求都不等待 VM。启动时离线可以等到首次连通，停止接入会丢弃待执行的预热。登录项单独恢复、窗口切换、后续重连和 Agent Host 重启都不会追加这次请求，预热失败也不重试。
  - 预热、任务和下述补报共用 Agent Host 的同一次 VM 启动。任务正常续期，连续空闲 10 分钟后按原规则停机。
  - VM 冷启动时，Agent Service 异步检查已安装的适配器，下载后等 Agent 空闲才切换。已运行的 VM 不会因预热重新检查。用户打开后立即发送的消息仍可能用到旧版本。
- **安装 Agent**。无论用户在哪台设备上操作，工作台都请求 Server 授权、记录并下发安装命令。Node Channel 和 Daemon 提供与直接 RPC 等价的通道。Agent Host 按需启动 VM 并代理调用，VM 内的 Agent 服务下载 Agent 包、执行安装、上报结果。
- **First setup installs the Agents this Mac already has.** When an account registers this Mac for the first time, the Daemon [looks once](../daemon/src/computer/host-agents.ts) for Codex, Claude Code, Grok Build and Antigravity, as a CLI or a desktop app, and [asks Server once](../daemon/src/computer/agent-setup.ts) to install the same Agents through the workbench's own `PUT /v1/agent-manage/installation`. The VM downloads the current signed stable Linux releases. No program, configuration or login is copied from the Mac, so the user still signs in from the workbench.
  - Detection searches the login shell's PATH, read once for Gateway as well, and the usual install locations. It reads links, code signatures, npm package names, bundle IDs and whether the program can be run. It never runs a candidate. A command name, a data directory, or an app or npm package missing its files does not count.
  - The connection never waits for setup. The requests go out as soon as the search has finished, the channel is connected and the Agent Host is ready, however long the Mac was offline after registering. They start the VM if needed. Agent downloads cannot start before the component is installed, because the VM boots from the image in it. Different Agents then download in parallel.
  - Each Agent is requested at most once, whether Server accepts, refuses or never answers. The VM forgets its installation history when it stops, so a repeated request could bring back an Agent the user has removed. An Agent the user has already installed, upgraded or removed is not requested, and the VM refuses a request while a removal is running.
  - Nothing about setup is saved. If the Daemon exits between registration and the requests, setup is skipped. The user can install any missing Agent from the workbench. Macs registered earlier, and Macs that were stopped, revoked or deleted, are never set up.
  - The workbench has no notification for an installation started elsewhere. An "Agents" page that is already open when setup starts can keep showing an Agent as not installed. Opening the page again shows and follows the installation, and clicking Install joins it.
- **停止 VM**。Agent Host 管理 VM 启停。接入偏好、登记、Workspace 和 Gateway 保持原状。Server 的电脑级 `Wake` 不触发 VM 预热。Skill 对齐通知只转给已运行的 VM，不占用活动时间或重置空闲计时。
- **补报中断的任务**。升级或 Agent Host 重启会中断 VM 里的任务，新的 Agent Host 启动时 VM 是停止的。[Daemon](../daemon/src/computer/run-recovery.ts) 在每个新 Agent Host 就绪且通道连通后，用节点凭据查询一次 `GET /v1/local-computers/{computer_id}/unsettled-runs`。还有未结算的任务时调用 `AgentVM/Prewarm`，由 VM 内的 Agent 服务按 journal 补报结束。Daemon 不新建也不重发任务。查询失败时在下次建流重查，旧版 Server 没有此接口时同样处理。VM 启动失败也在下次建流重试，每个 Agent Host 最多 3 次。断网期间 VM 可能带着未送达的汇报闲置停止，因此通道断线重连时先读 `AgentVM/Status`，VM 不在运行也不在启动时才重新查询。正常换流不检查。判定范围见 cloud 的 `docs/workspace/node-channel.md`。
- **Idle sleep during work.** The [Daemon](../daemon/src/computer/keep-awake.ts) holds one `caffeinate -i` assertion for this Mac. A `turn_activity` node frame refreshes it for five minutes during a running turn, even while the Agent is thinking or only accessing files. Periodic reports resume after reconnection. No final message is required. Independently, the gateway writes newline-delimited `{"foregroundActive":true}` or `{"foregroundActive":false}` snapshots on descriptor 3 (`foregroundFd`). Foreground work keeps the assertion until five minutes after the last command finishes or hands off to the background. Gateway exit drops only its own hold. Closing the computer releases both. Manual sleep, closing the lid and battery depletion still apply.

### 本机命令环境

启动 Computer 时，在目标 Mac 上运行一次机主的交互式登录 Shell，取 PATH 和 SSH_AUTH_SOCK 供 Gateway 使用。网关重启复用结果。探测时关闭标准输入。Shell 失败或超过 5 秒时，在 LaunchAgent 的 PATH 前加入 `/opt/homebrew/bin` 和 `/usr/local/bin`，保留 LaunchAgent 的 SSH 套接字。两条 Agent 访问 Mac 的路径都使用这个 Gateway，环境值留在目标机。

### VM 网络边界

Electron 登录与资源下载使用系统网络。Daemon 登记、建流和结果投递与 Agent Host 共用 CFNetwork 代理解析。Daemon 直连和经代理访问 HTTPS 时都保留 Node 默认信任的根证书，并追加 Node 从 Mac 系统读取的信任证书。用户只管理 Mac 的网络。AgentVM 出网必须遵循 Mac 对同一目标的系统路由、VPN、DNS 和代理策略。系统策略要求代理时，代理不可用也不能自行回退直连。应用单独配置的网络行为不作为系统基准。验收要分别检查同一目标的实际出口和代理故障时是否发生意外直连。

[Agent Host](../agent-host/README.md#网络进程)在 VM 运行期间管理网络子进程。转发故障的恢复范围只包含这个子进程。Daemon 不参与虚拟网关检查。恢复不会重放任务或命令，也不会改变 Computer 接入偏好、节点登记或 Workspace 进程。

## 安装与账号

同一个 macOS 用户共用一份组件安装。打包版 Desktop 加载正式工作台时，按当前清单检查本机版本。缺少目标版本时，运行一次 `dokod-daemon --install-computer`，从应用包的 `Contents/Resources/computer.tar.xz` 和 `Contents/Resources/agent-vm/` 解包，校验摘要和签名，镜像就绪后才公布组件目录。安装过程不联网，不读取账号，不加载 LaunchAgent，不申请磁盘权限，不启动 VM 或接入电脑。后台失败写入 `update.log`，下次启动客户端或接入电脑时再尝试。关窗和切号不影响共享安装，⌘Q 退出客户端会中断这次后台准备。

### 安装位置

用户登录项记录应用包内 Daemon 的绝对路径，更新器原地替换应用包，因此应用要位于可写且固定的位置。打包版 Desktop 启动时先[检查自己是否在只读卷上](../src/app/install-location.ts)，覆盖直接打开 DMG 和 App Translocation 两种情况。只看写入是否返回 `EROFS`，其他可写目录和仅缺少权限的目录不提示。

- 「应用程序」中没有 dokod 或版本更旧时，提示移动并重新打开，旧版移入废纸篓。需要管理员授权时由 macOS 弹窗，此时旧版直接被替换。
- 已有相同或更新的版本时，提示改为打开它，不覆盖。
- 选择「暂不」后，本次运行不安装组件，不启动或恢复 Daemon，不改动 LaunchAgent，也不启用更新器。已在运行的 Daemon 保持原样。`localWorkspace` 的方法返回 `FAILED_PRECONDITION`，工作台显示未接入。点击接入或菜单「检查更新…」时再次提示，下次启动也会提示。
- 移动失败或取消授权时，提示手动拖动，并按「暂不」继续。`update.log` 记录 `move failed`。

「电脑与 Agent」在获取本账号的初始化状态后，复用云电脑初始化卡片显示本机名称和进度。构建时按归档和压缩镜像文件的实际大小写入 `components.json`。安装时按两部分已读取的字节数合并计算百分比，复用本机镜像时只计算归档。100% 后仍要校验、安装和登记。占位不进入电脑目录，获得登记 ID 后按 ID 切换到正式卡片。失败时在卡片重试，多次点击共享同一次启动。

主应用为 `dokod.app`（`ai.dokod.mac`），本机文件操作的授权对象为 `dokod Computer.app`（`ai.dokod.mac.computer`）。组件内的 Workspace Service、Gateway 和 dokod-access 使用 Computer 的签名标识。

```text
~/Library/Application Support/ai.dokod.mac/
  auth.json                       Desktop 与 Daemon 共享的当前账号会话
  components/computer/<version>/    版本由客户端清单指定
  components/agent-vm/<version>/   已校验的共享镜像
  owners/<SHA-256(accountId)>/computer/
    agent/data.img                 当前账号的 VM 数据盘
    enabled                        1 可恢复，0 已停止或解绑，pending 首次自动登记未完成
    node.json                      Computer 节点路径、凭据和进程配置
    owner.key                      当前账号的 Tunnel Owner 身份
    runtime-<电脑 ID 哈希>/       Gateway 运行数据
```

[账号目录](../daemon/src/account.ts)只按账号 ID 隔离，工作台域名不参与计算。Desktop 通过[本机会话](../README.md#登录与退出)维护当前账号。Daemon 持有账号会话和节点凭据。Agent Host 通过私有管道获得读取启动配置所需的节点凭据，VM 只收到自己的启动配置。

### 从旧版迁移本机电脑

Desktop 登录或 macOS 登录项独立启动时，先查找当前账号的 `owners/<SHA-256(accountId)>/computer/`，再读取接入偏好。目录已存在时直接使用。否则按 `https://app.dokod.ai`（0.0.7）、`https://dokod.ai`（更早版本）的顺序查找旧目录，旧目录名是对域名来源、一个零字节和账号 ID 拼接后计算的 SHA-256。只移动第一个找到的整份 `computer/`，保留登记、接入偏好、密钥和 VM 数据盘。其他目录保持原样。

通常由新版自动迁移。也可以在 macOS 上运行[迁移脚本](../scripts/migrate-computer.sh)。默认从 `auth.json` 读取当前账号 ID，末尾可传一个或多个账号 ID。先退出旧客户端，等支持账号目录的版本安装好后再执行 `--apply`。脚本会在移动前请求后台服务退出，保留接入偏好。完成后启动新版。旧版无法读取迁移后的目录。

```bash
bash scripts/migrate-computer.sh           # 仅预览
bash scripts/migrate-computer.sh --apply   # 执行迁移
```

## 从工作台到本机服务

1. [Desktop](../src/computer/computer.ts)在共享会话同步后按账号检查接入偏好，等待后台安装结束，再核对账号和会话。按需加载用户 LaunchAgent 并启动 Daemon，经私有 Unix Socket 请求 `POST /components/computer/start`。自动请求带 `automatic: true`，切号和登出取消之前的请求。查询状态不拉起 Daemon。
2. [Computer](../daemon/src/computer/computer.ts)监听共享会话，切号时等旧账号的进程退出。Daemon 按顺序处理开启、恢复和停止，状态查询无需排队。仅接入成功后允许登录项独立恢复。首次自动登记中断后，下次打开 Desktop 可以继续。
3. Computer 复用已安装的组件，缺失时补装。Server 在登记和建流时核验会话。[运行代码](../daemon/src/computer/runtime.ts)为一次接入建立一条节点通道，按完整 RPC 服务名将调用送到对应进程。方法名和请求原样转发，截止时间按剩余时长换算为本机时间，调用编号和返回路由留在通道内。
4. [进程管理](../daemon/src/service-process.ts)分别启动和等待每个子进程。异常退出后从 1 秒退避到最多 30 秒，就绪后重置。正在执行的 RPC 随所属进程结束，Daemon 不重放请求。
5. 停止、登出、切号或升级时，Daemon 中止节点通道并通知四个子进程并行退出。Gateway 自行清理 Shadow Home 的 NFS 挂载，清理期间无需保持 Tunnel Owner 在线。Daemon 等四个进程都退出后再删除本次运行的套接字目录。Computer 停止后 Daemon 退出。

Daemon 从已认证的 Node Channel 首帧和心跳读取 `server_unix_ms`，用单调时钟推算服务器当前时间，判断 RPC 和结果回传是否超时。延迟的心跳不会让时间倒退。Daemon 通过 Gateway 的标准输入同步时间，Gateway 启动和重启时也会收到最新值，用于校验执行凭据的生效和过期时间。校时只在本次接入的内存中生效，不修改 Mac 系统时间。首次收到样本前沿用本机时间，兼容旧版 Server。

## 四个子进程

```text
launchd
└── DokodDaemon（内置一条 Node Channel）
    ├── Workspace Service
    ├── Agent Host
    │   ├── AgentVM（按需运行 Agent Service）
    │   └── dokod-agent-host network（随 VM 启停）
    ├── Command Gateway
    └── Tunnel Owner（tunnel-native）
```

每次运行创建独立的私有临时目录（`0700`），容纳三个 Unix socket。两个 [RPC 服务](../daemon/src/computer/rpc.ts)通过各自的 socket 提供 Connect 接口。Daemon 用 `Describe` 确认 Workspace Service 就绪，用 `AgentVM/Status` 确认 Agent Host 就绪。第三个 socket 由 [Tunnel Owner](../daemon/src/computer/tunnel.ts) 提供，调用方各自维护控制连接，断开时只撤销该连接的转发目标。

| 进程 | 负责的工作 | 单独重启的影响 |
| --- | --- | --- |
| Workspace Service | 文件、Git、Worktree、受管 CLI、发布预览和项目代理端口、向网关转交账号环境变量 | 在途工作区 RPC 失败，Gateway 及已有命令连接保留 |
| Agent Host | 为 Agent 服务代理 RPC，管理 VM 的启动、网络和停止 | 工作区仍可使用 |
| [Command Gateway](../daemon/src/computer/gateway.ts) | 通过 dokod-access 启动，监听系统分配的回环端口，执行命令并清理挂载 | 运行中的命令可能中断。Daemon 读取新进程报告的地址并重新登记，文件和 Git 仍可用 |
| Tunnel Owner | Computer 启用期间常驻，按访问请求建立直连或经中继传输 | 经过它的数据流中断。Daemon 恢复 Gateway 映射，仍运行的 Workspace Service 自行恢复预览和代理声明 |

Daemon 通过标准输入将节点凭据交给 Workspace Service。服务在私有临时目录的 `bin` 下提供 `gh`、`feishu-cli` 和 `lark-cli` 启动器。Gateway 把该目录放在 Agent 命令初始 `PATH` 的首位。直接调用和脚本调用都按执行时的 `PATH` 查找程序。

即使用户没有配置登录脚本，macOS 的登录 Bash 也会通过 `/etc/profile` 运行 `path_helper`，将 `/etc/paths` 和 `/etc/paths.d` 列出的目录排到前面。例如，Codex 用 `bash -lc` 时可能先找到 `/usr/local/bin/gh`，而 Claude Code 的外部工作区 Bash 工具用 `bash -c`，通常仍会找到启动器。同一台 Mac 上，两个 Agent 因此可能使用不同账号。本机命令直接使用本机环境，即使 dokod 已连接，也可能提示未登录。

通过启动器执行时，`gh auth git-credential` 直接调用 Mac 本机的 `gh`，让普通 Git 沿用本机账号。其他 `gh` 调用由服务使用节点凭据向 Server 查询机主的 GitHub 连接。明确未连接时沿用 Mac 的安装和登录态，凭据读取或授权失败时直接报错。受管 `gh` 发起的 GitHub HTTPS 操作通过绝对路径调用自己的凭据助手。飞书和 Lark 共用同一份官方 CLI，按次获取对应品牌的访问令牌。机主终端和 Git 配置保持不变。

Gateway 的地址只向 Owner 登记。访问者需要 Server 的开流授权，Gateway 另行校验执行凭据。注册映射不会生成公开 URL。网页预览与项目代理由 Server 调用 Workspace Service 的 RPC 发布，数据流不经过 Node Channel。

每次开启 Computer 时，Daemon 等网关首次确认账号变量后，才向 Agent Host 提供转发端口，并向 Owner 登记网关地址。首次更新失败时保持关闭，下次建流或保存时可再次同步。

网关开始监听或节点通道断线重连时，Daemon 经节点汇报接口发送 `gateway_listening: true`。首次同步成功后，通道断线保留两个命令入口。网关单独重启时读取本地副本，立即恢复转发和登记。后台同步完成前，新命令可能读到旧值。尚未确认的同步在下一次建流时再次汇报，已确认的正常换流无需重复汇报。

Server 在收到汇报或账号变量保存时调用 `ApplyEnvironmentVariables`。Daemon 在该调用的截止时间内等待 Workspace Service 和 Command Gateway 就绪，将截止时间换算成本机时间，再通过私有 socket 的 `Dokod-Gateway-Port` 请求头提供当前回环端口。网关确认全量替换后，新命令使用更新后的变量。空集合清除全部账号变量。

变量只保存在网关按账号和电脑隔离的状态目录中（`room-env/config.json`，明文，0600），停止或退出后保留，网关重启时读取。Daemon 不把变量写入登记信息或命令参数，也不修改登录 shell 配置。

仅 Owner 重启时，调用方依靠内存中的有效声明恢复转发，原有授权的有效期不变。Workspace Service 或整个 Computer 重启后，本机没有这些声明。工作区服务重启后，网页预览随下一次节点通道建流恢复。项目代理需要用户重新发布端口，使用新的代理 ID 更新引用它的浏览器规则。

### 内存压力试点

默认关闭。机主可在单台 Mac 上选择加入，让 Gateway 在系统内存严重不足时处理断线后遗留的命令。
把模式写入 `~/Library/Application Support/ai.dokod.mac/memory-pressure`，对这台 Mac 上的所有账号生效。

| 文件内容 | 行为 |
| --- | --- |
| 文件不存在或 `off` | 不监听内存压力 |
| `observe` | 只记录会停止哪一条命令 |
| `enforce` | 每次严重不足期间至多停止一条命令。断线超过 5 分钟的构建也可能被中断，须先评审观察记录再启用 |

其他内容按关闭处理，并在日志中提示。[Daemon](../daemon/src/computer/gateway.ts) 在每次启动 Gateway 时读取一次，同时给出时限：严重不足持续 10 秒后才判断，命令断线至少 5 分钟才入选。前台命令和启动它的 shell 已退出的后台服务不会入选。

修改后需停止并重新接入这台电脑才生效，正在运行的命令会中断。日志出现 `command_gateway.memory_pressure.started` 且 `mode` 相符，才说明已生效。不支持此功能的 Gateway 会忽略该设置，也没有这条记录。停用时删除文件并重新接入。字段说明见[本地日志](network-diagnostics.md#内存压力试点)。

## 完全磁盘访问权限

初始化只涉及网络权限。登记、建流、恢复、执行普通任务均不检查或要求完全磁盘访问。访问受保护目录时，macOS 根据负责进程、目录和已有授权决定是否允许、提示或直接拒绝。

接入后，工作台在展示本机卡片或重新获得焦点时，通过 Desktop 调用已安装版本的 `dokod-access check`。检查失败不会影响上线，也不会自动弹出授权窗口。

- 只有当前账号本机登记 ID 对应的卡片在确认未授权时显示入口。点击后 Desktop 在系统设置旁展示[本机引导窗](../src/computer/disk-access-window.ts)，可拖动已安装的 `dokod Computer.app` 或在访达中定位。
- 引导窗每秒检查一次授权。检测到授权后自动关窗并隐藏入口，无需再次登记或重启后台服务。
- 选择稍后、按 Esc、停止、切号、关闭主窗口或确认升级都会结束引导，不改变接入偏好。

## 接入偏好、连接和服务状态

| 观察项 | 含义 |
| --- | --- |
| `desired` | 该账号是否已允许登录项恢复 Computer |
| `registration.saved` | 当前账号在这台 Mac 上是否已有 Computer 登记 |
| `channel` | 节点通道是否连通 |
| `services.workspace`、`services.agent` | 分别表示 Workspace Service 和 Agent Host 是否可响应。后者在 VM 停止时仍可为真 |
| `gateway` | Gateway 已报告本机监听地址 |
| `remoteExecutionAvailable` | 通道已连接，本次 Computer 首次同步已成功，Owner 已通过联机检查且已登记 Gateway 地址。它不探测每条远端连接 |

完成登记后，服务暂时无法启动不会清除接入偏好。即使两个服务都未就绪，也不能把它们标为可用。未安装、安装失败或首次登记失败不会启用登录项恢复。

## Computer 的节点通道

[Computer](../daemon/src/computer/computer.ts) 在确认登录后，按当前账号获取节点在本站的路径和凭据。[运行代码](../daemon/src/computer/runtime.ts) 同时启动通道和服务进程。Workspace Service 和 VM 内的 Agent Service 都不接收节点凭据。建流不等待子进程就绪。

| 事件 | Computer 的行为 |
| --- | --- |
| 服务启动慢、崩溃或 Gateway 暂不可用 | 保持通道在线。发给未就绪服务的调用返回忙，另一个服务继续处理请求。Agent Host 重新就绪后检查一次未结算的任务 |
| 收到心跳、连接轮换或网络中断 | [通道](../daemon/src/node-channel.ts)自行监测超时和重连，服务进程继续运行。断线重连且 VM 已停止时再检查一次未结算的任务。轮换前已发出的调用按原路返回，不重放 |
| 用户停止、退出登录或切号 | 关闭通道，停止四个子进程。保留登记，只有主动停止会记录停用状态 |
| 建流时应用低于最低版本（`DESKTOP_UPGRADE_REQUIRED`） | 停止四个子进程，`channel` 为 `disconnected`，保留登记和接入偏好。Daemon 继续运行，每分钟[询问](../daemon/src/admission.ts)一次 Server 是否重新接纳，询问不带登录态、不建流，接纳后自动恢复。其他明确拒绝按原有方式处理 |
| 建流时确认本账号电脑已删除（`COMPUTER_DELETED`） | 停止四个子进程，清理该账号 VM 数据盘（含安装和登录）、Owner 密钥和登记。保存停用标记，保留 Mac 工作区文件与共享安装 |

已经接收的 RPC 可能在连接关闭后才完成。在原调用截止时间内，Daemon 用原节点凭据、调用编号和返回路由投递结果。单次尝试最多 10 秒，只有临时投递故障才退避重试。切换账号不会改用新账号的连接或登录态。结果投递失败时不重放调用。`NOT_FOUND` 仅表示无人等待，可能是已接收、超时或服务重启。

### 与 Server 的对接范围

同一台 Mac 的每个 dokod 账号使用自己的 [Computer 登记](../daemon/src/computer/entry.ts)。首次接入时，Daemon 执行以下步骤。

1. 在该账号的私有目录生成 Tunnel Owner 的 Ed25519 密钥，先将 32 字节种子保存为 `owner.key`。只把公钥的十六进制表示放入请求路径。
2. 用当前账号会话请求 `PUT /v1/local-computers/owners/{owner}`，上报主机名和相对 `/Users` 的 macOS 账号主目录。Server 同时登记网络 Owner 和本地电脑。Gateway 用 `signingDocument` 验证命令执行凭据，Owner 用 `relayKeys` 验证开流授权。
3. 创建 Server 返回的默认工作目录（当前为 `~/dokod`），再原子写入 `node.json`，包含本站节点路径、节点凭据和运行配置。登记返回的 `computerId` 用于节点通道、Workspace Service 的 `--computer-id` 和 Gateway 的 `workspaceId`、`authorityId`。两个文件权限均为 `0600`。工作台可读取登记状态与当前电脑 ID，用于判断能否在本机附着登录终端。只有客户端主进程能取得 Agent Host 的本地套接字路径。
4. 建立节点通道并启动四个进程。首次自动登记期间将接入状态记为 `pending`。下次重试复用同一把 Owner 密钥重试，Server 保留电脑 ID 并换发凭据。已完成登记的重启、重新登录和手动停止后再开启都直接使用本地登记。登录项独立恢复不发起新登记。

停用时，Desktop 在启动和登录同步时对当前账号已登记的 ID 查询一次 `GET /v1/computer/{computer_id}`，不建流、不启动服务。仅当 Server 明确返回 `COMPUTER_DELETED` 且账号与登记仍有效，才清理该登记的私有数据。断网、删除中、列表缺项、查不到或拒绝访问均保留数据。手动开启、换号和退出登录会取消未完成的检查。

运行中收到 `revoked` 后重新建流确认，Daemon 等各服务退出后清理。用户手动开启时，首次连接成功前遇到短暂断网，仍可在本次启动时限内替换已确认删除的旧登记，至多一次。替换成功保留开启偏好，登记失败记录停用状态。自动恢复、启动时限已过或已经连接成功后，收到删除均不重新登记。凭据失效或电脑 ID 不符时需手动重新登记，保留数据盘和 Owner。登录失效、断网和快照不完整均保留登记和接入偏好。中继地址、签发方、隧道或服务名变化时只重启 Owner，Gateway 重新声明地址，两个 RPC 服务继续运行。

### 建流时同步配置

[节点通道](../daemon/src/node-channel.ts)每次建流都把首帧的 `configuration` 交给 Computer。Server 的流最长持续 55 秒。正常联网时，切换网络或单独重启 Workspace Service 后，下一条流就能带来最新配置。断网期间要等重新连上 Server。

- **验签公钥**　[Computer](../daemon/src/computer/entry.ts) 支持在原进程更新两组公钥。Gateway 轮询读取原子替换的 `signing.json`，Owner 在父进程管道接收 `keys`。无需重启进程。更新后的公钥随原有节点凭据保存在本账号的 `node.json`，下次启动继续使用。
- **直连地址**　[Owner](../daemon/src/computer/tunnel.ts) 首次联机时返回地址，每次建流再通过 `address` 获取当前地址。Daemon 用节点凭据 POST 到 `/v1/local-computers/{computer_id}/report`。与上次成功上报的集合相同时跳过，有地址变为空时发送空列表撤回。失败不影响中继，下次建流再检查。
- **网页预览**　[Workspace 对接代码](../daemon/src/computer/workspace.ts) 将 `preview` 原样交给 Go 的 `ApplyPreviewPorts`。空声明清除现有预览，不改变项目代理。启动时先等 Workspace 和 Owner 就绪，期间更新的实时预览请求会取代待处理的快照。恢复失败等下一条流。预览声明不写入本机登记。

[本机测试](../daemon/tests/computer.test.mjs)用回环 HTTP Server 验证节点通道，使用独立测试进程逐一强制退出并核对所有 PID、Gateway 的登记地址和通道连接数。另外单独接入固定版本的 Go Workspace Service 和 tunnel-native，验证真实 RPC 与中继不可达场景。

## 账号与进程

| 用户操作 | 该账号的接入偏好 | DokodDaemon 与 Computer |
| --- | --- | --- |
| 首次登录这台 Mac | 自动接入 | 等待安装就绪后登记，允许登录项恢复 |
| 从「添加电脑 → 本地电脑」重新接入 | 成功后允许恢复 | 复用可用的已有登记 |
| 关闭窗口或按 ⌘Q 退出客户端 | 不变 | 已运行的服务继续运行，不弹窗 |
| 调用 `stop()` | 停用 | 停止全部子进程，保留安装和登记 |
| 退出登录 | 不变 | 设备离线，Daemon 退出，保留登记 |
| 在 Desktop 重新登录 | 保留上次选择 | 已启用的自动恢复，已停用的保持停止 |

设置页不再提供开关。旧版停止会移除 `enabled`，解绑后可能只剩目录。升级后遇到已有目录但无标记时按停用处理，避免代替机主重新接入。Desktop 关闭时，单独写入登录态不会启动 Daemon。

Desktop 根据[本机状态模块](../daemon/src/account.ts)区分首次接入、可恢复和已停用。新 Daemon 进程按已保存的偏好自行恢复。Desktop 的启动请求可以复用正在恢复的进程。更新失败后的 `POST /resume` 仅恢复已启用的电脑。

Daemon 监听上述 `auth.json`，并每 5 秒复查一次，避免 macOS 偶尔漏报文件变化。登出成功表示共享会话已撤销并从本机清除，设备下线可能稍晚。撤销时遇到网络错误会保留本机会话供重试。切号时先清理旧账号的所有进程，再为当前账号恢复。

[Desktop](../src/computer/launch-agent.ts) 直接复用同版本且正在应答的 Daemon。需要启动时，使用 `~/Library/LaunchAgents/ai.dokod.mac.daemon.plist`。其中 `AssociatedBundleIdentifiers` 关联 `ai.dokod.mac`，`ProgramArguments` 指向当前应用的 `Contents/Helpers/dokod-daemon`。已有相同用户配置时先执行不带 `-k` 的 `kickstart`，缺少任务才加载文件。应用移动后，等旧任务退出再更新路径。不会执行 `launchctl enable`。

**从 0.0.28～0.0.30 升级。** 这些版本可能已将包内同名 LaunchAgent 登记到系统，macOS 会在以后登录时继续加载它。仅卸载当前会话的任务无法取消登记。[Apple 要求](https://developer.apple.com/documentation/servicemanagement/smappservice/agent%28plistname%3A%29)调用应用的包内保留对应 plist，因此继续打包这份文件和只支持查询、注销的原生模块。Desktop 不再调用 `register()`。

- 旧版成功登记后会移除用户 plist，也可能在移除前留下 `~/Library/Caches/ai.dokod.mac/login-item-version`。需要加载用户任务时，若用户 plist 缺失或仍有该标记，且包内服务状态为 `enabled`，先[注销](https://developer.apple.com/documentation/servicemanagement/smappservice/unregister%28%29)并等待同名任务释放。仅凭 `enabled` 无法区分同名的用户任务。写好用户 plist 后移除旧标记。
- 未登记、找不到登记或注销时登记已不存在，继续加载用户任务。需要用户批准时停止并提示到系统设置处理。其他注销错误直接上报，保留旧配置。注销可能终止进程，因此不会为了清理而中断健康的同版本 Daemon。
- 真机验收时分别检查全新安装、旧用户 plist 和已登记包内服务的升级。用 `launchctl print gui/$(id -u)/ai.dokod.mac.daemon` 核对来源路径，在下一次 macOS 登录后再检查一次。带任务退出并重开 Desktop 时，同版本 Daemon 的 PID 应保持不变。

macOS 在用户登录时通过 LaunchAgent 启动 Daemon，在进程异常退出后重启。Daemon 读取当前 dokod 账号的接入偏好。Computer 无需恢复时，进程空闲 15 秒后退出，LaunchAgent 保留供下次开启。收到通道撤销通知后先重新建流，按 Server 确认的状态处理。

## 离线与解绑

离线期间，电脑 ID 和关联会话都保留，发往该工作区的任务无法执行。
恢复上线后仍使用原工作区。只有用户明确移除设备时才解除登记。
账号会话的服务端撤销与工作区解绑是两个独立操作。

## 换账号验收

以下步骤要求两个账号都能完成 Computer 登记。

1. A 接入本地电脑，记下电脑 ID。A 登出后，该工作区显示离线，Daemon 退出。
2. B 首次登录，复用已安装的组件，自动获得独立的电脑 ID。A 的工作区保持离线。
3. B 解绑并等后台确认后登出。A 再次登录，原工作区自动上线，ID 不变。
4. A 登出，B 再次登录。B 保持停用，只有从「添加电脑 → 本地电脑」主动接入才重新登记。

## 客户端升级

内置更新器以 Desktop、Daemon 和当前 macOS 用户已安装的 Computer 作为一次升级的整体。未登录、切换账号或者手动停止都不会改变这个范围。更新器等待当前客户端的后台安装结束。升级准备只覆盖已安装的组件，版本相同的组件复用本机文件。

正式生产包启动 30 秒后检查 stable，此后每小时检查。窗口获得焦点时和电脑唤醒 30 秒后也会补查，距上次成功检查不足 5 分钟则跳过。预览包默认不检查。这些检查只读取清单，失败不弹窗。

点击下载时先重新检查，再直接下载最新版本，悬浮提示和重启确认框随之显示该版本。检查失败时进入 error，可重试。下载、准备和安装期间不检查。已有待重启版本时继续检查，发现新版本后回到 available，不再安装旧包。点击重启不重新检查，只安装入口显示的版本。

由 cloud 工作台提供侧栏按钮，先上线兼容旧客户端的页面，再发布 Desktop。网页和旧客户端缺少 `window.dokodDesktop?.updater` 时隐藏入口。新客户端配旧页面不会自行下载。工作台先用 `onStateChange(listener)` 订阅并保留退订函数，再调用 `getState()` 读取快照，期间收到事件以事件为准。状态为 `{ status, version?, percent? }`，版本指目标 Desktop。仅在用户操作时调用 `download()` 或 `restart()`。`check()` 立即检查一次，结果经状态事件返回，不下载。更新弹窗打开时调用它，旧客户端没有这个方法，仍按上面的时间自动检查。

| status | 左下角入口 |
| --- | --- |
| idle | 隐藏 |
| available / error | 悬浮显示目标版本，点击下载或重试 |
| downloading | 环形进度，percent 为 0–100 |
| preparing / installing | 准备或切换中，不接受重复操作 |
| ready | 点击再次请求原生重启确认 |

### 低于最低版本

Server 可以设最低版本，是否接纳只由 Server 决定，客户端只报版本。窗口、主进程和内置浏览器访问 dokod 时在 User-Agent 末尾带 `dokod-desktop/<Desktop 版本>`，Daemon 在建流参数 `release` 中上报。内置浏览器访问其他网站时不带，有的网站会拒绝陌生的名称。

- 工作台被拒绝后在当前画面上显示关不掉的更新弹窗，使用同一个更新器。预览包和直接从磁盘映像运行的应用不检查更新，弹窗提供安装包下载。
- 主进程的[共享登录](../src/app/auth/desktop-auth.ts)启动后和之后每 60 秒询问一次。被拒绝期间不向本机功能提供登录态，效果与退出登录相同：不登记电脑，关闭「导入登录」窗口，不上传。共享会话文件保留，重新接纳后自动恢复。没有得到明确答复时维持原状，启动时按已接纳处理。

### 更新步骤

1. [更新器](../src/app/updater/updater.ts)收到新版本 ZIP 后，解包并校验应用和 Daemon 的签名。运行新包的 `dokod-daemon --prepare-update`。这个一次性进程只准备安装文件，不接管控制套接字，不读取账号或登记设备。
2. 新包按自己的 `components.json` 选取版本，并从自己的 `Contents/Resources` 安装。组件先验证 SHA-256，再解压到临时目录并校验程序签名，完成后才移到对应版本目录。旧进程一直使用旧清单。任一准备步骤失败，保留旧版继续运行。下载或准备失败时，更新器把时间、阶段、错误域（仅系统更新错误）和错误码写入 `~/Library/Logs/dokod/update.log`，入口允许重试。
3. 全部准备成功后才提示重启。选择稍后会清理解包目录，保留缓存 ZIP 和本次运行的重启入口。再次确认后重新解包验签。普通退出不安装。用户确认时，Desktop 暂停新的启动请求，等待当前客户端和先前客户端已交给 Daemon 的启动都结束，再检查一次安装范围，涵盖提示期间首次安装的组件。使用 Electron 的 `original-fs` 清理本次创建的临时目录，避免把 app.asar 当作目录。
4. 通过 `POST /exit` 让旧 Daemon 等待组件退出，然后调用 Electron 更新器切换应用。确认后再次准备失败、关停失败或原应用仍运行时收到原生更新错误，Desktop 解除启动限制、按当前账号尝试恢复并允许手动重试。若退出请求超时且 `GET /status` 仍返回 `exiting: true`，先等旧进程退出再启动，避免把恢复请求交给正在退出的进程。操作系统接手替换应用后的恢复由原生更新器负责。
5. 新版按正常登录流程启动。已停止的组件仍停止。新版 Daemon 在本机目标版本就绪后清理较旧的版本目录，保留尚未切换的后续版本。未运行后台服务时，由启动时的一次性安装进程完成清理。

上述准备流程适用于应用内更新。手动替换应用包会绕过更新器。Desktop 启动时按当前应用清单安装目标版本，Daemon 在开启或恢复时补齐缺失的组件。

旧 Daemon 关闭控制套接字后，macOS 可能仍在等待旧进程退出，这时启动请求可能不会拉起新进程。Desktop 在 60 秒连接期限内检查服务状态。套接字仍不可用时，每隔至少 1 秒再次请求启动，不强制重启已有进程。目标版本的 Daemon 响应且未在退出时，才继续接入。

安装文件都在应用包内，安装失败（例如磁盘空间不足、摘要或签名错误）直接返回，不自动重试。停止、登出和进程退出都会中断安装。用户可在卡片重试，下次启动客户端也会再次安装。
版本生成规则见[发布说明](release.md#版本如何确定)。
