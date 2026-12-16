# F50Pro Dual-WAN Aggregation Architecture

本文档说明 `f50pro-dualwan` 的数据面规则、控制面状态机、与 OpenBox（`sing-box`）的标记位协同机制以及内置测速/故障切换实现细节。

---

## 1. 总体分层架构

```text
LAN / USB 客户端 (br-lan, usb0)
        │
        ▼
[OpenBox / sing-box 透明代理分类 (prerouting dstnat + 3)]
        ├── 代理流量 (TCP DNAT :34979 / UDP mark 0x2023) ──► sing-box ──► 本机出站 (SO_MARK 0x02000024)
        │                                                                      │
        │                                                          [proxy_output (output mangle + 10)]
        │                                                          (排除 DNS/DoH/DoT 与私网地址)
        │                                                                      │
        └── 直连流量 (未命中的 LAN IPv4 新连接) ──► [direct_prerouting (prerouting dstnat + 10)]
                                                                               │
                              ┌─────────────────────────┴──────────────────────┘
                              ▼
               高位 fwmark / ct mark (0x30000000 掩码)
                 ├── 0x10000000 ──► ip rule pref 8990 ──► table 110 ──► wan (5G 蜂窝)
                 └── 0x20000000 ──► ip rule pref 8991 ──► table 111 ──► wwan (Wi-Fi 中继)
```

---

## 2. 标记位（fwmark / ct mark）无冲突规划

在 OpenWrt 25.12 + OpenBox（`sing-box`）环境下，代理组件已使用低位与中位标记：

| 标记值 | 归属 | 用途 |
| --- | --- | --- |
| `0x00002023` | OpenBox | 进入 TUN 路由表（`ip rule pref 8996` 等） |
| `0x00002024` | OpenBox | 查询主路由表 |
| `0x00002025` | OpenBox | 特定拒绝标记 |
| `0x02000000` | OpenBox | Prematch 直连放行位 |
| `0x02000024` | `sing-box` | 代理核心自身出站 Socket 标记 |
| **`0x10000000`** | **`dualwan`** | **5G 蜂窝出口位（`table 110`）** |
| **`0x20000000`** | **`dualwan`** | **Wi-Fi 中继出口位（`table 111`）** |

关键兼容措施：

1. **严格按掩码读写**：`dualwan` 仅读写 `0x30000000` 两位（`ct mark & 0xcfffffff | ...`），绝不覆盖低 28 位。
2. **保留 OpenBox 直连放行位**：在 `direct_prerouting` 为 LAN 直连流打标时同时置位 `0x02000000`（即 `0x12000000` / `0x22000000`），避免后续包在 OpenBox prematch 中重复判定或被覆写。
3. **只放行不拦截代理流**：`direct_prerouting` 显式放行 `ct status dnat`、`meta/ct mark 0x00002023`、`meta mark 0x00002025`、私网/Fake-IP（`198.18.0.0/15`）及本地 DNS 端口 `53`。
4. **策略路由优先级精确插槽**：
   - `pref 8987`：检测到的 Captive Portal IP 强制走 `table 111`（`wlan1`）
   - `pref 8988`：Wi-Fi 中继接口所属二层网段直通 `table 111`
   - `pref 8990`：`fwmark 0x10000000/0x30000000 lookup 110`
   - `pref 8991`：`fwmark 0x20000000/0x30000000 lookup 111`
   - 以上均位于 OpenBox 的 `pref 8997` 之前，且仅匹配带高位标记的流量，不影响 `0x00002023` 等无高位标记流量。
5. **保护 `sing-box` DNS / DoH / DoT**：`proxy_output` 仅匹配 `meta mark == 0x02000024`，且显式跳过端口 `53/853` 及常见公共 DoH 服务器（`223.5.5.5`, `223.6.6.6`, `119.29.29.29`, `114.114.114.114`, `1.1.1.1`, `1.0.0.1`, `8.8.8.8`, `8.8.4.4`），防止受限 Wi-Fi 导致代理核心域名解析失败。

---

## 3. `table inet dualwan` 链结构

所有防火墙规则统一托管于独立表 `table inet dualwan`，支持原子替换与一键清空：

