---
title: "macOS 上把 Clash Verge Rev 的 DNS 接进 mihomo：完整教程"
published: 2026-12-02
description: "按本机实际操作整理 Clash Verge Rev 与 mihomo 的 DNS 配置，含四层结构、踩坑记录和验证命令。"
image: ""
tags: ["Clash", "mihomo", "DNS", "macOS"]
category: "工具"
draft: false
lang: ""
---

按本机实际操作整理，含踩过的坑和验证命令。全程约 15 分钟。

---

## 0. 先搞清楚原理：四层，各管各的

| 层 | 管什么 | 开在哪 |
|---|---|---|
| 核心（mihomo） | 代理端口 + DNS 服务 | root 服务拉起，`verge-mihomo` |
| 系统代理 | 把 App 流量送给 7897 | `verge.yaml` 的 `enable_system_proxy` |
| DNS 覆写 | 让核心在 `127.0.0.1:53` 应答 | `dns_config.yaml` + `enable_dns_settings` |
| 系统 DNS 指向 | 让系统解析器去问 `127.0.0.1` | macOS 网络设置（networksetup） |

**关键认知**：这四层是独立的。开了 DNS 覆写，只代表"53 端口有人应答"，不代表"系统会去问它"。这就是"配置了却不生效"的根源。

macOS 上流量想进核心只有三个入口：系统代理、TUN、程序自己填 `127.0.0.1:7897`。**DNS 进核心则额外有一条**：系统 DNS 指向 `127.0.0.1`。

---

## 1. 备份（必做）

```bash
CFG="$HOME/Library/Application Support/io.github.clash-verge-rev.clash-verge-rev"
BAK="$HOME/Library/Application Support/io.github.clash-verge-rev.clash-verge-rev-backup"
mkdir -p "$BAK"
cp "$CFG/dns_config.yaml" "$BAK/dns_config.yaml.bak-20261127"
cp "$CFG/verge.yaml"      "$BAK/verge.yaml.bak-20261127"
md5 -q "$CFG/dns_config.yaml" "$BAK/dns_config.yaml.bak-20261127"   # 两行必须一致
```

---

## 2. 开启 DNS 覆写（P0）

**必须退出 App 再改**——App 退出时会回写 `verge.yaml`，运行中改可能被覆盖。

```bash
osascript -e 'quit app "Clash Verge"' ; sleep 3
pgrep -fl "Clash Verge|verge-mihomo"    # 应为空
sed -i '' 's/enable_dns_settings: false/enable_dns_settings: true/' "$CFG/verge.yaml"
open -a "Clash Verge" ; sleep 10
```

**不要走 GUI 的 DNS 设置页保存表单**——那会用表单内容重写整个 `dns_config.yaml`。直接改文件。

---

## 3. 验证 DNS 覆写（含两个假失败）

```bash
dig @127.0.0.1 www.google.com +short          # fake-ip 模式：198.18.x.x（正常）
curl -s --unix-socket /var/run/clash-verge-service/users/501/verge-mihomo.sock \
  "http://localhost/dns/query?name=www.google.com&type=A"
```

真实解析看 `/dns/query`，应返回真实 IP（如 `142.251.x.x`），`Status: 0`。

**两个会误导人的检查，别用：**

- `lsof -iUDP:53` 看不到任何东西 → 核心是 root 进程，非 root 的 lsof 看不到它的 socket。用 `dig` 或 `nc -z -u 127.0.0.1 53` 代替。
- `/configs` 接口里没有 `dns` 字段 → 这版 API 就是没有，不代表 DNS 没开。

---

## 4. 关键坑：fake-ip 不能直接配系统 DNS

`dns_config.yaml` 里常见（TUN 方案下）是这样的：

```yaml
enhanced-mode: fake-ip
```

fake-ip 会给**所有**域名回 `198.18.x.x` 假 IP。这套只有 TUN 能接住——TUN 按假 IP 查表还原真实域名。

如果没有 TUN，却把系统 DNS 指到 `127.0.0.1`，结果必然是：

- 浏览器走代理 → 正常（域名直接交给代理，本地不用解析）
- curl / 系统更新 / App Store 等直连程序 → 全部超时（拿到假 IP，无人接）

实测症状：`curl --noproxy '*' http://www.baidu.com` 6 秒超时，但 `curl -x http://127.0.0.1:7897` 返回 200。

**判断依据**：`dig @127.0.0.1 www.baidu.com` 返回 `198.18.x.x` 而不是真实 IP，就说明还在 fake-ip。

---

## 5. 修复：切成 redir-host

mihomo 支持两种模式（`fake-ip` / `redir-host`），没有 TUN 时必须用后者。

```bash
osascript -e 'quit app "Clash Verge"' ; sleep 3
sed -i '' 's/enhanced-mode: fake-ip/enhanced-mode: redir-host/' "$CFG/dns_config.yaml"
open -a "Clash Verge" ; sleep 10

dig @127.0.0.1 www.baidu.com +short                          # 183.2.172.177（真实 IP）
curl --noproxy '*' -s -o /dev/null -w '%{http_code}\n' http://www.baidu.com   # 200
```

---

## 6. 系统 DNS 指向本机

