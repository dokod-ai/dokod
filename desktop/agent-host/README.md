# dokod-agent-host

`dokod-agent-host` 是随 Computer 签名的 Mac 进程。它用 Apple Virtualization.framework 启动 Linux arm64 VM。Agent 服务运行在 VM 里，Workspace 和执行网关仍在 Mac。Daemon 在 Computer 上线时启动宿主。宿主通过私有 Unix Socket 接收 RPC，收到执行命令或预热请求时才读取 agent-boot、启动 VM。状态查询、取消和登录终端附着都不会拉起 VM。

## 网络进程

每次启动 VM，宿主保留 VZ 网卡和一对 Unix 数据报套接字，将网络端通过文件描述符 3 交给同一可执行文件的 `network` 子进程。子进程运行 gvisor-tap-vsock。VM 停止时宿主回收子进程，宿主意外退出时子进程通过 stdin 的 EOF 退出。网络栈的后台任务随进程一起释放。

子进程退出或 guest 经 vsock 报告 `network-stalled` 时，宿主等待旧进程退出，再把同一网络端交给新进程。每秒最多启动一次。网卡和正在运行的 VM 保留，已有的公网连接可能中断。新连接能成功不代表旧请求已经结束。

网络子进程每 2 秒读取一次 macOS 主网络、系统代理配置和上次唤醒时间。比较 IPv4、IPv6 主接口和路由器，以及主 IPv4 服务的网络签名和地址。暂时没有主路由时只记下断网，恢复后即使地址相同也刷新。采样之间如果断开又接回且各项完全相同，采样无法识别这次变化。

主网络切换、代理配置变化、断网恢复或检测到唤醒且采样间隔超过 5 秒时，子进程退出并由宿主替换，释放旧 TCP 转发和 UDP 映射。每次替换后，宿主通过 vsock 发送校时和网络变化通知。guest 结束虚拟网卡上的旧 TCP 连接，让挂起的请求及时失败。上报由 Agent 服务原有队列续发，模型请求可能中断。控制连接、本机 Workspace 回环连接和 VM 保留。

