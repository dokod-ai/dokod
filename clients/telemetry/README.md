# @dokod/telemetry

`@dokod/telemetry` 提供跨端复用的纯遥测基础能力，封装了身份切换与生命周期缓冲、Volcengine DataFinder `/list` 微批与退避重试上报引擎，以及与业务无关的字段安全护栏工具，供 Web Workbench、Desktop（Electron / Node）与 Mobile（React Native）共享。

本包不耦合任何业务事件定义，输出零运行时依赖的同构 ES2022 ESM 与纯 TypeScript 声明（不依赖 DOM、React、Valtio、Node 文件系统或 `@dokod/sdk`）。宿主按自身运行时注入配置、`webId`、登录后的 `accountId`、可选 `fetcher` 与刷新选项即可。

## 安装

```sh
npm install --save-exact @dokod/telemetry
```

## 核心导出

1. **上报器与生命周期（`TelemetryReporter`）**：
   - `createTelemetryReporter(options)`：对外提供 `track`、`setCommonProperties`、`activate`、`deactivate`、`flush(): Promise<void>`、`close(options?): Promise<void>`、零参同步 `dispose(): void`（满足 DI 容器 `dispose.length === 0` 约定）与 `isActive()`。
   - `activate({ webId, accountId?, config, commonProperties? })` 说明此后的事件属于谁，有无登录账号都能上报。身份规则与 DataFinder 官方 Web SDK 相同：`web_id` 一直不变；未登录时 `user_unique_id` 等于 `web_id`，登录后换成账号 ID，退出后换回。登录、退出、切换账号时再次调用即可，不同身份的事件分批发送。
   - 首次 `activate` 之前的事件进入有限缓冲（保留原始 `occurredAtMs`），随首个身份发出。外部原始配置统一在边界经 `parseDataFinderConfig(raw)` 单次校验后传入；`config` 为空时不上报。
   - 网络错误与 408/429/5xx 按指数退避重试；`flush()`、`deactivate()`、`close()` 会立即补发正在等待重试的批次。DataFinder 拒收（`e` 不为 0）不重试，与重试用尽一样通过 `onDeliveryFailed` 告知宿主。重试可能让同一事件到达两次，用属性 `event_id` 去重。
   - 排队、发送中和等待重试的事件合计有上限，超出后丢弃新事件。公共属性优先于事件自带的同名属性。
   - 请求不带自定义请求头：DataFinder 的跨域规则不允许浏览器发送 `X-MCS-AppKey`，所以用数字 `app_id` 标识应用。
2. **`web_id`（`createWebId` / `isWebId`）**：生成和校验 19 位纯数字的 `web_id`。由宿主保存，本包不读写存储。
3. **外部配置校验（`parseDataFinderConfig`）**：
   - 校验外部 DataFinder / `/web-config.json` 配置（要求数字 `appId`、HTTPS origin、无路径与凭据、`enabled !== false`），返回已校验的 `DataFinderConfig | null`。
4. **访问来源（`readAttribution` / `withAttribution` / `attributionProperties`）**：
   - 从页面地址和 referrer 读来源参数（`entrySource`、`entryPoint`、`entryId`、`entryReferrer`、`utm_*`），写到通往下一页的链接上，或转成事件属性。值只接受短名称，网址和邮箱会被丢掉。
5. **通用字段安全护栏**：
   - `TelemetryPrimitive`、`TelemetryProperties`、`DATAFINDER_RESERVED_KEYS`、`isAllowedTelemetryPropertyKey`、`normalizeDurationMs`、`normalizeTelemetryCode`、`normalizeOpaqueId`。

## 使用示例

```ts
import { createTelemetryReporter, createWebId, parseDataFinderConfig } from "@dokod/telemetry";

const reporter = createTelemetryReporter({
  // 浏览器端按需传入 mode: "cors", credentials: "omit", defaultFlushOptions: { keepalive: true }
  // Node / Electron / React Native 保持默认即可
  commonProperties: { client_platform: "desktop" },
});

// 身份确定前产生的事件会保留原始时间戳进入有限缓冲
reporter.track("app.boot", { ready_ms: 420 });

// 外部配置只在边界校验一次；webId 由宿主保存并一直沿用
const config = parseDataFinderConfig(rawConfig);
const webId = savedWebId ?? createWebId();
reporter.activate({ webId, config }); // 未登录
reporter.activate({ webId, accountId, config }); // 登录后

// 退出或切后台时可 await 等待排空
await reporter.flush();
await reporter.close();
```

## 发布

由 `main` 分支手动触发 [`Telemetry / Release`](../../.github/workflows/dokod-telemetry-release.yml)（通过 npm Trusted Publishing OIDC 发布，不随合并自动发包）。本地打包与离线校验运行 `make telemetry-package`。
