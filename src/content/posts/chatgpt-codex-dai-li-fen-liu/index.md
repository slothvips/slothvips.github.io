---
title: "ChatGPT 桌面版（Codex 内核）代理分流说明书"
published: 2026-12-02
description: "ChatGPT 桌面版只有 3 类进程真正联网，用 ProxyBridge 一条全量规则覆盖，附进程清单、端点和验证方法。"
image: ""
tags: ["ChatGPT", "Codex", "ProxyBridge", "代理"]
category: "工具"
draft: false
lang: ""
---

> 适用版本：ChatGPT 26.1120.50957（`com.openai.codex`），Codex CLI 0.171.0-alpha.13.2
> 机器：macOS 27.2.1（arm64），Clash Verge（mihomo）混合端口 7897，ProxyBridge 4.1.3
> 记录时间：2026-11-27

## 1. 结论先行

- 这个 app 里**只有 3 类进程真正联网**：Electron 的 NetworkService helper、`codex` CLI、Computer Use 服务。
- 其余进程是渲染、存储、快捷键、崩溃上报，不产生业务流量。
- ProxyBridge 只需**一条全量规则**即可覆盖全部流量，不需要按域名拆分。

## 2. 进程清单

| 进程 | bundle id | 职责 | 联网 |
|---|---|---|---|
| `ChatGPT`（主进程） | `com.openai.codex` | 窗口、Sparkle 更新（`sparkle.node` 在主进程内） | 仅更新 |
| `Codex (Aperitif)` `--type=utility --utility-sub-type=network.mojom.NetworkService` | `com.openai.codex.helper` | **全部 HTTP/HTTPS/WebSocket 流量** | 是（主力） |
| `Codex (Aperitif)` / `Codex (GPU)` `--type=gpu-process` | `com.openai.codex.helper` | 渲染 | 否 |
| `Codex (Aperitif)` 的 StorageService / NodeService ×2 | `com.openai.codex.helper` | 本地存储、内嵌脚本 | 极少 |
| `Codex (Aperitif Renderer)` ×4 | `com.openai.codex.helper.renderer` | 页面渲染 | 否 |
| `codex app-server`（`CodexCLI.app`） | `com.openai.codex.cli` | 模型请求、登录、云任务、MCP，自带 TLS 栈 | 是（独立链路） |
| `codex-code-mode-host`、`rg`、`codex-voice-host` | 无独立 bundle | 本地执行、GStreamer 音频 | 否 |
| `SkyComputerUseService` | `com.openai.sky.CUAService` | 截图/自动化宿主，引用 `api.openai.com` | 少量 |
| `node host-daemon.mjs` | 无 bundle，进程名 `node` | 产物渲染，本地端口 | 基本不联网 |
| `browser_crashpad_handler` ×2 | — | 崩溃上报 Sentry | 仅崩溃后 |
| `bare-modifier-monitor` | — | 快捷键监听 | 否 |
| Sparkle `Autoupdate` / `Updater.app` / `Downloader.xpc` / `Installer.xpc` | `org.sparkle-project.*` | 安装时临时拉起 | 是（临时） |

Computer Use 子程序：`SkyComputerUseClient`（`com.openai.sky.CUAService.cli`）、`CUALockScreenGuardian`（`com.openai.sky.CUAService.guardian`）、`Codex Computer Use Installer.app`。

关键点：界面里的 chat、附件、语音、云任务的流量全部出自 `com.openai.codex.helper` 这个 NetworkService 进程；`codex` CLI 是独立的一条链路，两者都必须覆盖。

## 3. 网络端点

| 用途 | 域名 |
|---|---|
| 后端、WebSocket、实验、云任务 | `chatgpt.com`、`*.chatgpt.com`（`ab`、`ws`、`realtime`、`codex-cloud-backend`） |
| 登录、API、附件、图片 | `openai.com`、`*.openai.com`（`auth`、`api`、`cdn`、`files`、`images`、`codex-portals`、`statsigcdn`） |
| 企业/管理端 | `*.openai.org`（`admin.api`、`platform.api`） |
| 自有站点 | `chatgpt.site`、`chatgpt-team.site` |
| 静态资源、学习块、更新 | `*.oaistatic.com`（`persistent`、`cdn`、`auth-cdn`、`updates`） |
| 沙盒页面、下载 | `*.oaiusercontent.com`（`web-sandbox`、`files`） |
| 崩溃上报 | `o33249.ingest.us.sentry.io` |
| Computer Use 更新 | `oaisidekickupdates.blob.core.windows.net`（feed `/mac/cua/alpha/appcast.xml`） |
| 主程序 appcast | `https://updates.oaistatic.com/codex/app/appcast`、`https://persistent.oaistatic.com/codex-app-prod/appcast.xml` |
| 本地回环（不拦截） | `127.0.0.1`：OAuth 回调、OTLP `4317`/`4318` |

MASQUE 相关：`/Applications/ChatGPT.app/Contents/Resources/masque-proxy-origins.txt` 中只有 `https://codex-portals.api.openai.com`，是云端口走 HTTP/3 时的证书作用域白名单，不是独立代理入口。

