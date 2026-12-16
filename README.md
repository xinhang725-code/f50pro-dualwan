# F50Pro Dual-WAN Aggregation (`f50pro-dualwan`)

适用于 **中兴 F50 Pro / U30 Pro（OpenWrt 25.12 + `mu300` 固件）** 的原生双网叠加插件：利用内核自带的 `nftables` + `conntrack` + 策略路由，将 **5G 蜂窝网络（`wan` / `sipa_eth8`）** 与 **Wi-Fi 中继网络（`wwan` / `wlan1`）** 并发叠加，提供校园网/酒店 Wi-Fi 认证检测、智能故障切换、实时速率与内置测速，并与 **OpenBox（`sing-box`）** 透明代理零冲突协同。

> **无需安装 `mwan3`、`iptables` 或额外 VPS**，直接基于 OpenWrt 25.12 固件现有组件（`nft`、`ip-full`、`python3`、`ubus`、`rpcd`）运行，关闭或卸载时可彻底清空规则，不破坏原有网络配置。

---

## 核心特性

- **原生多连接带宽叠加**：采用 Bresenham 20 槽交错加权轮询（`numgen inc mod 20`），即使 4–8 线程下载也能精准按权重分流；已建立连接保持原出口不断流。
- **OpenBox（`sing-box`）深度协同**：
  - 使用独立高位标记 `0x30000000`（`0x10000000` = 5G 路由表 `110`，`0x20000000` = Wi-Fi 路由表 `111`），完全避开 OpenBox 占用的 `0x2023` / `0x2024` / `0x2025` / `0x02000000`。
  - 绝不拦截代理 TUN 流量与 DNAT 流量；在代理协同模式下自动排除常见公共 DNS / DoH / DoT（如 `223.5.5.5`、`1.1.1.1`、`8.8.8.8`、端口 `53/853`），避免受限网络导致节点测速超时。
- **跨运营商 DNS 调度与精准测速**：
  - 内置单线测速与双线并发叠加测速，每条线路通过各自接口的 DHCP DNS 独立解析目标，避免跨运营商 CDN 降速；支持自动跟随 HTTP `301/302/307/308` 跳转与备用测速源。
  - 当 Wi-Fi 为主出口或 5G 故障切换时，自动将路由器 DNS 转发至当前 Wi-Fi 的 DHCP DNS，兼顾封禁外部 53 端口的校园网/酒店网环境。
- **校园网 / 酒店 Wi-Fi 漫游友好**：
  - 自动检测 HTTP 204 门户劫持（Captive Portal），隔离未认证 Wi-Fi 并保留认证页直通 `wlan1`，认证完成后自动恢复叠加。
  - 按 Wi-Fi SSID 绑定测速基线：从校园网切换到酒店/家用 Wi-Fi 时自动失效旧基线，避免权重误判。
- **LuCI 原生可视化面板**：直接集成到 `mu300` 固件菜单，支持 1 秒刷新双线实时上下行速率、探测延迟、机身温度、系统负载、权重滑块、自动调权、省流量模式以及一键关闭回滚。

---

## 运行环境要求

- **设备 / 固件**：ZTE F50 Pro / U30 Pro OpenWrt 25.12（已实测 `OpenWrt 25.12.5`，Linux `6.12.94`，`mu300` 固件）
- **固件内置依赖**：`nft`（nftables）、`ip`（ip-full）、`python3`、`uci`、`ubus`、`rpcd`、`iw`（可选，用于读取 Wi-Fi SSID/信号强度）
- **双外网接口**：默认 `wan`（5G 蜂窝）与 `wwan`（Wi-Fi 中继），可在 `/etc/config/dualwan` 中修改

---

## 快速安装

通过 SSH 登录 F50 Pro 路由器（如 `ssh root@192.168.77.1`）后执行以下任一方式：

### 方式一：下载压缩包安装（推荐，路由器无需 `git`）

```sh
cd /tmp
wget -O f50pro-dualwan.tar.gz https://github.com/xinhang725-code/f50pro-dualwan/archive/refs/heads/main.tar.gz
tar -xzf f50pro-dualwan.tar.gz
cd f50pro-dualwan-main
sh install.sh
```

### 方式二：从电脑拷贝后安装

```sh
# 在电脑端克隆并上传到路由器 /tmp
git clone https://github.com/xinhang725-code/f50pro-dualwan.git
scp -r f50pro-dualwan root@192.168.77.1:/tmp/

# 在路由器端安装
ssh root@192.168.77.1 "sh /tmp/f50pro-dualwan/install.sh"
```

> 安装完成后默认模式为 **`off`（关闭）**，确保首次安装不会意外改动当前上网路由。打开路由器后台 LuCI → **蜂窝网络（Modem）→ 双网叠加** 即可按需启用。

### 卸载与彻底回滚

```sh
# 在仓库目录中执行（默认保留 /etc/config/dualwan 配置）
sh uninstall.sh

# 如需连同配置文件一起删除
sh uninstall.sh --purge
```

> 即使不卸载，在 LuCI 页面点击 **「一键关闭并恢复原状」** 也会立即删除 `table inet dualwan`、策略路由规则 `8987–8991` 及独立路由表 `110/111`，完全恢复原厂路由状态。

---

