# dokod TypeScript SDK

`@dokod/sdk` 把 dokod 服务操作封装为可复用的业务接口，供 Web 和其他宿主消费。它是独立 ESM 包，使用 `hash-wasm` 增量计算上传摘要，不导入 Web、React、Valtio、
DI 容器、Node 文件系统或终端交互。公开 API 契约快照见 [`contracts/server/`](../../contracts/server/README.md)。

## 使用与身份注入

```ts
import { createDokodClient } from "@dokod/sdk";

// Web 宿主选择同源 Cookie；SDK 不读取 Cookie、不打开登录页。
const dokod = createDokodClient({ fetch, credentials: "same-origin" });
const lifetime = new AbortController();
const page = await dokod.computer.list(0, lifetime.signal);
// page.computers / page.hasMore；构造客户端和此元数据查询都不会启动环境。
```

`@dokod/sdk/account-session` 为独立登录包提供当前账号查询，复用完整客户端的 Account 接口和传输实现。
Node 宿主提供 dokod 服务 origin 和已授权的请求函数。Desktop 的页面完成登录，`@dokod/auth` 负责核实、保存与撤销会话。

```ts
function connectDokod(origin: string, authorizedDokodFetch: typeof fetch) {
  return createDokodClient({
    baseUrl: origin,
    fetch: authorizedDokodFetch,
    transferFetch: fetch,
  });
}
```

`baseUrl` 必须是 HTTP(S) origin；省略时，宿主 fetch 必须能解析相对路径。
`credentials` 默认 `omit`，Web 显式选择 `same-origin`。`transferFetch` 是对象存储
上传的原始通道，默认使用标准 fetch，**不能自动附加 dokod
登录身份**。SDK 不把已授权的业务 fetch 用于签名上传地址。

所有服务方法都接受 `AbortSignal`。调用方持有取消与连接生命周期；SDK 不自动登录、
重试写入、发现或激活 sandbox。显式执行、启动和终端连接仍可能由服务端按原规则激活环境。
通用 JSON 请求默认在 170 秒截止，宿主可用 `requestTimeoutMs` 调整；超时返回
`REQUEST_TIMEOUT`，写操作标记结果未确认，不自动重放。

## 当前业务接口

面向通用业务的 HTTP proto service 各对应一个顶层入口。本机组件登记及节点通道由 Mac 客户端对接，SDK 不提供 LocalComputerService。取 proto 的 service 名，去掉
`Service` 并将首字母小写，例如 `ComputerService` 对应 `dokod.computer`，
`CustomMCPService` 对应 `dokod.customMCP`。SDK 直接由 [`contracts/server/`](../../contracts/server/README.md) 同步生成 HTTP 与错误契约。
领域方法按操作名调用，传入路径参数、查询和请求体，取得成功响应的 `data`。
TypeScript 检查服务入口和每个调用使用的参数。见[生成的 HTTP 契约](./src/transport/http.generated.ts)与[生成的错误契约](./src/transport/errors.generated.ts)。

`RefreshComposioAuthConfig` 面向 Connector 管理员，在生成契约中保留，
SDK 没有相应的用户方法。Relay JWKS、节点通道、WebSocket 和签名上传使用各自的协议。