```bash
sudo networksetup -setdnsservers "Wi-Fi" 127.0.0.1 8.8.8.8
scutil --dns | grep -m2 nameserver    # nameserver[0] : 127.0.0.1
```

`8.8.8.8` 留作第二项：mihomo 挂了系统会自动兜底，不至于全机断网。

**注意**：系统设置里的 DNS 页面从此显示 `127.0.0.1`——这是对的，不是残留。

---

## 7. 最终验收清单

| 检查 | 命令 | 期望 |
|---|---|---|
| 解析返回真实 IP | `dig @127.0.0.1 www.google.com +short` | 非 `198.18.x.x` |
| 解析无污染 | `/dns/query` 查 google | 真实 Google 段（142.251.x.x） |
| 直连可用 | `curl --noproxy '*' http://www.baidu.com` | 200 |
| 代理可用 | `curl -x http://127.0.0.1:7897 -I https://www.google.com` | 200 |
| 系统指向 | `scutil --dns \| grep nameserver` | 127.0.0.1 |
| 开关状态 | `grep enable_ "$CFG/verge.yaml"` | dns=true，proxy/tun=false |

---

## 8. 回滚（30 秒）

```bash
networksetup -setdnsservers "Wi-Fi" 114.114.114.114 8.8.8.8
osascript -e 'quit app "Clash Verge"' ; sleep 3
sed -i '' 's/enable_dns_settings: true/enable_dns_settings: false/' "$CFG/verge.yaml"
open -a "Clash Verge"
```

只跑第一行即可"停止系统级 DNS 接管、保留所有配置"，随时能再开。配置本体不删，无需备份文件。

---

## 9. 排查表

| 症状 | 原因 | 处理 |
|---|---|---|
| 浏览器能上、curl 超时 | fake-ip + 系统 DNS 指本机 + 无 TUN | 改 redir-host |
| `dig @127.0.0.1` 超时 | 核心没起 / 53 未绑 | `pgrep -fl verge-mihomo`，重启 App |
| 改了配置没反应 | App 运行中改、被回写 | 退出 App 再改 |
| 系统 DNS 页面还是 114 | 没做第 6 步 | 正常，前两步本来就不碰它 |
| 配置改完 DNS 页被重置 | 在 GUI 保存过表单 | 重新改文件，别再保存表单 |

---

## 10. 三条经验

1. **fake-ip 只属于 TUN**。没有 TUN 的一切场景，DNS 模式都用 `redir-host`。
2. **验证看结果，不看配置**。配置写进文件 ≠ 生效；用 `dig` 的返回值和直连 HTTP 状态码说话。
3. **配置里有节点密码**，任何日志、截图、教程都别整段贴 `proxies` 段。

---

## 11. 本机执行记录（2026-11-27）

最终状态：

| 项 | 值 |
|---|---|
| `dns_config.yaml` 的 `enhanced-mode` | `redir-host` |
| `listen` | `127.0.0.1:53` |
| `enable_dns_settings` | true |
| `enable_system_proxy` | false |
| `enable_tun_mode` | false |
| 系统 DNS（Wi-Fi） | 127.0.0.1, 8.8.8.8 |
| 配置备份 | 已删除（2026-11-28）；回滚见 §8，不再依赖备份文件 |

验收输出：

| 检查 | 结果 |
|---|---|
| `dig @127.0.0.1 www.baidu.com` | `183.2.172.177`（真实 IP） |
| `dig @127.0.0.1 www.google.com` | `142.251.151.119` 等（真实 Google 段） |
| 直连 baidu | 200，0.96s |
| 直连 example.com | 200，2.1s |
| 直连 google | 超时（预期：流量直连，被墙） |
| 走代理 google | 200，0.75s |

两点补充：

- 重启核心后的第一条境外解析可能多等 1～2 秒（DoH 冷启动），此时 `dig +short` 返回空是暂时的，重试即可。
- fake-ip 缓存的 TTL 只有 1 秒，从 fake-ip 切到 redir-host 后旧假 IP 会自动过期，无需手动清 DNS 缓存。

分流代理兼容性验证（改完后实测）：

| 方式 | 结果 |
|---|---|
| HTTP 代理 → youtube | 200，0.99s |
| HTTP 代理 → baidu | 200，0.83s |
| SOCKS5h（远端解析）→ github | 200，0.80s |
| SOCKS5（本地解析）→ github | 200，0.83s |

结论：走代理的程序不受系统 DNS 改动影响，因为域名直接交给代理；即使先本地解析，redir-host 也只会返回真实 IP。改动前已打开的 App 可能缓存旧 `198.18.x.x`，重启一次即可。

配置清理（2026-11-28）：

- 删除失效的 `fallback: []`、`fallback-filter`、空 `direct-nameserver`（nameserver 已是经代理的可信 DoH，任何模式都用不到 fallback）
- `fake-ip-*` 参数保留（已加注释）：将来启用 TUN 时把 `enhanced-mode` 改回 `fake-ip` 即可，配置无需重建
- 清理后实测：baidu 直连 200 / 0.13s，google 走代理 200 / 0.72s，`/dns/query` 返回真实 IP