## 模式与常用设置推荐

### 工作模式说明

| 模式 | 直连流量 | OpenBox 代理流量 | 推荐场景 |
| --- | --- | --- | --- |
| **仅直连叠加（推荐）** | 5G + Wi-Fi 双线叠加 | 固定走主线（默认 5G） | 日常主力推荐；国内下载/看视频叠加提速，同时保证海外代理节点延迟与测速稳定 |
| **全部叠加** | 5G + Wi-Fi 双线叠加 | 5G + Wi-Fi 双线叠加 | 两条线路连接代理节点均通畅时使用 |
| **仅代理叠加** | 固定走主线 | 5G + Wi-Fi 双线叠加 | 仅希望海外多连接下载叠加 |
| **5G 优先** | 5G 主用，Wi-Fi 热备 | 5G 主用，Wi-Fi 热备 | 以 5G 为主、防止断网 |
| **Wi-Fi 优先** | Wi-Fi 主用，5G 热备 | Wi-Fi 主用，5G 热备 | 优先使用免费 Wi-Fi，断网自动切 5G |
| **关闭** | 恢复系统原路由 | 恢复系统原路由 | 彻底停用插件并清理规则 |

### 调度策略说明

- **智能均衡（默认推荐）**：普通 TCP / HTTP / HTTPS 新连接按权重双线分发（支持多线程下载叠加）；游戏非 53/80/443 UDP、SSH（22）、远程桌面（3389）等敏感连接按 `(源IP, 目标IP)` 固定出口，减少掉线。
- **稳定模式**：所有新连接均按 `(客户端IP, 目标IP)` 哈希固定出口，适合网银、严格风控网站。
- **极速模式**：所有新连接均按权重轮询并发分发，最大化多线程下载/测速吞吐。

### 常用开关建议

- **自动调整权重**：先点一次 **「单线测速」**，系统会记录当前 5G 与当前 Wi-Fi SSID 的基线速率并自动按比例配权（限制在 `20%–80%`）。切换不同 Wi-Fi（如从学校回到酒店）时旧基线会自动失效，可重新点击一次单线测速更新。
- **节省蜂窝流量**：Wi-Fi 正常且空闲时 90% 流量优先走 Wi-Fi，仅在 Wi-Fi 带宽跑满（≥ 80% 基线）或延迟飙升时自动调用 5G 补速。
- **校园网认证检测**：强烈建议保持开启；遇到未登录的校园网/酒店 Wi-Fi 时自动切换至 5G 上网，同时保留认证页面可正常打开。
- **IPv6 保持蜂窝出口**：开启时保留 5G 原生 IPv6（5G 断线时自动临时屏蔽 LAN IPv6 防黑洞）；如果希望双栈下载网站也走 IPv4 双线叠加，可关闭此项。

---

## 使用注意与已知边界

1. **多连接叠加原理**：原生双 WAN 负载均衡按**连接（Flow）**分发，多线程下载（IDM、浏览器多线程、网盘、多连接测速、多任务并发）可显著叠加提速；单条 TCP 长连接受限于单条链路速率上限（单 TCP 聚合需额外 VPS + MPTCP/隧道方案，本插件刻意保持轻量零额外成本）。
2. **USB 共享 vs Wi-Fi 热点**：F50 Pro 的 Wi-Fi 中继（`wlan1`）与发射热点（`wlan0`）共享同一块无线射频硬件（`phy#0`）。通过 **USB 网络共享**连接电脑时可接近双线理论之和；通过 **Wi-Fi 热点**连接手机时因空口时分复用，实际叠加倍率会略低于 USB 模式，属硬件物理特性。
3. **跨运营商限制**：部分校园网/酒店 Wi-Fi 对外网代理节点路由较差或拦截公共 DoH，如遇到代理节点延迟变高，将工作模式切换为 **「仅直连叠加」** 即可完美解决。

---

## 目录结构

```text
f50pro-dualwan/
├── install.sh                                      # 幂等安装脚本（自动备份并注册 mu300 菜单与 ACL）
├── uninstall.sh                                    # 完整卸载与路由回滚脚本
├── README.md                                       # 使用说明
├── LICENSE                                         # MIT 许可证
├── docs/
│   └── ARCHITECTURE.md                             # 架构设计、nftables 链路与 OpenBox 标记协同说明
└── files/
    ├── etc/
    │   ├── config/dualwan                          # UCI 默认配置文件
    │   ├── hotplug.d/iface/95-unisoc-dualwan       # wan/wwan 接口事件热重载钩子
    │   └── init.d/dualwan                          # procd 服务脚本
    ├── usr/
    │   ├── libexec/rpcd/unisoc-dualwan             # ubus RPC 适配器
    │   ├── libexec/unisoc-modem/dualwan            # 核心双网调度、探活、测速引擎（Python 3）
    │   └── share/rpcd/acl.d/unisoc-dualwan.json    # RPCD 权限声明
    └── www/
        └── luci-static/resources/view/mu300/
            └── dualwan.js                          # LuCI 前端管理页面（适配 Aurora 主题）
```

---

## 技术文档与许可

- 详细数据流、标记位规划、策略路由表及故障切换状态机请参阅 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。
- 本项目基于 [MIT License](LICENSE) 开源。