- 账号身份和登出使用 `dokod.account`。GitHub 授权、解绑和仓库访问使用 `dokod.gitHubConnection`，自动化事件仓库及其 Webhook 使用 `dokod.automation.github`。
- `dokod.computer` 列出、读取、改名和删除两种电脑（云电脑与本地电脑），并创建云电脑；电脑 ID 同时是其 Workspace 的地址，Workspace 能力在 `dokod.workspace`。Agent 卡片列表从 `dokod.agentManage.listAgents(signal)` 读取，执行输入、队列与轮次控制使用 `dokod.agentExecute`。
- 模型源目录通过 `dokod.agentManage.listModelSources(signal)` 读取，原生 Agent 已选的模型源通过 `dokod.agentManage.agentSources(computerId, agentKey, signal)` 读取。
- 读取有界热目录用 `dokod.thread.directory(options, signal)`，分页列举会话用 `dokod.thread.threadsPage(options, signal)`，搜索用 `dokod.thread.search(query, signal)`。撰写已有会话的消息时，可按部署开关调用 `dokod.thread.prewarmComposer({ threadId }, signal)`，预热这次发送会用的电脑。
- `dokod.taskActivity.snapshot(signal)` 读取运行数和待答首项，审批排在普通问题前。解锁后核对 `ref`。用 `snapshot(signal, { ref, locator, offset })` 读取当前项（0）、上一条（-1）或下一条（1）。返回的 `position` 从 1 开始。两次调用 `answer` 都携带所选项的 `ref`、`locator`、最新的 `key` 和选项 ID。审批第一次调用仅返回 `first.confirmation`。完整展示操作与选项，用户明确确认并通过系统认证后，用返回的 `key`、同一 `optionId` 和 `confirmationToken` 再提交一次，90 秒后失效。ActivityKit 令牌使用本组 `registerDevice` 和 `unregisterDevice`，普通通知令牌使用 `dokod.push`。
- `dokod.taskActivity.snapshot(signal, { includeTask: true })` 同时读取一张工作中或等待输入的任务卡。用 `{ includeTask: true, taskRef: task.ref, offset }` 循环查看上一项（-1）、原项（0）或下一项（1）。任务位置为 `task.position / active`。点击标题用原引用重读，匹配后打开返回的 `task.threadId`。待答项和任务各自定位，不能混传两种引用。
- 实时连接端点使用 `dokod.realtime.endpoint(signal)`。
- 渠道注册、平台授权和群组操作归 `dokod.channel`，平台方法位于 `feishu`、`slack`、`telegram`、`discord`，群组方法位于 `groups`。
- `dokod.upload.file(blob, signal)` 完成授权直传与校验，返回资源 ID。同一入口也提供分片授权、进度、完成和取消。发送会话输入时直接附带 `{ resourceId, name }` 由服务端在入队时绑定；安装 Skill 等多步操作由所属 service 调用上传能力，再提交本组业务请求。

Live View 通过 `browser.createLiveView` 获取观看或控制授权。页面操作由 Server MCP 的
`browser_*` 工具提供。

Web 的 `File` 可以直接作为 Blob，Node 不需要 DOM。
分页返回明确的 cursor/offset/hasMore；SDK 解析契约结束值，宿主决定何时继续取下一页。

JSON 业务接口由 transport 统一解析 `{code, data, errmsg}`。领域方法拿到已解包的
`data`，Server 返回的业务错误由 `DokodServerError.reason` 原样传递。超时、断网、响应格式错误等由 SDK 检出的失败使用 `DokodClientError.kind`。两者都继承 `DokodRequestError`。`uncertain` 标记结果未确认的写入，宿主可以读取现状后再决定是否重试。
GitHub 授权不携带客户端幂等键，遵循服务现有契约。
安装动作读取不唤醒云电脑；`COMPUTER_UNAVAILABLE` 作为稳定错误码返回，页面自行映射提示。
账号套餐拒绝的请求（`COMPUTER_QUOTA_EXHAUSTED` 机器分钟用完、`PLAN_LIMIT_REACHED` 套餐上限、`CLOUD_COMPUTER_MEMBERS_ONLY` 没有新建云电脑的资格）重试不会成功：`DokodServerError.upgradeUrl` 给出升级页
`planUpgradeUrl`（其余错误为 null），`planRefusalOf(error)` 返回原因、升级页和 `PLAN_LIMIT_REACHED` 的上限（`planLimitOf`：哪项上限、当前档位与上限、能解除它的档位）。

## 登录和签名文件传输

- `@dokod/sdk/account-login` 对接本部署的 Account。Web 使用 `accountSignInUrl` 生成跳转地址，`@dokod/auth` 使用 `createAccountLoginClient` 撤销会话，移动端用它管理设备授权，用 `createAccountSessionFetch` 将会话绑定到 dokod 服务 origin。
- `@dokod/sdk/transfers` 的 `uploadSignedPart`、`transferUploadParts` 和 `downloadFileContent` 使用服务签发的地址直接与对象存储传输字节。单分片与多分片（按序哈希、最多 32 片批量授权、4 并发 PUT）共用同一传输实现，浏览器上传支持字节级进度，下载返回流式 Response，调用方选择预览或写入本机。