虚拟网关检查只覆盖 VM 到网络子进程的数据通道。Mac 断网或上游请求失败不会直接触发替换。系统策略和验收要求见[网络边界](../docs/component-lifecycle.md#vm-网络边界)。

### 系统代理与信任

VM 的固定网卡通过 gvisor-tap-vsock 的虚拟交换机出网。虚拟网关 `192.168.127.1` 只监听 DNS（53）、HTTP 代理（3128）和健康检查（17836）。域名的 A、AAAA 查询交给 Mac 解析，直连套接字使用 Mac 的系统路由和 VPN。网关不映射 Mac 回环，本机 Workspace 继续走 vsock。

- 认代理环境变量的应用经 3128 发送 HTTP 或 CONNECT。网络进程按目标 URL 调用 CFNetwork，按顺序尝试系统给出的可用代理。仅当 TCP 建连失败且请求尚未发出时，才按系统顺序尝试下一项。PAC 明确给出的 `DIRECT` 可以位于任意位置。HTTP 保留路径，HTTPS 只提供目标主机和端口。PAC 无法加载或执行、需要认证、回包丢失时直接报错。未声明直连时，代理全部不可达也不会直连。Mac 上已处理认证的本地代理仍可使用。
- 全局、各网络接口和补充规则均未启用代理时，忽略环境变量的应用直接使用普通 TCP 和 UDP 路径，包含 HTTP/3。读取系统配置失败时仍走代理解析。
- 忽略环境变量的应用在系统配置了代理时，TCP 80、443 通过 HTTP 请求行或 TLS ClientHello 识别。HTTPS 依据 SNI 选路，应用与对端完成 TLS。没有 ALPN 的 TLS 按 HTTPS 处理。UDP 443 不旁路代理，支持回退的 HTTP 客户端可改用 TCP。其他端口上的 HTTP 需要应用使用显式代理。
- 普通 TCP 不套用 HTTP 代理。80、443 上识别出的 SSH、二进制流量和只声明非 HTTP 协议的 TLS 保留目的 IP。透明识别需要客户端先发送内容。以可打印字符开头的明文流需要完整首行，服务器先发数据的协议不在覆盖范围内。

每次冷启动通过 `ca_pem` 追加用户或管理员明确授权的 TLS 根 CA 公共证书。保留镜像系统 CA，不导出私钥、单个站点证书、应用限定或域名限定的信任例外。Mac 的信任设置变化在下次冷启动生效。

## 本机验证

在 Apple Silicon Mac 上运行。先在本机准备测试用 Boot JSON（参见 `contract/agentvm/v1/agent_vm.proto` 及 `main_darwin.go` 中的启动配置定义），通过 stdin 输入。启动配置不会写入 Mac 文件或命令行。请勿使用线上凭据。

```sh
cd agent-host
go test ./...
go build -o ../dist/dokod-agent-host .
codesign -f -s - --options runtime --entitlements virtualization.entitlements ../dist/dokod-agent-host
```

使用已解压的可信目录时，运行 `dokod-agent-host start --image <dir> --data <account-dir>/data.img`。镜像准备是独立步骤，先运行 `dokod-agent-host prepare --image <dir> --source <压缩层的 URL 或绝对目录> --sha256 <manifest.json 的固定摘要>`。客户端提供预先固定的摘要。下载会核对清单、压缩层和解压结果，全部通过后再公开整个目录。每个版本使用单独的目录。

数据盘首次创建为 64 GiB 稀疏文件，按账号分开保存。每次启动克隆一份可写根盘，两个目录需位于同一个支持 clonefile 的卷上。控制台日志在数据盘旁边的 `console.log`。宿主收到 guest 的就绪通知后输出 `ready` 和启动耗时（不含下载）。按 Ctrl+C 或发送 SIGTERM 会通过 VZ 请求关机。宿主以 VZ 的停止事件确认关机，之后删除本次根盘。

客户端使用 `serve --socket <path> --image <dir> --data <account-dir>/data.img`。节点凭据只从 Daemon 的 stdin 管道传入。工作台经 Server 发起登录，只有目标 Mac 上的客户端能通过宿主附着 VM 内这次登录的终端。关闭终端只断开交互。

Daemon 在首次配置中发送 `gatewayPort`，网关退出或重启时经同一条 stdin 发送新的端口，0 表示未就绪。每个从 VM 连到 vsock 17833 的连接只转发到 Mac 上当前的 `127.0.0.1:<gatewayPort>`。网关退出时断开的连接由运行时重连，VM 不跟着重启。VM 内的 17833 只用于本机 Workspace。启动时若传入 `--tunnel <path>`，宿主同时监听 vsock 17837 并在启动 `config` 中下发 `host_dial: true`，为 VM 访问其他本地电脑提供宿主侧 `tunnel-native` Dial，绕开 VM 用户态 UDP NAT。

## 启动与闲置

每次创建 VM 时，Agent Host 根据 Mac 的可用逻辑 CPU 数和物理内存选择固定规格，运行期间保持不变。

| Mac 物理内存 | Mac 逻辑 CPU | VM 规格 |
| --- | --- | --- |
| 8 GiB 至不足 16 GiB | 4 核及以上 | 4 核、4 GiB |
| 至少 16 GiB | 4 至 15 核 | 4 核、8 GiB |
| 至少 16 GiB | 16 核及以上 | 8 核、8 GiB |

内存规格是上限，macOS 在 VM 用到时才分配。VM 用过的内存在关机后才归还，运行中不归还。

不足 4 核或 8 GiB 的宿主机沿用 [Lima 的默认配置](https://github.com/lima-vm/lima/blob/master/templates/default.yaml)，最多使用 4 核和 4 GiB，且不超过可用核数和物理内存的一半。

并发执行共用一次冷启动，各自的请求超时只结束自己的等待。停止过程中到达的执行请求等待关机完成，再在剩余时间内启动。删除会话只清理已运行的环境，空闲压缩和 fork 问答（`AnswerInFork`）也只在 VM 运行时进行。

宿主每 15 秒询问 guest。连续空闲 10 分钟后停 VM。任务、安装、交互登录、在途 RPC 和正在转发的工作区写入会阻止停机。查询失败按忙碌处理，漏报会中断空闲计时。fork 问答是后台工作，不重置空闲计时，也不阻止停机。空闲压缩算活动，会重新计时。这 10 分钟与未读总结、空闲压缩的先后有关，修改前请核对服务端空闲时间线约定。只关闭 VM 不会让 Mac 离线。

冷启动通过 vsock 完成 Agent VM 握手。就绪后，管理读写失败或活动查询到下一轮仍未收到回复时，宿主关闭这条连接，在同一台 VM 上重新连接 guest 的 vsock 17835。重试从 100 毫秒起翻倍，最多间隔 10 秒。重连后立即查询活动，不重新发启动配置或执行用户请求。管理连接长期不可用时，宿主无法确认空闲，仍允许显式关机。

宿主请求 VZ 关机后最多等待 10 秒。如果请求未被接受，或等待 5 秒仍未停止，有管理连接时再发一次 guest 关机请求。VM 意外停止或进入错误状态会结束本次运行。

启动前清理本账号上次异常退出残留的临时根盘。每个镜像记下引用它的 Computer 版本，已安装的正式版只清理引用全部过期的镜像，保留未知和已暂存的新版本。
