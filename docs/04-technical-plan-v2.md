# Smart Space Station 技术方案 v0.2

> 版本：0.2  
> 日期：2026-11-04  
> 主题：本地 Codex、Claude Code、WorkBuddy 等 AI 工具的统一控制面

## 一、项目描述

| 字段 | 内容 |
|---|---|
| 项目名称 | Smart Space Station |
| 需求目标 | 用户只与工作台沟通，由工作台向多个 AI 工具分发任务并统一管理 |
| 核心模块 | Desktop、Control Plane、Task Scheduler、Context Service、Executor Adapters、Project Views |
| 首批执行器 | Codex、Claude Code、WorkBuddy |
| 部署形态 | macOS 本地优先；后续支持远程 Runner 与团队服务端 |
| 核心质量 | 多任务、连续性、可恢复、可观测、可授权、可替换 |

### 1.1 关键架构决策

1. **工作台持有任务真相**：项目、Task、Run、Context、Artifact 和 Progress 存储在工作台；厂商 Session 只作为外部执行状态。
2. **统一 Adapter，不统一抹平能力**：提供共同生命周期协议，同时通过 Capability 描述厂商差异。
3. **本地优先双进程**：Tauri Desktop 负责 UI，本地 `stationd` 负责调度、持久化和子进程；关闭 UI 不终止任务。
4. **SQLite 事件日志起步**：单用户 MVP 不引入 Redis、NATS 和 Temporal；使用 SQLite WAL、Durable Queue 和 Lease 实现恢复。
5. **厂商原生会话 + 标准 Context Pack 双轨**：同一任务优先 resume，跨工具依靠 Handoff Package。
6. **事件标准化**：所有执行器输出转换为统一事件，项目视图只读取标准事件和投影表。
7. **编码任务默认 worktree 隔离**：多任务不能直接并发写同一工作目录。

## 二、总体架构

```mermaid
flowchart TB
    subgraph DESKTOP[Smart Space Station Desktop]
        UI[Command Center / Portfolio / Project Cockpit]
        BFF[Local API + SSE]
    end

    subgraph CONTROL[stationd 本地控制面]
        ROUTER[Intent Router]
        PM[Project & Task Manager]
        CTX[Context Service]
        SCHED[Durable Scheduler]
        REG[Executor Registry]
        NORM[Event Normalizer]
        APPROVAL[Approval & Policy]
        ART[Artifact Indexer]
        PROJ[Read Model Projector]
    end

    subgraph ADAPTERS[Executor Adapters]
        CODEX[Codex Adapter]
        CLAUDE[Claude Adapter]
        WB[WorkBuddy Adapter]
        SDK[Future Adapter SDK]
    end

    subgraph EXECUTORS[执行器]
        CA[Codex app-server / SDK / exec]
        CC[Claude Agent SDK / CLI]
        WBA[WorkBuddy Local Assistant / Cloud Task / ACP]
    end

    subgraph LOCAL[本地基础设施]
        DB[(SQLite WAL)]
        FS[(Projects / Worktrees / Artifacts)]
        KEY[macOS Keychain]
        LOG[OTel Logs / Traces]
    end

    UI --> BFF --> ROUTER
    ROUTER --> PM --> SCHED --> REG
    PM --> CTX
    REG --> CODEX --> CA
    REG --> CLAUDE --> CC
    REG --> WB --> WBA
    REG --> SDK
    ADAPTERS --> NORM --> PM
    NORM --> APPROVAL
    NORM --> ART
    NORM --> PROJ --> BFF
    CONTROL --> DB
    SCHED --> FS
    ADAPTERS --> KEY
    CONTROL --> LOG
```

### 2.1 进程模型

| 进程 | 生命周期 | 职责 |
|---|---|---|
| Desktop UI | 用户打开期间 | 交互、任务视图、审批和 Artifact 预览 |
| `stationd` | 登录后常驻 | 路由、调度、持久化、恢复、Adapter 管理 |
| Adapter Child | 按需或常驻 | 与具体 AI 工具通信，隔离崩溃和协议变化 |
| Executor Process | 厂商决定 | Codex app-server、Claude Code、WorkBuddy 客户端/云任务 |

