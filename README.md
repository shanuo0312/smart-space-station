# Smart Space Station Workbench

基于 `dsh-superagent` + 项目管理方案的 AI 工作台。它保留 Harness 原生模型执行路径，并通过统一 Executor Contract 接入 Codex、Claude Code、WorkBuddy 和 Cursor。

## 启动真实执行器

```bash
npm start
```

然后访问 `http://127.0.0.1:4317`。本地 Runtime 只监听 `127.0.0.1`，默认工作目录是项目根目录。

## macOS 桌面 App

Apple Silicon 安装包位于：

```text
release/Smart-Space-Station-0.4.0-arm64.dmg
```

打开 DMG 后，将 **Smart Space Station** 拖入“应用程序”。App 会自动启动和关闭内置 Local Runtime，不需要再打开终端运行 `npm start`。

首次通过 Codex 或 WorkBuddy 派发任务时，请在“系统设置 → 隐私与安全性 → 辅助功能”中允许 **Smart Space Station**。这是 App 自己的权限，和终端已有的权限相互独立。

原生菜单支持：

- 选择或打开当前 AI 任务工作目录；
- 重新加载、缩放与全屏；
- 直接打开 macOS 辅助功能设置。

重新构建安装包：

```bash
npm install
npm run desktop:dmg
```

当前实现会自动探测：

- `codex`：通过 macOS Desktop Bridge 把任务发送到 `smart-space-station` 项目中的既有 Chat，不调用 Codex CLI；按线程主题匹配，无法识别时固定路由到“000号员工”；
- `claude`：通过 `claude --print --output-format stream-json` 启动或恢复 Session；
- `workbuddy`：通过 macOS Desktop Bridge 操作 WorkBuddy 桌面端创建可见任务，不调用 CodeBuddy CLI；
- `cursor-agent`：自动探测 `~/.local/bin/cursor-agent`，通过 stream-json、Sandbox 与 Auto-review 接入；
- `dsh`：保留原生模型 Executor 槽位，通过 `SSS_DSH_COMMAND` 配置管理桥接程序。

运行检查：

```bash
npm run check
```

## 安全边界

- Runtime 不监听局域网地址，只允许本地页面和已配置的工作台托管域访问；
- Executor 使用参数数组启动，不经过 Shell 拼接；
- Codex 与 WorkBuddy 仅通过桌面 UI 派发，Desktop Bridge 串行创建任务；
- Claude Code 不使用 `dangerously-skip-permissions`；
- 默认只允许任务访问启动时指定的 Workspace；
- 本地任务状态以 `0600` 权限保存在 `~/.smart-space-station/tasks.json`。

如需允许多个工作目录：

```bash
SSS_ALLOWED_ROOTS="/path/project-a,/path/project-b" npm start
```

首次使用 Desktop Bridge，需要在 macOS“系统设置 → 隐私与安全性 → 辅助功能”中，为启动 Runtime 的终端应用授权。工作台检测到缺少权限时会显示 `needs_attention` 并提供设置入口。

Cursor Agent 首次接入需要运行：

```bash
cursor agent login
```

## 托管预览说明

托管站点用于查看工作台与 Executor Registry。浏览器中的托管 HTTPS 页面不会直接控制你的 Mac；要执行真实任务，必须打开本地 Runtime 提供的 `http://127.0.0.1:4317` 工作台。