## 4. 最终规则（当前生效）

```json
[
  {
    "action" : "DEFAULT",
    "enabled" : true,
    "name" : "ChatGpt",
    "processNames" : "*codex*; com.openai.sky.CUAService*; org.sparkle-project.*",
    "protocol" : "BOTH",
    "targetHosts" : "*",
    "targetPorts" : "*"
  }
]
```

字段语义：

- `processNames`：匹配 bundle id 或进程名，支持 `*` 通配。`*codex*` 已覆盖主进程、3 个 helper、renderer、CLI。
- `action`：`DEFAULT`（走默认代理）/ `DIRECT`（直连）/ `BLOCK`。
- `protocol`：`TCP` / `UDP` / `BOTH`。
- `targetHosts`、`targetPorts`：**仅对 TCP 生效**；UDP 规则只按应用匹配。端口写法 `443;80`，范围写法 `8000-9000`，主机支持 `*.github.com`、`192.168.1.*`。
- 全量规则不需要开 DNS 代理。

规则编辑器中的字段值来自 CLI 校验提示：`Matches the bundle id or the process name. Examples: com.apple.Safari; curl; Google Chrome Helper; *chrome*; *`。

## 5. DNS 现状与结论

| 项 | 值 |
|---|---|
| 系统 DNS（Wi-Fi） | `127.0.0.1`、`8.8.8.8`、`114.114.114.114` |
| `scutil --dns` resolver #1 | `nameserver[0] : 127.0.0.1` |
| `dig @127.0.0.1 example.com` | `198.18.0.33`（fake-IP） |
| `dig @127.0.0.1 baidu.com` | `198.18.0.45` |
| 127.0.0.1:53 实际占用 | **Clash**：`~/Library/Application Support/io.github.clash-verge-rev.clash-verge-rev/clash-verge.yaml:14` → `listen: 127.0.0.1:53`、`enhanced-mode: fake-ip`、`fake-ip-range: 198.18.0.1/16` |

两个事实：

1. UDP 53 端口只能被一个进程绑定，Clash 先占了，ProxyBridge 的 DNS 代理就起不来——这是“DNS 没设成 127.0.0.1”的真实原因。
2. Chromium 有内置异步解析器/DoH，会绕过系统 DNS 直接查 `8.8.8.8:53`、`114.114.114.114:53`（实测抓到的就是这些）。

两种处置：

- **A（推荐，零改动）**：DNS 交给 Clash，ProxyBridge 不开 Enable DNS。把系统 DNS 里的两个后备删掉，只留 `127.0.0.1`，避免 53 不通时直连泄漏。
- **B（要用域名规则时）**：把 Clash 的 `dns.listen` 改成 `127.0.0.1:1053` 并重启内核，ProxyBridge 打开 Enable DNS。验证标准：`dig @127.0.0.1 example.com` 返回真实 IP 而不是 `198.18.x.x`。

另：Tailscale MagicDNS 处于开启状态（`MagicDNS True`），会插入系统解析链，解析异常时优先怀疑它。

## 6. 验证方法

```bash
scutil --nc list                            # 应出现 ProxyBridge 且为 Connected
ifconfig utun4                              # mtu 1280，有地址
nettop -P -L 1 | grep intercept             # 扩展进程流量应随使用增长
lsof -nP -iTCP | grep -E "Codex|ChatGPT"    # 看实际连接目标
dig @127.0.0.1 example.com                  # 198.18.x.x = Clash 应答；真实 IP = ProxyBridge 接管
```

生效判定：`scutil --nc list` 里有 ProxyBridge、`utun4` 有收发计数、`nettop` 中扩展进程流量增长。

## 7. 已知问题与风险

- 规则顺序（首个匹配还是末个匹配）未验证：单条全量规则不受影响，将来加域名规则时需要先测。
- `BOTH` 的 UDP 部分要求默认代理是 SOCKS5 且支持 UDP；HTTP 代理时 UDP 不生效，QUIC 回退 TCP，首连慢 1–2 秒。
- `*codex*` 覆盖不到产物渲染的 `node` 进程（`~/Library/Application Support/Codex/artifact-sessions/.../runtime/bin/node`），它基本只在本地工作。
- 曾有 8 份崩溃报告（`~/Library/Logs/DiagnosticReports/ProxyBridge-2026-11-27-1556*.ips`，15:56:41–15:56:48，`EXC_BREAKPOINT`，栈顶 `libsystem_secinit.dylib _libsecinit_appsandbox.cold.9`，coalition `com.deepseek.dsh`），说明“从别的应用里直接 exec”会崩，必须从 Finder/Dock 启动。
- `log show` 在非 root 下返回空，扩展内部日志不可读，规则是否被接受只能靠流量反推。
- ProxyBridge 的应用容器与 Group Container 受 TCC 保护（`~/Library/Containers/com.interceptsuite.ProxyBridge`、`~/Library/Group Containers/group.com.interceptsuite.ProxyBridge` 均为 `700`，readdir 返回 `Operation not permitted`），配置文件只能用应用内 Export 导出。