UI 通过 Unix Domain Socket 或仅绑定 `127.0.0.1` 的本地 API 与 `stationd` 通信。API 使用一次性启动令牌；不暴露到局域网。

## 三、统一执行器协议

### 3.1 Adapter 接口

```ts
interface ExecutorAdapter {
  readonly type: ExecutorType;

  probe(): Promise<ExecutorHealth>;
  capabilities(): Promise<ExecutorCapabilities>;

  start(input: StartSessionInput): AsyncIterable<ExecutorEvent>;
  resume(input: ResumeSessionInput): AsyncIterable<ExecutorEvent>;
  send(input: SendInput): Promise<void>;
  approve(input: ApprovalDecision): Promise<void>;
  interrupt(input: InterruptInput): Promise<void>;
  cancel(input: CancelInput): Promise<void>;

  snapshot(sessionRef: ExternalSessionRef): Promise<ExecutorSnapshot>;
  listExternalTasks?(cursor?: string): Promise<ExternalTaskPage>;
}
```

### 3.2 Capability 描述

```ts
interface ExecutorCapabilities {
  modes: Array<'coding' | 'research' | 'office' | 'browser' | 'media'>;
  session: {
    persistent: boolean;
    resume: boolean;
    fork: boolean;
  };
  events: {
    streaming: boolean;
    structuredProgress: boolean;
    approvals: boolean;
    usage: boolean;
  };
  workspace: {
    localFiles: boolean;
    worktree: boolean;
    sandbox: boolean;
  };
  concurrency: {
    maxSessions?: number;
    background: boolean;
  };
}
```

Router 只能根据 Capability 选择执行器，禁止假设每个执行器都支持 fork、流式进度或同一种审批方式。

### 3.3 标准事件

```ts
type ExecutorEvent =
  | { type: 'session.started'; sessionRef: ExternalSessionRef }
  | { type: 'run.started'; at: string }
  | { type: 'plan.updated'; steps: PlanStep[] }
  | { type: 'progress'; message: string; evidence?: Evidence[] }
  | { type: 'tool.started'; tool: string; callId: string }
  | { type: 'tool.completed'; callId: string; outcome: string }
  | { type: 'approval.requested'; request: NormalizedApproval }
  | { type: 'question.requested'; question: NormalizedQuestion }
  | { type: 'artifact.created'; artifact: ArtifactRef }
  | { type: 'usage.updated'; usage: Usage }
  | { type: 'run.waiting'; reason: string }
  | { type: 'run.completed'; summary: string }
  | { type: 'run.failed'; error: NormalizedError };
```

每个事件具有 `eventId`、`taskId`、`runId`、`executorType`、`externalSessionId`、`sequence` 和 `occurredAt`。`eventId` 与外部事件 ID 用于去重。

## 四、三个首批 Adapter

### 4.1 Codex Adapter

优先级：

1. **Codex app-server**：长期会话、流式事件、审批、取消和恢复；
2. **Codex SDK**：适合应用内程序化任务；
3. **`codex exec`**：一次性、非交互和兼容模式。