| 链名 | Hook 与优先级 | 职责 |
| --- | --- | --- |
| `dns_steer_nat` | `type nat hook output priority dstnat - 5` | 当 Wi-Fi 为主出口（`wwan_first`、`wifi_saver` 空闲）或 5G 故障切换时，将路由器本机外网 53 端口查询 DNAT 至 `wwan` 当前 DHCP DNS，避免外部 53 被拦并获取本运营商 CDN IP |
| `portal_pre` | `type filter hook prerouting priority dstnat - 5` | 在 OpenBox 分类之前，将已识别的 Captive Portal IP 打上 `0x22000000`，确保认证页直通 `wlan1` |
| `direct_prerouting` | `type filter hook prerouting priority dstnat + 10` | 对 LAN/USB 直连 IPv4 新连接按策略与权重分配出口，并对已标记连接恢复粘性（`ct state != new return` 保护既有长连接不跳线） |
| `proxy_output` | `type route hook output priority mangle + 10` | 协同调度 `sing-box` 出站连接（`0x02000024`），并在 `dns_steer_wwan` 开启时确保引导后的 DNS 请求走 `table 111` |
| `ipv6_policy` | `type filter hook forward priority filter - 5` | 仅在用户关闭「IPv6 保持蜂窝出口」或 5G 故障切换期间激活，拒绝 LAN 侧 IPv6 转发以防止 IPv6 黑洞或强制回退 IPv4 双网叠加 |

---

## 4. 权重分发算法（Bresenham 20 槽交错轮询）

传统的随机分发（`numgen random`）在并发线程数较少（如 4–8 线程下载）时方差极大，容易出现连续多条流全落在单线上的现象。

本插件采用 **Bresenham 20 槽交错分配算法** 生成均匀分布的 `numgen inc mod 20 { ... }` 集合：
- 权重以 `5%` 为粒度精确映射到 20 个槽位（如 `65%` 对应 13 个 5G 槽位与 7 个 Wi-Fi 槽位均匀交替分布）。
- `stable` 策略及 `balanced` 策略中的敏感业务（TCP `22/3389/5222/5228/8443`、自定义 `sensitive_cidrs`、非 `53/80/443` UDP）则采用 `jhash ip saddr . ip daddr mod 100` 保持确定性会话粘性。

---

## 5. 守护进程控制面与健康探测

`/usr/libexec/unisoc-modem/dualwan daemon` 由 `procd` 托管运行，每秒采样一次双接口字节计数、系统负载与热区温度，每 `probe_interval`（默认 5 秒）并发探测两条链路：

1. **隔离探活**：探测 Socket 使用 `SO_MARK`（`0x12000000` / `0x22000000`）+ `SO_BINDTODEVICE` 直接绑定物理出口，绕过 OpenBox 代理且不依赖默认路由。
2. **门户检测（Captive Portal）**：
   - 首选请求 `http://connectivitycheck.platform.hicloud.com/generate_204`。
   - 返回 `HTTP 204` 判定在线；在 `wwan` 上返回 `200/301/302/303/307/308` 立即标记为 `portal`，通过 `wwan` 自身 DHCP DNS 解析 `Location` 主机名并下发 `portal_pre` + `pref 8987` 直通规则。
   - 若 HTTP 探测异常，降级验证 HTTPS 备用探针（`https://www.baidu.com/`）防止单点误报。
3. **防抖切换**：连续失败达到 `fail_threshold`（默认 3 次）触发故障摘除；恢复连续成功 `recover_threshold`（默认 2 次）重新加入叠加；门户拦截首次确认即刻隔离。
4. **省流量与自动调权**：
   - **自动调权**：优先依据单线测速基线比例（限定在 `20%–80%`，每次平滑步进 ≤ 10%）；无基线或切换至新 Wi-Fi SSID 时回退为延迟倒数加权。
   - **省流量模式**：`wwan` 空闲时保持 `10% 5G / 90% Wi-Fi`；当 `wwan` 吞吐 ≥ 80% 基线或 RTT > 150ms / 超过基线 EWMA + 80ms 时进入溢出加速，回落持续 20 秒后恢复省流量状态。

---

## 6. 内置单线 / 叠加测速实现

内置测速完全在异步后台 Worker 中执行（`flock` 互斥防并发）：

- **按接口独立 DNS 解析**：通过原始 UDP DNS 查询包（绑定对应出口的 `SO_MARK` 与 `SO_BINDTODEVICE`）直接向各自链路 DHCP DNS 解析目标域名，杜绝 Wi-Fi 命中蜂窝运营商 CDN 节点导致的限速假象。
- **重定向与容错**：支持跟随最多 3 跳 `301/302/303/307/308` 跳转并对新主机名按同链路重新解析；主测速源失败或为 0 时自动切换备用源（`speedtest_fallback_url`）。
- **基线保护**：仅当测速结果 `>= 1.0 Mbps` 时才更新 UCI 基线，并同步写入当前 `wwan_baseline_ssid`，避免异常测速或更换 Wi-Fi 后污染自动调权。
