# AgentWatch

本地只读监控工具，用来盯住 **TEC OCular Agent** 与 **360 天擎 EDR** 这两套企业终端管控软件：有远程协助、截屏、监听端口或外部入站连接等“远程监控迹象”时提醒你，而不是静默执行。

> 仅对 TEC / 360 做用户态只读观察，不修改、不阻止、不绕过它们，也看不到内核驱动内部行为与 TLS 内容。

## 功能

### 监控范围
- **高风险远程工具进程**：`svctrl`、`svctrl_xp`、`cpsc`、`cysc`、`remotecptip`、`360ScreenCapture`、`360ScreenTracing`、`TSecuDesktopReceiver` 启动时立即提醒，并采集完整路径与命令行参数。
- **TEC / 360 核心进程**：`wrdlv4`、`sdhelper2`、`360EDRSensor`、`360epp`、`360Tray`、`360qbus`、`ZhuDongFangYu` 等启动/退出只记录日志，不弹卡片打扰。
- **管理连接**：到 `192.168.0.20:80`、`192.168.0.20:8081`、`192.168.0.81:8237` 的新连接提醒。
- **远程监控迹象**：
  - TEC/360 进程新开监听端口 → 提醒
  - 非本机地址主动连入 TEC/360 进程（入站连接）→ 提醒，例如“有人从 x.x.x.x:端口 连进了 某进程（PID，本地端口）”
  - 高风险进程对外连接 → 提醒
- **服务与驱动状态**：5 个 360 服务和 TEC/360 关键驱动的上线/变化/消失只记日志。

### 提醒方式
- 右下角**自绘置顶提醒卡片**（高风险红色 / 提醒黄色），不依赖 Windows 通知设置
- **Win32 `MessageBeep` 提示音**（失败时回退系统提示音）
- 托盘图标短时变红
- 设置页“发送测试提醒”按钮可随时自测

### 界面
- **概览**：TEC / 360 连接状态、当前活跃连接（进程 / PID / 方向 / 远端 / 端口）、最近事件、服务与驱动状态
- **事件**：级别/类型筛选、搜索、展开详情、已读/未读与侧栏角标、导出 JSON/CSV
- **规则**：配置高风险进程、核心进程、管理端点、服务/驱动、轮询间隔
- **设置**：提醒卡片、提示音、关闭最小化到托盘、开机自启、深色/浅色主题、测试提醒

### 运行与系统集成
- 托盘菜单：显示主窗口 / 暂停恢复监控 / 打开日志目录 / 退出
- 关闭窗口时销毁窗口释放内存，点托盘再重建；开机自启 `--hidden` 不创建窗口
- 单实例运行
- 日志 `logs/events.jsonl`（JSONL，10MB 轮转，保留最近 5 份），每分钟心跳

## 下载与使用

### 直接使用（推荐）
从 [Releases](https://github.com/jiangzhufang/AgentWatch/releases) 下载：
- `AgentWatch-Setup-1.0.1.exe`：NSIS 安装包，按用户安装，可选安装目录
- `AgentWatch-Portable-1.0.1.exe`：便携版；`settings.json`、`logs/`、`runtime/` 保存在 exe 同目录

启动后窗口最小化/关闭会进入托盘继续监控；在“设置”里可开启“开机自动启动”。安装包未做代码签名，首次运行如出现 SmartScreen 提示，选择“仍要运行”即可。

### 从源码运行
要求 Windows 10/11 x64、Node.js 22+：

```powershell
npm install
npm run build
npm start
```

也可以双击 `start.cmd`。开发模式：

```powershell
npm run dev
```

### 打包
如果 GitHub 下载慢，可先设置镜像：

```powershell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
npm run dist
```

产物在 `release/`：NSIS 安装包和便携版。

## 怎么测试
1. 打开 `设置` → `测试提醒` → `发送测试提醒`，确认右下角出现提醒卡片并有提示音。
2. 或先关闭所有记事本，在 `规则` → `高风险进程` 加一行 `notepad` 并保存，再打开记事本；1–2 秒内应出现红色高风险事件、提醒卡片和提示音。测完删掉该行并保存。
3. 概览页“当前活跃连接”可看到 360 / TEC 的管理连接；事件页可筛选、点开标记已读、导出 JSON/CSV。

## 配置说明
配置文件是程序同目录的 `settings.json`（首次启动生成），建议在“规则/设置”页修改；默认值见 [`shared/default-settings.json`](shared/default-settings.json)。

主要字段：
- `highProcesses`：高风险进程名列表（不含 `.exe`）
- `agentProcesses`：核心 agent 进程名列表（只记日志）
- `managementEndpoints`：管理服务器地址与端口（`{ address, port }`）
- `services` / `drivers`：只记日志的服务与驱动名单
- `processIntervalMs`（默认 1000）、`networkIntervalMs`（2000）、`serviceIntervalMs`（30000）、`heartbeatIntervalMs`（60000）
- `notify`、`sound`、`minimizeToTray`、`autoStart`、`theme`（`dark` / `light`）

## 能力边界
- 仅用户态只读轮询：看不到常驻进程内部静默截屏、读剪贴板、读文件、读内存；看不到管理端复用已有管理连接下发的指令；看不到内核驱动内部行为与 TLS 内容；不能阻止或修改两套 agent。
- 依赖 Windows API 与 `koffi`；`koffi` 不可用时引擎退回 `tasklist` / `netstat`。
- TEC / 360 的自保护可能拦截程序或改变行为；请只在你有权管理的设备上使用，并遵守所在组织规定。

## 项目结构

```text
electron/        Electron 主进程、监控引擎、Win32 API、preload、提醒卡片
src/             React 界面与 mock 数据
shared/          默认配置
assets/          托盘图标
package.json     脚本与 electron-builder 配置
start.cmd        源码模式双击启动脚本
settings.json    本地配置（运行时生成，已在 .gitignore）
logs/            事件日志（已在 .gitignore）
runtime/         Chromium 运行时数据（已在 .gitignore）
legacy/          旧 PowerShell 脚本（本地归档，已在 .gitignore）
```

## 技术栈与版本
- Electron 45.8.1 + React 19 + Vite 8 + koffi 3.5.1
- 当前版本：**1.0.1**
- 许可证：ISC（见 `package.json`）
