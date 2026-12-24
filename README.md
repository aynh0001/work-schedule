# 工作日程 · WorkNote

记录「某天几点到几点做什么」的桌面小工具：桌面便签常驻贴着、到点自动弹窗响铃提醒，不怕忘。基于 Electron。

## 功能

**桌面便签（常驻置顶）**
- 无边框透明小窗贴在桌面右侧，可拖动、可置顶/取消置顶，位置记住；窗口高度自适应内容，收起后成一条小横条显示下一项。
- 只列未完成且未过期的待办（今天剩余 + 未来 60 天内，最多 8 条），显示起止时间、日期、标题、联系人/地点；点方框打勾，点文字打开主窗口。
- 「＋ 记一条待办」支持选日期、时间、事项、联系人/地点，时间撞车会二次确认；4 套配色（雾蓝/薄荷青/樱花粉/暖阳黄）可切换。

**到点提醒**
- 每条可设提醒提前量（15/30/60/120 分钟或不提醒，默认 30 分钟），并可单独开关声音提醒。
- 声音提醒可单独设置提前多久开始响铃：5 / 10 / 15 / 30 分钟、1 / 2 小时（默认 30 分钟），快速记录和新增/编辑弹窗里都能改；关闭声音提醒或选「不提醒」时该选项自动置灰。
- 到设定的提前量就弹窗 + 三连音铃声，未点完成每 3 分钟重复，结束后 30 分钟内仍重复；点「标记完成」才停铃。提醒窗置顶不抢焦点。

**主窗口**
- 今日时间轴（按真实时间比例）、月历、全部/已完成/已过期列表、快速记录、重复规则（不重复/每天/每周/每月）、搜索；托盘可显示/收起便签、开关设置、退出（关主窗口仅隐藏到托盘，程序继续提醒）。

**设置**：显示桌面便签 / 便签置顶 / 开机自动启动，即时生效并自动保存。

界面截图见 `shots/`（由 `npm run shots` 自动截取）。

## 运行

需要 Node.js 18+（验证环境 Node 22 / Electron 33）。

```bash
npm install
npm start            # Windows / macOS
npm run start:linux  # Linux
```

内网 Electron 二进制下载失败时，可加镜像：`ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/" npm install`（Windows PowerShell 用 `$env:ELECTRON_MIRROR=...`）。首次启动带 10 条示例安排，可在托盘或右下角一键清空。

## 装到应用菜单（Linux）

普通用户即可安装，无需 root：

```bash
npm run install:linux     # 安装/覆盖更新
npm run uninstall:linux   # 卸载，保留用户数据
```

程序装在 `~/apps/work-schedule/`，菜单入口 `~/.local/share/applications/work-schedule.desktop`，如需换目录用 `INSTALL_DIR=~/somewhere bash scripts/install-linux.sh`。

## 测试与打包

```bash
node scripts/unit-test.js   # 单元测试（55 项：存储 / 时间工具 / 铃声 WAV）
npm run test                # 单测 + Electron 端到端 243 项（独立测试数据目录，不动真实数据）
npm i -D electron-builder
npx electron-builder --win portable     # Windows 单文件 exe
npx electron-builder --linux AppImage   # AppImage
```

## 数据存哪

本机 JSON，不联网：Windows `%APPDATA%\工作日程\data.json`、Linux `~/.config/工作日程/data.json`、macOS `~/Library/Application Support/工作日程/data.json`。备份或换电脑拷这一个文件即可。写入采用临时文件原子替换，损坏时自动备份为空数据启动。

## 目录结构

```
src/main.js          主进程：窗口、提醒调度、托盘、IPC、JSON 读写
src/preload.js       安全桥
src/store.js         数据读写 + 首次示例数据
src/renderer/        便签(note)、提醒(toast)、主窗口(index) 界面与共用工具
assets/              图标与铃声 chime.wav
scripts/             测试、铃声生成、自动截图、安装脚本
shots/               界面截图
```

## 已知说明

- 便签/弹窗用透明无边框窗口，Linux 需桌面开启合成器（主流发行版默认开启）。
- 极少数 Linux 桌面无系统托盘时，关闭主窗口会直接退出程序；便签仍可正常使用。
- 关机期间错过的提醒不补弹；超期未完成在主窗口标红，桌面便签只显示未过期项。
- 响铃取决于系统音量/静音状态；重复间隔、响铃时长、声音默认提前量集中在 `src/main.js` 顶部，每条任务的声音提前量存在数据文件的 `soundLead` 字段（分钟）。
