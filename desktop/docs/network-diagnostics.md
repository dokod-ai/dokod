# 读懂 Computer 本地网络日志

在 Mac 的 `~/Library/Logs/dokod/` 中按 `daemon.log.1`、`daemon.log` 的顺序读。日志目录 0700，文件 0600，每份上限 5 MiB，较忙的 Mac 约能留一天多。Daemon 启动时写 `daemon: started <版本>`，换新文件时在开头写 `daemon: continued <版本>`。升级前的历史行可能含旧版字段，分享前需检查。daemon 不上传日志，只向 dokod 上报[三件事](#上报给-dokod-的事实)的耗时、原因和内存占用。

每行开头是写入队列时的 UTC，`network: ` 后是 JSON。按随机的 `run` 和递增 `seq` 排序，`mono_ms` 来自进程单调时钟。跨进程、跨睡眠不要直接相减，结合 UTC、sleep/wake 和 gateway、Agent Host 的原始事件时间 `time`（已转为 UTC）判断。进程内随机密钥生成的短别名只用于本地等值关联，无法拿去直接查服务端。

## 看一次故障

以下是假数据，省略了重复字段。控制通道 1.4 秒后拿到了可用快照，gateway 的会话另过一段时间才重建。工作区本地探针一直就绪。

```jsonl
{"event":"before","run":"r1","seq":7,"incident":"i1","mono_ms":30000,"trigger":"control","host":"dual","power":"unknown","workspace":true}
{"event":"closed","generation":1,"incident":"i1","reason":"idle","heartbeat_age_ms":22005,"retry_ms":470}
{"event":"probe","incident":"i1","target":"entry","route":"http_proxy","phase":"proxy","reason":"proxy_rejected","proxy_status":407,"tls_ms":"unknown"}
{"event":"probe","incident":"i1","target":"comparison","route":"direct","status":200}
{"event":"connected","incident":"i1","generation":2,"reconnect_ms":1400,"workspace":true,"session":false}
{"event":"after","incident":"i1","control":"connected","session":false}
{"event":"service","incident":"i1","name":"session","ready":true,"down_ms":46000}
```

| 问题 | 证据及局限 |
| --- | --- |
| 宿主路径变了吗 | `interface`、`route`、`proxy` 来自 SystemConfiguration 的接口、全局 IPv4/IPv6 和代理键通知。`host` 表示主接口地址族，`none` 表示未观察到主接口。通知可能合并，也可能在同一地址族下重复。不能推出公网可达性。`route`、`proxy` 还会让连接池里的空闲连接退役，在途请求跑完再关。`interface` 不会，它也报 Agent VM 网桥和 VPN 的变化。 |
| 休眠还是停顿 | `sleep`、`wake` 来自 NSWorkspace，`power` 是最后一次通知。2 秒定时器晚到至少 1 秒产生 `loop_delay`，可能包含调度、睡眠、系统负载影响。监视器不可用时标为 unknown。`keep_awake` 的 `held` 记录 Daemon 何时开始和解除[防空闲睡眠](component-lifecycle.md#电脑与-agent-服务的生命周期约定)，持有期间的 `sleep` 多为合盖或手动睡眠。 |
| 实际请求走哪条路 | `registration` 和控制流的 `path` 对应真实 PUT / GET。记录 PAC 选择耗时、候选尝试次数、最后一条路线及阶段、状态码。DNS/TCP 是到第一跳，使用代理时无法观察代理侧目标 DNS。HTTP CONNECT 单列 `tunnel_ms`。TLS 计到准备发送加密请求头，HTTPS 计到响应头。IP 字面量、SOCKS 内部阶段、未完成或不可观测阶段保留 unknown。节点请求按路线共用连接池，`reused: true` 表示这次请求走了已有连接，没有 DNS、TCP、TLS 阶段，这三项保留 unknown。探测每次新建连接。 |
| 代理、公网或入口 | `entry` 对当前站点的 web-config 做无凭证 HEAD，`comparison` 仅生产配置下对 dokod 已有的 [独立分发域名](release.md) 请求更新清单头。沿用 Mac 代理策略、证书和禁止重定向规则。两者可以走不同 PAC 路径，亦可共用出口。407 是代理拒绝，5xx 表明收到 HTTP 响应。两个超时也无法单独确定宿主断网。对照成功不保证节点 API、relay 或业务健康。 |
| 控制通道是否恢复 | `opening` 增加代次，`connected` 在 snapshot 应用后记录。Server 约每 55 秒让连接到期（lifetime），下一条连接直接接上时只写一条 `rotated`，`lifetime_ms` 是上一条连接的时长，`reconnect_ms` 是中断时长。没接上时补写到期那次的 `closed`（`mono_ms` 是到期时刻），失败的那次接着写自己的 `closed`，没有 `opening`。`rx_age_ms` 是最后一帧，`heartbeats` 只数 noop。`post_age_ms` 和 `ack_age_ms` 是最近结果 POST 尝试与确认，可跨代。失败或跨代回传用 `call`、`call_generation`。轮换 lifetime 和撤销 revoked 不触发主动探测。 |
| 命令路径能用了吗 | `service` 分开记录 gateway 监听、owner 联机、published 声明、workspace/agent 探针、environment 同步与最近观察到的 session。用 carrier_id ↔ dial_id、conn_id 和 execution_id 别名串起 ping、WS/yamux、丢流和后续执行。多个并发会话时 session 仅代表最近观测，不能代替某次执行成功。没有断开事件就没有可计算的 down_ms。 |
| Owner 选了哪条路径 | `owner.connection_opened`、`owner.path_opened`、`owner.path_selected`、`owner.path_closed` 和 `owner.connection_closed` 按连接编号与路径标识串起直连和中继的变化。关闭路径时附收发字节数与 RTT，以及本端在这条路径上发出的包数 `sent_packets`、判定丢失的包数 `lost_packets`（均不含 MTU 探测包）、拥塞控制退让的次数 `congestion_events` 和关闭时的拥塞窗口 `cwnd`。`lost_packets / sent_packets` 是本端发送方向的丢包率，用来区分路径慢是因为丢包还是带宽不足；它是整条路径生命周期的累计值，不说明路径是否中断。对端仅以进程内别名记录。 |

## 内存压力试点

[开启试点](component-lifecycle.md#内存压力试点)后，Gateway 的判断写入同一份日志，事件名前缀为 `command_gateway.memory_pressure.`。

| 事件 | 含义 |
| --- | --- |
| `started`、`unavailable` | 监听已开始，或这台 Mac 无法提供压力信号，`mode` 为当前模式 |
| `decision` | `candidate_count` 为符合条件的命令数。`would_stop` 只记录不停止，`stop` 表示已请求停止，`none` 表示不处理。选中时附 `execution_id` 别名、`detached_trigger` 和 `detached_age_ms` |
| `stop_result` | `exited` 表示整棵进程树已确认退出，`unconfirmed` 只表示请求过停止 |
| `cleared` | 严重不足结束，`critical_ms` 为持续时间 |

用同一次 Daemon 运行内的 `execution_id` 别名关联 `command_gateway.exec.transport_loss.detected`。日志不记录命令内容和内存占用，也不记录 shell 正常退出后留下的服务，无法据此判断某条未入选的命令因何留在后台。

## 本地 Agent 无法登录或执行

先找对应方法的 `rpc.failed`，按 `run` 和时间向前查第一条异常。Daemon 行首是采集时间，`vm.*` 的 `time` 是宿主产生事件的时间。Daemon 出现 `loop_delay` 时两者可能相差数十秒。以下为模拟故障的简化日志。

```jsonl
{"event":"vm.failure","stage":"activity_write","reason":"timeout","duration_ms":2000}
{"event":"vm.reconnected","duration_ms":106}
{"event":"vm.vz","failed":true}
{"event":"vm.stopped","cause":"failure","reason":"unknown","duration_ms":125895,"inflight":1}
{"event":"vm.unavailable","state":"STATE_FAILED","method":"ReadLogin"}
{"event":"rpc.failed","method":"dokod.agent.v1.AgentService/ReadLogin","reason":"unavailable","duration_ms":1}
```

1. **看哪一层还在运行。** `agent: true` 表示宿主进程通过探针。VM 从 `vm.starting`（镜像版本）到 `vm.ready`（启动耗时）后可以执行，`prepare_ms`、`boot_ms`、`agent_ready_ms` 依次是准备并启动虚拟机、Linux 启动、Agent 服务就绪的用时。宿主可在 VM 停止后继续运行并返回 `vm.unavailable`，其中有方法名和 VM 状态。
2. **看停止前的原因。** `vm.stopped` 区分 `idle`、`shutdown`、`failure`，附运行时长和在途调用数。可用过的 VM 另附 `uptime_ms`（可用了多久）、`memory_mb`（请求关机时占用的 Mac 内存，异常停止或认不准 VM 的进程时没有）和 `memory_limit_mb`。启动失败时 `step` 是停在哪个阶段（`prepare`、`boot`、`agent_ready`），并附已走完阶段的用时。`vm.vz` 的 `failed` 表示虚拟化框架报告了 error 或 stopped。上例管理连接写超时后已经恢复，随后 VZ 报错才导致停机。若只有 `control_read` 的 `eof`，只能确认宿主读到了流结束，无法据此判断对端为何退出。
3. **按阶段定位。** `activity_write` 是写入失败，`activity_reply` 表示到下一次查询时仍然缺少有效回复。`control_connect` 记录重连失败。新连接收到活动回复时记录 `vm.reconnected`，`duration_ms` 是此次失联时长。 `vm.failure` 的 `stage` 区分启动配置、磁盘、虚拟化、握手、控制连接读取、活动查询写入、网络通知、关机、RPC 代理和工作区转发等。按需带 HTTP 状态、业务码、系统 errno 或原生错误码。`vm.network` 记录休眠唤醒、路径变化、虚拟网关无响应和网络子进程恢复。
4. **区分执行和回传。** `rpc.failed` 记录过期、并发已满、传输失败和业务拒绝。`rpc.slow` 记录耗时至少 5 秒的成功调用，传完的上传（`PutFile` 等）附 `size_bytes`，没有它说明没传成、文件没变或大小为 0。回传失败、跨代、重试或耗时至少 5 秒时看 `result`，按 `call` 别名关联。其 `duration_ms` 只计算回传，`attempts` 是投递次数，`reason` 是最近的失败原因。`ack` 只说明结果已送达，可能送达的是拒绝。
5. **若进程直接消失。** `component.exit` 涵盖 agent、workspace、gateway 和 owner，包含运行时长、退出码或信号。`requested` 表示 Daemon 发过终止信号，`stopping` 表示组件的停止信号已触发。启动和输入管道错误看 `component.error`、`component.input_error`，服务就绪探测失败看 `component.probe_failed`。进程被系统直接杀死时可能来不及写出自身的最后一条事件。
6. **任务在升级或重启后一直未结束。** 每个新 Agent Host 就绪后，以及断线重连时 VM 已停止，看 `agent.recovery` 的 `outcome`。`not_needed` 表示 Server 没有未结算的任务，补报流程无需启动 VM。`started` 表示已为补报启动 VM，或 VM 已在运行。`unanswered` 表示查询失败，下次建流重查，同一个 Agent Host 只记第一次，`reason: NOT_FOUND` 说明 Server 还没有这个接口。`start_failed` 表示 VM 启动失败，至多出现 3 次，原因看同时段的 `vm.failure`。
7. **打开客户端后首次任务仍需等待。** 查 `agent.prewarm`，`started` 表示 VM 已就绪，`start_failed` 表示本次预热失败。与 `vm.ready` 对照可判断是否经历了冷启动。适配器更新独立进行，预热成功不能证明已切换版本。

## 上报给 dokod 的事实

VM 启动（成功或失败）、可用过的 VM 停止、节点通道断开超过 15 秒后连回来，各向 `POST /v1/local-computers/{computer_id}/report` 发一次，附应用版本。内容只有时长、阶段、原因和内存占用，没有日志原文、路径或任务内容。发不出去就丢弃，不重试。正常轮换和应用退出时停掉的 VM 不上报。

掉线原因优先看睡眠：期间 Mac 睡眠过记 `sleep`。否则看第一次异常，Server 主动关闭或应答错误记 `server`，连接断开、静默或连不上记 `network`，其他记 `unknown`。没观察到睡眠而电源监视器又不可用时记 `unknown`。睡眠和静默断开从最后一帧算起，可能多算至多 10 秒。实现在 `daemon/src/telemetry.ts` 和 `agent-host/facts_darwin.go`。

## 资源和隐私

- 每 30 秒记录一次摘要，故障前快照附带最近 5 分钟至多 10 个样本。数组依次为单调毫秒、代次、最大定时延迟、noop 数、最近帧年龄、主接口地址族、代理配置摘要。历史窗口不保证故障风暴下每条明细都留在磁盘。
- 登记失败、控制通道异常、carrier 未应答或会话中断开启 30 秒窗口。窗口内合并，结束写 after，提前停止写 truncated。即使窗口结束，恢复仍关联原始 incident。每个日志实例 60 秒最多发起一轮，两目标并发共享 6 秒期限。健康时无主动探测，限频窗口标 limited。
- 同一类事件（服务按名称和状态区分）每 10 秒最多 6 条，丢弃的条数按事件名记在下一条事件的 `suppressed` 里，例如 `{"rpc.failed":3}`。队列最多 128 行，单条 JSON 上限 2000 字节，超限、磁盘失败或异常退出可能丢记录。
- 只提取已知 gateway、Owner、Agent Host 事件和类型受限的字段。原始子进程文本、命令、路径、地址、用户数据和凭证不写入诊断。过长子进程行直接跳过。其他子进程依靠探针、退出分类和固定提示定位，无法从日志还原任意错误正文。

## 本地复验

在仓库根目录使用 Node 24 和锁定依赖。

```sh
pnpm test
pnpm run typecheck
pnpm exec tsc -p daemon
(cd agent-host && go test -race ./...)
cd daemon
node --import ./tests/isolated-home.mjs --test --test-name-pattern="VM diagnostics|RPC diagnostics|each child can restart|network diagnostics|daemon log is|the channel forwards|server time bounds|silent node stream|completed call gets|Workspace and Agent admit|only results retry|reads briefly on|share a connection per route|malformed Computer|an incomplete snapshot|an account refusal|manual enable survives" tests/computer.test.mjs
```

回环 HTTP 模拟首连拒绝、静默、异常断流和恢复，HTTPS 自签证书与本地代理区分证书错误、503 和 407。定向测试另覆盖真实事件循环阻塞、重连风暴、长中断、隐私和容量上限。macOS 专用用例编译监视器、校验首帧和父进程管道关闭。真实切网、休眠和 PAC 环境仍需在受控 Mac 验收。

设计参考固定版本 Tailscale 的 [网络变化合并](https://github.com/tailscale/tailscale/blob/3b4da2449cb98b2c13f0ea47604e39775be7f83d/net/netmon/netmon.go#L611-L657)、[按历史选择探测计划](https://github.com/tailscale/tailscale/blob/3b4da2449cb98b2c13f0ea47604e39775be7f83d/net/netcheck/netcheck.go#L889-L925)、[保留首次异常时间](https://github.com/tailscale/tailscale/blob/3b4da2449cb98b2c13f0ea47604e39775be7f83d/health/health.go#L402-L445)、[报告标记](https://github.com/tailscale/tailscale/blob/3b4da2449cb98b2c13f0ea47604e39775be7f83d/cmd/tailscale/cli/bugreport.go#L43-L81) 和 [时间与进程序号](https://github.com/tailscale/tailscale/blob/3b4da2449cb98b2c13f0ea47604e39775be7f83d/logtail/logtail.go#L1024-L1044)。dokod 只做本地记录和自有 HTTPS 对照，不运行 DERP/STUN 检查。

连接复用参考同一项目的 [控制面客户端共用一个 Transport](https://github.com/tailscale/tailscale/blob/b3c6c81757947c70eb17104a2c5403dfbf3580a5/control/controlclient/direct.go#L345-L369) 和 [默认路由或代理变化时关闭连接](https://github.com/tailscale/tailscale/blob/b3c6c81757947c70eb17104a2c5403dfbf3580a5/net/tsdial/tsdial.go#L296-L352)。空闲保留 90 秒，与 Go 默认的 `IdleConnTimeout` 相同，低于 Cloudflare 对客户端连接的 400 秒上限。
