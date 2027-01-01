# dokod clients

`clients/` 提供可复用的接入产物，`web/` 与 `desktop/` 是第一方消费应用。
公开服务与事件契约快照位于 [`contracts/server/`](../contracts/server/README.md)。

| 目录 | 职责 |
| --- | --- |
| [sdk](sdk/README.md) | 提供 Agent、Workspace、Browser 等业务 API 客户端，以及上传与实时通信契约。宿主注入自己的身份和传输方式。 |
| [auth](auth/README.md) | Node.js 本机单账号会话包，提供设备授权、账号校验、会话变更通知与登出。发布包内含所需的 SDK 代码。 |
| [telemetry](telemetry/README.md) | 纯 TypeScript 的遥测基础能力包（`TelemetryReporter` 生命周期缓冲、DataFinder 批上报与重试、通用字段安全护栏；零 DOM/React/Valtio/Node 强依赖，不含业务事件），供 Web、Desktop 与 Mobile 共享。 |

根 `pnpm-workspace.yaml` 管理 Web 与客户端包。各产物独立构建和发布。Web 负责页面状态
和产品编排。SDK 提供可由各宿主注入身份的服务调用。

从仓库根目录运行以下命令。开发使用 Node 24+ 和根 `packageManager` 固定的 pnpm。

```sh
corepack pnpm install --frozen-lockfile --ignore-scripts
make verify-clients
make verify-sdk
make verify-auth
make verify-telemetry
make auth-package
make telemetry-package
```

详细接入方式见 [`clients/sdk/README.md`](sdk/README.md) 与 [`clients/auth/README.md`](auth/README.md)。
