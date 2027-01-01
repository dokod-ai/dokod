# @dokod/auth

Node.js 24+ 的本机单账号登录包。用户在宿主窗口里的 dokod 页面登录，宿主把页面得到的会话交给本包，
由本包核实账号、保存、共享和撤销。构建时将同一提交的 SDK 账号访问代码打入发布包。
本包不启动浏览器或后台进程，不管理 Electron Cookie、设备登记和工作区启停。

## 安装

```sh
npm install --save-exact @dokod/auth
```

## 使用

```ts
import { createAuth } from "@dokod/auth";

const auth = createAuth({
  dokodOrigin: "https://dokod.ai",
  accountOrigin: "https://dokod.ai",
  appId: "dokod",
});
const account = await auth.adopt(sessionId, AbortSignal.timeout(30_000));
console.log(account.displayName);
```

| 方法 | 行为 |
| --- | --- |
| `adopt(sessionId, signal)` | 保存页面刚登录得到的会话。已保存的会话仍有效时保留原会话并返回其账号，页面不能借此把本机换到另一个账号。只有服务端明确返回 `UNAUTHENTICATED` 时才替换。未被采用而失败的新会话会被撤销。 |
| `readSession()` | 仅读取已提交的会话，无会话时返回 `undefined`。返回值包含敏感信息，不能记录到日志或传给页面。 |
| `status(signal)` | 无会话时返回 `undefined`。有会话时在线获取并核对账号，保留服务端未认证和网络故障的区别。 |
| `watchSession(onChange, onError)` | 异步返回取消监听函数。先订阅再读取初始值。文件变动可能合并或重复，收到通知后重新读取。 |
| `logout(signal)` | 在同一把锁内清理待撤销会话、读取并撤销当前会话。撤销确认后删除文件，撤销失败则保留文件供重试。 |

## 错误处理

宿主按 `AuthError.code` 处理错误，无需导入 SDK 的异常类。

| 错误码 | 宿主行为 |
| --- | --- |
| `UNAUTHENTICATED` | 服务端明确判定登录已失效，可提示重新登录。 |
| `NETWORK`、`UNAVAILABLE` | 请求未连通或超时，或服务未能完成请求。保留登录态，提示稍后重试。 |
| `INVALID_ACCOUNT` | 账号数据异常或身份不符，停止使用该会话。 |
| `CANCELED` | 宿主取消了操作。 |
| `BUSY` | 已有登录或登出操作，稍后重试。 |
| `CLEANUP_PENDING` | 新会话未提交且撤销未确认，下次登录或登出先重试撤销。 |
| `CONFIG`、`STORAGE` | 检查部署配置与目录路径，或检查本机存储与文件权限。 |

## 存储与并发

默认文件为 `~/.dokod/auth.json`，存储 `dokodOrigin`、`accountOrigin`、`appId`、`accountId`、`sessionId`。
同一目录只保存一个账号。仅使用本包的会话文件，不导入浏览器 Cookie。
POSIX 下目录和文件都须属于当前用户。新目录使用 `0700`，已有目录允许其他用户读和遍历，
禁止其他用户写入，保留原权限。会话文件使用 `0600`。
服务地址及 Account 应用必须与当前部署匹配。其他部署或测试可显式指定绝对路径 `stateDir`。

登录和登出共用 `auth.lock`。其他写入者收到 `AuthError` 的 `BUSY`，普通读取不等待。
持锁进程异常退出后，下次登录或登出
确认进程不存在时自动回收对应的锁。采用会话时先写 `auth.pending.json`，
经 dokod 核实账号后原子替换 `auth.json`。验证或提交失败时撤销新会话，撤销未确认时由下一次登录或登出继续清理。