OpenAI 官方说明 app-server 支持应用创建 Thread、启动 Turn、接收事件、处理审批、保持会话并恢复；本地协议通过标准输入输出交换消息。[Codex as a platform](https://developers.openai.com/blog/codex-as-a-platform) [Codex app-server](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)

映射：

| 工作台 | Codex |
|---|---|
| Executor Session | thread ID |
| Run | turn |
| resume | `thread/resume` 后 `turn/start` |
| progress | item / agent message events |
| approval | app-server approval request |
| completed | `turn/completed` 且 status=`completed` |

实现要求：

- 每个 Task 保存稳定 thread ID；
- 每个 Run 使用独立 turn ID；
- Adapter 进程退出后可重启 app-server 并 resume；
- 编码任务启动前将 Task worktree 作为工作目录；
- 不把 Codex 的本地历史当作工作台唯一真相。

### 4.2 Claude Adapter

优先级：

1. **Claude Agent SDK**：TypeScript/Python 可编程集成；
2. **Claude Code CLI**：`-p` + JSON/stream-json 输出的兼容模式；
3. **Claude background sessions**：在用户本机版本支持时接入监控与恢复。

Claude 官方文档显示 Agent SDK 提供内置工具、权限、Session、流式输出、Hooks、MCP 和上下文管理；CLI 支持按 Session ID 恢复。[Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) [Claude Code CLI](https://code.claude.com/docs/en/cli-reference)

映射：

| 工作台 | Claude |
|---|---|
| Executor Session | Claude session ID |
| resume | SDK resume / `claude -r <session>` |
| progress | SDK stream / CLI stream-json |
| approval | SDK permission callback / CLI permission event |
| completed | SDK result / CLI process result |

授权边界：个人本地版可以调用用户已安装并登录的 Claude Code，或使用用户自备 API Key。若未来向第三方用户提供托管产品，不能假设可以转售或代理用户的 claude.ai 登录与额度；Claude 官方要求未经批准的第三方使用 API Key 认证方案。

### 4.3 WorkBuddy Adapter

支持两条路径：

1. **本地助理**：查询 PC 助理在线状态、发消息、增量轮询消息历史、回答 AskQuestion/工具审批；
2. **云端任务**：创建和查询 Task，通过 ACP 实时双向通信，并同步计划、任务、媒体和总结等会话产物。

WorkBuddy 官方 API 已公开 OAuth 2.1、本地助理、云端任务和 ACP 能力。[WorkBuddy Open API](https://open.workbuddy.cn/docs/openapi)

映射：

| 工作台 | WorkBuddy |
|---|---|
| Executor Session | local message thread 或 cloud `task_id` |
| start | localassistant message / `POST /openapi/v2/tasks` |
| progress | message history polling / ACP events / task status |
| approval | `permission_response` |
| artifact | 会话产物 API |
| completed | cloud task `completed` 或本地助理完成消息 |

注意事项：

- OAuth token 和 refresh token 存入 Keychain；
- WorkBuddy 文档中的 token exchange 使用 `client_secret`，生产桌面应用不能把 secret 固化在客户端，需使用安全 Token Broker 或平台支持的公开客户端流程；
- 本地助理离线时根据策略切换云端任务或将 Task 标记为等待执行器；
- 消息轮询使用增量 cursor，并对 message ID 去重。

## 五、任务与上下文连续性

### 5.1 任务身份解析

Router 先执行确定性规则，再做语义匹配：

1. UI 当前 Task、引用或回复关系；
2. 用户显式任务名/编号；
3. 当前 Project 与最近活跃 Task；
4. 代码实体、Issue、PR、文件路径和业务对象；
5. 意图相似度、时间衰减和任务状态。

```ts
interface TaskMatchScore {
  explicitReference: number;
  projectMatch: number;
  entityOverlap: number;
  intentSimilarity: number;
  recency: number;
  statusCompatibility: number;
}
```

- 总分 ≥ 0.85：自动续接；
- 0.60–0.85：展示最多两个候选让用户确认；
- < 0.60：创建新 Task。

这些阈值为初始值，后续用真实纠正数据校准。

### 5.2 Canonical Context Pack

```json
{
  "project": {
    "summary": "...",
    "repositories": [],
    "instructions": [],
    "glossary": [],
    "decisions": []
  },
  "task": {
    "objective": "...",
    "nonGoals": [],
    "acceptanceCriteria": [],
    "dependencies": [],
    "constraints": []
  },
  "execution": {
    "completedSteps": [],
    "currentPlan": [],
    "checkpoints": [],
    "failedAttempts": [],
    "openQuestions": []
  },
  "artifacts": [],
  "recentMessages": [],
  "permissions": {},
  "budget": {}
}
```

Context Pack 有版本号和内容哈希。每次 Run 记录使用的版本，确保可以复盘“执行器当时看到了什么”。大文件仅保存引用和摘要，按权限检索，不直接塞入 Prompt。

### 5.3 Continuity 决策

```mermaid
flowchart TD
    A[收到用户消息] --> B{匹配已有 Task?}
    B -->|否| C[创建 Task + Context Pack]
    B -->|是| D{原 Session 可恢复?}
    D -->|是| E[Resume 原执行器 Session]
    D -->|否| F{允许迁移?}
    F -->|否| G[等待执行器或请求用户]
    F -->|是| H[生成 Handoff Package]
    H --> I[选择新执行器并创建 Session]
    C --> J[选择执行器]
    E --> K[创建新 Run]
    I --> K
    J --> K
```

### 5.4 任务族

同类任务通过 `TaskFamily` 复用稳定规则：

- `project_id + task_type + domain_scope` 形成默认族键；
- 保存模板、验收标准、偏好执行器和成功 Handoff；
- 不共享未验证的临时发现；
- 用户可取消归族或把某条决策提升为项目级记忆。

## 六、多任务调度

### 6.1 Durable Scheduler

SQLite 表驱动队列保存 Task Run：`queued → leasing → running → waiting → terminal`。`stationd` 使用带过期时间的 Lease 获取任务，崩溃后 Lease 到期，Run 进入恢复检查而不是直接重做。

调度因子：

- Task 优先级与截止时间；
- Project 和 Workspace 并发上限；
- Executor 在线状态与并发槽位；
- 依赖 DAG；
- 资源锁；
- 用户指定执行器；
- 预算和安全策略。

### 6.2 资源隔离

| 资源 | 隔离策略 |
|---|---|
| Git 仓库 | 每个编码 Task 独立 worktree 和分支 |
| 普通目录 | Task 临时目录 + 允许路径清单 |
| 文件 | 写锁；只读任务可共享 |
| 外部文档 | 资源版本或 ETag 乐观锁 |
| 端口 / 服务 | Task 级端口租约 |
| 凭证 | Adapter 最小权限引用，不复制到 Context |

### 6.3 冲突处理

- 调度前检测资源锁；
- 工作中监控基线版本变化；
- 合并前执行 rebase、测试和冲突检测；
- 冲突可创建独立 Resolve Task；
- 未知副作用不自动重试，先通过外部系统查询实际状态。

## 七、统一项目管理投影

### 7.1 状态规范

```ts
type TaskStage =
  | 'inbox'
  | 'planned'
  | 'queued'
  | 'running'
  | 'waiting_input'
  | 'waiting_approval'
  | 'waiting_review'
  | 'blocked'
  | 'completed'
  | 'failed'
  | 'cancelled';
```

厂商状态映射示例：

| 统一状态 | Codex | Claude | WorkBuddy |
|---|---|---|---|
| running | turn in progress | SDK/CLI running | planning / working |
| waiting_input | request user input | permission/input callback | pending / AskQuestion |
| waiting_approval | approval event | permission callback | permission request |
| completed | turn completed | result completed | completed |
| failed | turn failed | process/SDK error | failed |

### 7.2 事实进度

`progress_percent` 只在任务存在显式计划步骤时计算：

```text
进度 = 已完成步骤权重 / 总步骤权重
```

步骤只能被以下证据完成：

- 测试或检查命令成功；
- 目标文件或提交存在；
- 外部 API 返回成功；
- Artifact 已生成并通过验证；
- 用户确认完成。

没有计划步骤时只展示 Stage、已持续时间、最近证据和 ETA 区间，不展示伪精确百分比。

### 7.3 Read Model

事件日志投影为：

- `portfolio_summary`：项目健康度和风险；
- `project_board`：Task 状态、优先级和负责人执行器；
- `task_timeline`：消息、事件、审批和 Artifact；
- `executor_load`：在线、槽位、成功率和延迟；
- `attention_inbox`：等待人的事项；
- `cost_summary`：项目、任务和执行器维度的成本。

投影可从事件日志重建，避免 UI 直接拼接三种执行器的原始状态。

## 八、领域模型与数据

### 8.1 核心实体

| 实体 | 关键字段 |
|---|---|
| Project | id、name、root_paths、status、context_version |
| Goal | id、project_id、title、success_criteria、due_time |
| Task | id、project_id、goal_id、family_id、stage、priority、objective |
| TaskDependency | task_id、depends_on_task_id、type |
| Run | id、task_id、executor_id、status、lease、context_version |
| Executor | id、type、mode、health、capabilities、concurrency_limit |
| ExecutorSession | run/task、external_session_id、resume_token_ref、status |
| ContextVersion | scope、version、content_ref、hash |
| Event | event_id、task_id、run_id、type、sequence、payload |
| Artifact | task_id、run_id、type、uri、hash、validation_status |
| Approval | task_id、external_request_id、risk、status、expires_at |
| ResourceLock | resource_key、owner_run_id、lease_until |

### 8.2 ER 图

```mermaid
erDiagram
    PROJECT ||--o{ GOAL : contains
    PROJECT ||--o{ TASK : owns
    GOAL ||--o{ TASK : organizes
    TASK ||--o{ TASK_DEPENDENCY : has
    TASK ||--o{ RUN : attempts
    TASK ||--o{ CONTEXT_VERSION : versions
    RUN }o--|| EXECUTOR : uses
    RUN ||--|| EXECUTOR_SESSION : binds
    RUN ||--o{ EVENT : emits
    RUN ||--o{ ARTIFACT : produces
    RUN ||--o{ APPROVAL : requests
    RUN ||--o{ RESOURCE_LOCK : holds
```

MVP 使用 SQLite；团队版迁移 PostgreSQL。表必须包含创建、修改和逻辑删除等审计字段，业务唯一键和 `update_time` 建索引。事件表按 `task_id, sequence` 唯一，并对 `external_event_id` 去重。

## 九、本地 API

| 方法 | 地址 | 用途 |
|---|---|---|
| POST | `/api/v1/commands` | 统一自然语言命令入口 |
| GET | `/api/v1/projects` | Portfolio 项目列表 |
| GET | `/api/v1/projects/{id}/board` | 项目任务看板 |
| POST | `/api/v1/tasks` | 显式创建任务 |
| GET | `/api/v1/tasks/{id}` | 获取任务详情 |
| POST | `/api/v1/tasks/{id}/messages` | 续接任务 |
| POST | `/api/v1/tasks/{id}/runs` | 启动或重新执行 |
| POST | `/api/v1/tasks/{id}/migration` | 更换执行器 |
| POST | `/api/v1/tasks/{id}/cancellation` | 取消任务 |
| POST | `/api/v1/approvals/{id}/decision` | 处理审批 |
| GET | `/api/v1/executors` | 执行器状态与能力 |
| GET | `/api/v1/events/stream` | SSE 实时事件 |

命令响应示例：

```json
{
  "code": 202,
  "message": "accepted",
  "data": {
    "commandId": "cmd_01J...",
    "matchedTaskId": "task_01J...",
    "action": "resume",
    "executor": "claude",
    "reason": "explicit task reference and resumable session"
  },
  "traceId": "01J..."
}
```

所有改变状态的接口接受 `Idempotency-Key`；Task 和 Project 更新使用乐观锁版本号。

## 十、安全与认证

- Codex、Claude、WorkBuddy 凭证存入 macOS Keychain，不进入 SQLite、日志或 Context Pack；
- Adapter 子进程只接收所需凭证引用或短期令牌；
- 本地 API 只监听 Unix Socket/loopback，使用启动令牌和 CSRF 防护；
- 每个 Task 有 Mandate：允许目录、工具、网络、预算和审批点；
- 工作台策略与执行器原生权限双重生效，以更严格者为准；
- Shell、文件写入、外部发送、合并和删除事件全部审计；
- 跨执行器 Handoff 前做密钥和敏感信息扫描；
- 插件采用签名清单、进程隔离和显式 Capability 授权；
- 支持全局暂停、执行器停用和 Task Kill Switch。

## 十一、可靠性与可观测性

### 11.1 恢复

- 事件先持久化再更新投影；
- Adapter 消息按外部 ID 和 sequence 去重；
- Run 使用 Lease，`stationd` 崩溃后进入 reconcile；
- reconcile 先查询外部 Session，再决定 resume、完成、失败或人工核验；
- 外部副作用状态不明时标记 `unknown`，禁止直接重试；
- SQLite 定期在线备份，Artifact 使用内容哈希校验。

### 11.2 指标

- `task_route_total{executor,reason}`；
- `task_resume_success_rate{executor}`；
- `task_migration_total{from,to,outcome}`；
- `executor_session_active{executor}`；
- `executor_event_lag_seconds{executor}`；
- `resource_lock_wait_seconds`；
- `context_pack_tokens{scope}`；
- `task_progress_staleness_seconds`；
- `human_tool_switch_total`；
- `duplicate_side_effect_total`。

### 11.3 测试

- Adapter Contract Test：start、stream、resume、approve、interrupt、cancel、failure；
- Recorded Event Replay：协议升级回归；
- Crash Test：强杀 UI、stationd、Adapter、Executor 后恢复；
- Concurrency Test：同项目多 worktree、资源锁、依赖 DAG；
- Context Test：同任务续接、同类任务复用、跨工具迁移；
- Security Test：Prompt Injection、越权目录、密钥泄漏和恶意插件；
- Golden Tasks：固定编码、调研和办公任务比较各执行器质量。

## 十二、工程结构

```text
smart-space-station/
├── apps/
│   ├── desktop/                 # Tauri shell
│   ├── web-ui/                  # React UI
│   └── stationd/                # 本地常驻控制面
├── packages/
│   ├── domain/                  # Project/Task/Run/Context 状态机
│   ├── application/             # Commands, queries, scheduler
│   ├── contracts/               # API 和标准事件 schema
│   ├── context-engine/          # 匹配、压缩、Handoff
│   ├── executor-sdk/            # Adapter SDK
│   ├── persistence-sqlite/      # Event store 和 read models
│   └── observability/
├── adapters/
│   ├── codex/
│   ├── claude/
│   └── workbuddy/
├── native/
│   ├── macos-keychain/
│   └── process-supervisor/
└── docs/
```

## 十三、实施顺序

| 阶段 | 周期建议 | 交付和退出条件 |
|---|---|---|
| P0 Adapter Spike | 2 周 | 三个执行器均跑通 start、event、resume、cancel、artifact；否则不进入 UI 开发 |
| Sprint 1 Control Plane | 2 周 | Task/Run 状态机、SQLite 事件、stationd、Codex Adapter |
| Sprint 2 Multi Adapter | 2 周 | Claude 与 WorkBuddy Adapter、统一事件、Executor Registry |
| Sprint 3 Continuity | 2 周 | Task 匹配、Context Pack、Session resume、Handoff |
| Sprint 4 Multi-task | 2 周 | Durable Scheduler、并发槽位、worktree、资源锁、依赖 |
| Sprint 5 Project Views | 2 周 | Command Center、Portfolio、Cockpit、Inbox、事实进度 |
| Sprint 6 Hardening | 2 周 | 崩溃恢复、审计、成本、红队、安装和升级 |

### P0 必须验证的风险

1. Codex app-server 当前版本的事件和审批协议能否覆盖所需 UI；
2. Claude SDK/CLI 在本地用户认证条件下的授权与分发限制；
3. WorkBuddy 开放平台应用资质、所需 scope、OAuth 桌面端安全流程和 ACP 稳定性；
4. 三个执行器对暂停、取消、恢复和产物的语义差异；
5. 同项目多 worktree 与各执行器自身目录规则是否兼容。

## 十四、架构演进

MVP 保持单机、单用户、SQLite。团队版按压力拆分：

```text
SQLite Durable Scheduler  -> PostgreSQL + Temporal
Local Event Bus           -> NATS JetStream
Local stationd            -> Control Plane + Remote Runners
macOS Keychain            -> Vault / KMS
Local Artifact Store      -> S3 / MinIO
```

Executor Adapter、标准事件、Context Pack 和领域状态机保持不变，避免为了云化重写产品核心。

## 十五、评审结论建议

推荐批准以下方向进入 P0：

- 产品定位改为“多 AI 工具统一控制面”，不再把 Worker 等同于工作台自建模型会话；
- 桌面本地优先，工作台持有任务与上下文真相；
- Codex app-server、Claude Agent SDK、WorkBuddy Open API 作为首批三条正式集成路径；
- 在 P0 证明三种工具的连续性和生命周期控制后，再投入完整项目管理 UI。

下一步产物应为：Adapter Contract v1、标准事件 Schema、SQLite DDL、P0 验证脚本、Command Center 线框图和可执行开发 Backlog。
