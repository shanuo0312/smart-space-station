# Smart Space Station Workbench

基于 `dsh-superagent` + 项目管理方案的 AI 工作台。它保留 Harness 原生模型执行路径，并通过统一 Executor Contract 接入 Codex、Claude Code 和 WorkBuddy。

## 启动真实执行器

```bash
npm start
```

然后访问 `http://127.0.0.1:4317`。本地 Runtime 只监听 `127.0.0.1`，默认工作目录是项目根目录。

当前实现会自动探测：

- `codex`：通过 `codex exec --json --approve-for-me` 启动或恢复 Thread；该选项由 Codex 在 `workspace-write` 沙箱内自动审查审批；
- `claude`：通过 `claude --print --output-format stream-json` 启动或恢复 Session；
- `workbuddy`：通过 `SSS_WORKBUDDY_COMMAND` 或 PATH 中的 `workbuddy` 接入；
- WorkBuddy 桌面版：自动探测应用内置的 `codebuddy` CLI，并启用其 `lite-wb` Headless Bundle；
- `cursor-agent`：自动探测 `~/.local/bin/cursor-agent`，通过 stream-json、Sandbox 与 Auto-review 接入；
- `dsh`：保留原生模型 Executor 槽位，通过 `SSS_DSH_COMMAND` 配置管理桥接程序。

运行检查：

```bash
npm run check
```

## 安全边界

- Runtime 不监听局域网地址，不提供跨域写接口；
- Executor 使用参数数组启动，不经过 Shell 拼接；
- Codex 不使用 `dangerously-bypass-approvals-and-sandbox`；
- Claude Code 不使用 `dangerously-skip-permissions`；
- 默认只允许任务访问启动时指定的 Workspace；
- 本地任务状态以 `0600` 权限保存在 `~/.smart-space-station/tasks.json`。

如需允许多个工作目录：

```bash
SSS_ALLOWED_ROOTS="/path/project-a,/path/project-b" npm start
```

WorkBuddy 桌面登录与内置 CLI 登录可能相互独立。如任务显示 `needs_attention`，运行：

```bash
CODEBUDDY_FORCE_LITE_WB_BUNDLE=1 "/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/bin/codebuddy"
```

然后在交互界面执行 `/login`。Cursor Agent 首次接入需要运行：

```bash
cursor agent login
```

## 托管预览说明

托管站点用于查看工作台与 Executor Registry。浏览器中的托管 HTTPS 页面不会直接控制你的 Mac；要执行真实任务，必须打开本地 Runtime 提供的 `http://127.0.0.1:4317` 工作台。