## 实时事件和连接

- `AgentRealtime`：宿主注入 Account 和浏览器客户端身份及 `RealtimeConnectionFactory`。
  SDK 消费实时投递契约，校验 scope、组装与校验分片、按序交付事实并报告恢复需求。
  Web 注入现有 `@dokod/ws-client`；其他宿主实现同一小接口。实例必须 `dispose()`。
- `createTerminalTransport(createSocket, dokodOrigin)`：Workspace 终端首帧授权、ready、
  有界字节传输、resize 和 exit。opening 的 signal 只约束建立阶段，已打开流由
  `stream.close()` / `stream.ended` 管理。没能打开时以 `TerminalOpenError` 拒绝，打开后断开时
  `stream.ended` 给出 `closed`，两者都带 `reason`（`TerminalCloseReason`），文案由宿主按它选择。
- `createAgentLoginTerminal(createSocket, dokodOrigin)`：官方账号登录终端授权和字节流契约；
  授权地址不属于本部署时抛出 `TerminalOpenError`。终端绘制、键盘输入及登录交互归宿主。
- `BrowserLiveConnection`（从 `@dokod/sdk/browser-live` 导入，只有显示云端标签页时才加载）：注入标准 WebSocket 工厂和事件回调，持有首帧授权、命令
  结果关联、超时及断线后的不确定结果。调用方必须 `close()`；SDK 不重连或重放输入。
  收到带 `seq` 的图片，画完或决定不画后调用 `acknowledge(seq)`，Browser 才发下一张。
  `browser.createLiveView` 默认只观看；仅显式传 `resume: true` 才请求服务唤醒 Browser。

标准 Socket 类型同时兼容浏览器及 Node 24 WebSocket。SDK 不调用全局 Socket 构造器，
不访问 location、window、localStorage 或本机凭据。

## 交付与范围

Web 工作台和 Browser Live 静态页已消费上述客户端。页面选项、默认标题、状态投影、
路由、通知及 DI scope 继续由 Web 持有。

### SDK 领域服务与 Web 页面服务

SDK 按 Server 对外的业务场景组织方法，负责请求、响应类型、分页和错误。Web 在账号
scope 创建客户端，将页面实际用到的领域服务注入页面 service。例如 Bot 电脑偏好
service 接收 `dokod.assistant`，管理加载、保存以及写入结果未确认时的回读。React
组件通过页面 DI 取用 service，维护编辑草稿并显示保存结果。使用 TypeScript 的移动端
可以直接调用同一领域服务，选择自己的身份、页面状态和交互方式。

新增页面操作时先对照 Server 已实现的契约。Bot 的电脑偏好（`ComputerPreference`）保存用户的自然语言备注，空备注表示默认自动选择。工作台的 `boot-prefetch.js` 在 JS 包加载前预取账号、Assistant 首页或
会话列表，其响应交回同一 SDK 解析。WebSocket、授权回跳和签名文件传输遵循各自的协议。

```sh
corepack pnpm --filter @dokod/sdk test
make verify-sdk
corepack pnpm --dir clients/sdk pack --out ../../output/dokod-sdk.tgz
```

构建将 JS 和类型声明写入 `clients/sdk/output/`。`pnpm --filter @dokod/sdk test` 只需要 SDK 包及其依赖，并在 Node 权限沙箱下约束单测的文件读取边界。
在完整仓库运行 `make verify-sdk`，同时验证客户端 API 边界、生成契约和 Server 的实时事件样本。
修改公开 HTTP proto 后运行 `make generate`，一起提交 OpenAPI 和生成的 TypeScript。`make verify-boundaries` 会检查生成文件是否最新。
包暂设为 private，支持本地构建与打包，未确定公开发布渠道。SDK 版本不绑定 Web 或 Server 的发布版本。
