# Smart Space Station 技术方案 v0.3

> 版本：0.3  
> 日期：2026-11-04  
> 主题：在 dsh-superagent 核心之上增加原生项目管理

## 一、项目描述

| 字段 | 内容 |
|---|---|
| 基础系统 | DeepSeek `dsh-superagent-prototype` / DeepSeek Harness Bundle |
| 核心目标 | 保留主动 Agent 和 Router–Worker 架构，增加 Project、Milestone、Plan Item、Dependency 和 Portfolio |
| 不变核心 | Source、Trigger、Thread、Eval、Policy、Mandate、Ticket、Assignment、Subscription、Effect、Outbox |
| 新增模块 | Project Domain、Project Source、Resolver、Context、Planner、Projector、Portfolio UI |
| 数据存储 | 延续单 SQLite Store，增加项目表与工作集索引 |
| 交付形态 | DeepSeek Harness 中的扩展 Bundle 与 Superagent Panel |

### 1.1 前提与风险

官方 README 明确说明 `dsh-superagent` 是研究原型，不是生产产品，且公开代码与内部实现及设计文章并不完全相同。因此建议：

1. 以独立 Fork 固定一个经过验证的 DeepSeek Harness 版本；
2. 先完成核心测试、迁移、隔离和数据保留策略，再用于真实项目；
3. 尽量通过新增模块和窄接口扩展，避免大面积修改 Engine；
4. 上游升级通过适配分支合并，不直接跟随 latest。

来源：[dsh-superagent README](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/main/README.md) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)

## 二、总体架构

```mermaid
flowchart TB
    subgraph SOURCES[Sources]
        GH[GitHub Source]
        FS[Feishu Source]
        PS[Project Panel Source]
        CLOCK[Schedule / Dependency Source]
    end

    subgraph CORE[dsh-superagent Core 保留]
        ENGINE[Engine]
        EVAL[Eval + Policy]
        TICKET[Ticket + Mandate]
        EFFECTS[Effects + Outbox]
        SESSIONS[Router / Worker Sessions]
    end

    subgraph PROJECT[新增 Project Layer]
        RESOLVER[Project Resolver]
        PLANNER[Project / Milestone / Plan Item]
        CONTEXT[Project Context]
        DEP[Dependency Engine]
        PROJECTOR[Project Read Models]
        HEALTH[Progress / Health / Risk]
    end

    subgraph PANEL[Panel]
        OVERVIEW[Overview / Attention]
        PORTFOLIO[Portfolio]
        COCKPIT[Project Cockpit]
        BOARD[Plan Board]
        EXISTING[Source / Trigger / Eval / Execution / Settings]
    end

    SOURCES --> RESOLVER
    RESOLVER --> ENGINE
    PS --> ENGINE
    CLOCK --> ENGINE
    ENGINE --> EVAL --> TICKET --> SESSIONS
    TICKET --> EFFECTS
    PLANNER --> PS
    TICKET --> PROJECTOR
    ENGINE --> PROJECTOR
    CONTEXT --> SESSIONS
    DEP --> PLANNER
    PROJECTOR --> HEALTH
    PROJECTOR --> PANEL
```

### 2.1 依赖规则

- `src/core` 继续保持纯领域、无 I/O；
- Project Domain 只依赖 core 的公共类型或事件，不导入 app 实现；
- Core Engine 不读取项目看板状态；
- Projector 消费 Domain Event，不反向修改 Ticket；
- Project Source 通过和其他 Source 一样的 `receive` 端口提交 Trigger；
- Worker 读取项目上下文通过只读 Resource，不直接访问项目表；
- Panel 只读取 Management API 类型。

## 三、领域扩展

### 3.1 保留的执行链

```text
Source → Trigger → Thread → Eval → Decision → Mandate → Ticket
       → Assignment → Executor Session → Report / Attention → Channel
```

任何项目功能都不得绕过这条链启动执行。

### 3.2 新增聚合

| 聚合 | 状态所有者 | 规则 |
|---|---|---|
| Project | ProjectService | Source Binding、Context、并发和项目状态 |
| Milestone | PlanningService | 时间范围、成功标准和 Plan Item 集合 |
| Plan Item | PlanningService | 规划状态、优先级、依赖、验收标准 |
| Ticket Binding | PlanningService | 一个 Ticket 最多绑定一个主 Plan Item；一个 Plan Item 可有多个历史 Ticket |
| Project Context | ContextService | 版本化、只追加历史、按 Ticket 选择片段 |
| Project Read Model | Projector | 只从事实派生，可重建 |

### 3.3 ER 图

```mermaid
erDiagram
    PROJECT ||--o{ PROJECT_SOURCE_BINDING : scopes
    PROJECT ||--o{ PROJECT_CONTEXT_VERSION : versions
    PROJECT ||--o{ MILESTONE : contains
    MILESTONE ||--o{ PLAN_ITEM : organizes
    PLAN_ITEM ||--o{ PLAN_ITEM_DEPENDENCY : depends
    PLAN_ITEM ||--o{ TICKET_BINDING : executes_as
    TICKET ||--o{ TICKET_BINDING : binds
    TICKET ||--o{ ASSIGNMENT : runs
    PROJECT ||--o{ PROJECT_EVENT : records
```

### 3.4 Plan Item 状态

```mermaid
stateDiagram-v2
    [*] --> inbox
    inbox --> backlog: triaged
    backlog --> ready: planned and dependencies satisfied
    ready --> authorized: Eval accepts and creates Ticket
    authorized --> working: Ticket working
    working --> needs_person: Ticket person stage
    needs_person --> working: human input
    working --> waiting: Ticket idle
    waiting --> working: subscribed Trigger resumes
    working --> done: acceptance satisfied
    ready --> cancelled
    authorized --> cancelled: person stops / mandate revoked
    working --> cancelled
    done --> [*]
    cancelled --> [*]
```

`authorized` 之后的状态由 Ticket Stage 派生；PlanningService 不得手动写成 `working` 或 `done`。

### 3.5 Project 与 Ticket 的关系

- Trigger 通过 Project Binding 或 Resolver 得到 `project_id`；
- Eval 接受时把 `project_id` 和可选 `plan_item_id` 写入 Ticket origin；
- Mandate 仍只描述授权，不继承 Project 的全部权限；
- Ticket 保存创建时使用的 `project_context_version`；
- Project 变更不直接改 Ticket 或 Mandate；
- 影响运行中 Ticket 的 Context 变化以 Input 送达，由 Worker 决定如何处理；
- 扩大工作范围必须产生新的 Trigger / Decision / Ticket。

## 四、Project Resolver

### 4.1 确定性匹配优先级

1. Project Panel 操作携带显式 `project_id`；
2. GitHub Repository Binding；
3. Feishu Chat / Topic Binding；
4. Ticket Subscription 已知所属 Project；
5. GitHub Issue、PR、分支或项目编号；
6. Router 基于候选项目卡片判断；
7. 无法判断时进入 Portfolio Inbox，不自动创建 Project。

### 4.2 Resolver 输出

```ts
type ProjectResolution =
  | { kind: 'resolved'; projectId: string; basis: ResolutionBasis }
  | { kind: 'candidates'; projects: ProjectCandidate[] }
  | { kind: 'unassigned'; reason: string };
```

ProjectResolution 只增加归属上下文，不改变 Trigger strength、Source actor 或 Policy admission。

### 4.3 多项目歧义

同一飞书群可讨论多个项目。出现多个候选时：

- 显式项目引用优先；
- 引用 Issue/PR 的 Repository Binding 次之；
- Router 可以选择一个 Project 或留在 Portfolio Inbox；
- 不允许为消除歧义而同时在多个 Project 创建 Ticket。

## 五、Project Panel Source

### 5.1 目的

为了坚持“只有 Eval 创建 Ticket”，项目面板的启动、停止和继续操作实现为一个正式 Source，而不是直接调用 Executor。

### 5.2 Trigger 类型

| Trigger | Actor | Strength 候选 | 用途 |
|---|---|---|---|
| `plan_item.start_requested` | 当前登录用户 | explicit | 用户启动 Ready Item |
| `plan_item.stop_requested` | 当前登录用户 | explicit | 用户请求停止绑定 Ticket |
| `plan_item.follow_up` | 当前登录用户 | explicit/follow-up | 补充任务上下文 |
| `dependency.satisfied` | system | inferred | 前置完成后的自动候选 |
| `milestone.risk_detected` | system | inferred | 建议处理项目风险 |
| `schedule.reached` | system | inferred | 到达计划开始时间 |

System Trigger 不能成为 explicit，必须命中项目规则，并遵循 Observe / Auto 模式。

### 5.3 授权路径

```mermaid
sequenceDiagram
    participant UI as Project Panel
    participant PS as Project Source
    participant EN as Engine
    participant EV as Eval
    participant PL as PlanningService
    participant EX as Executor

    UI->>PS: Start Plan Item
    PS->>EN: receive immutable Trigger
    EN->>EV: gate + assessment
    alt accepted
        EV->>EN: Decision + Mandate
        EN->>PL: ticket.created event
        PL->>PL: create Ticket Binding
        EN->>EX: Assignment
    else ignored/refused
        EV-->>UI: Decision reason
    end
```

## 六、Planning 与 Dependency Engine

### 6.1 Plan Item 可执行条件

```text
isReady =
  project.active
  AND milestone.active
  AND planItem.status in (backlog, ready)
  AND all hard dependencies are done
  AND acceptanceCriteria is not empty
  AND no live bound Ticket
```

Ready 只是可请求执行，不代表已授权。

### 6.2 Dependency 类型

| 类型 | 含义 |
|---|---|
| blocks | 前置未 Done 时不得执行 |
| relates | 只提供上下文，不阻塞 |
| duplicates | 指向替代事项，不能同时活跃 |
| parent | 组织层级，不作为执行依赖 |

创建 `blocks` 时必须检查环；检测到环返回 409，并给出环路路径。

### 6.3 Ticket 完成判定

Projector 读取 Ticket ended outcome、最新 Report、Pull Request 与 Artifact：

- `completed` 或 PR merged/closed 后进入验收检查；
- `dropped` 不默认完成 Plan Item；
- 人停止 Ticket 后 Plan Item 回到 Backlog 或 Cancelled，由停止原因决定；
- failed/blocked 映射 Needs Person，不自动重开；
- 一个 Plan Item 有多个 Ticket 时，只有验收规则满足才 Done。

## 七、Project Context

### 7.1 数据结构

```ts
interface ProjectContextVersion {
  projectId: string;
  version: number;
  summary: string;
  goals: string[];
  nonGoals: string[];
  repositories: RepositoryRef[];
  conventions: ContextEntry[];
  glossary: ContextEntry[];
  decisions: DecisionRecord[];
  risks: RiskRecord[];
  definitionOfReady: string[];
  definitionOfDone: string[];
  createdFrom: 'panel' | 'source' | 'agent_proposal';
  createdAt: string;
}
```

Agent 提议的 Context 更新必须由用户批准后生成正式版本。

### 7.2 Worker 注入

Assignment 首条消息增加：

- Project Card；
- Milestone 和 Plan Item；
- 相关 Project Context 摘要；
- 验收标准；
- 依赖 Ticket 的结果引用；
- 读取完整资源的指针。

默认内联内容受字符预算限制。完整上下文通过以下只读资源获取：

```text
project/<id>
project/<id>/context
project/<id>/milestones
plan-item/<id>
plan-item/<id>/dependencies
plan-item/<id>/tickets
```

Executor 只能读取自己 Ticket 所属 Project 和显式相关依赖，不能遍历其他项目。

### 7.3 Context 变化

- 新 Ticket 总是使用最新批准版本；
- 运行中 Ticket 记录原版本；
- 若变更影响目标、约束或验收标准，发送 `project_context_changed` Input；
- 不相关变更不唤醒 Worker；
- Context 变更不能扩大 Mandate。

## 八、Router 与模型接口

### 8.1 新增 Router 工具

控制工具数量，建议只增加三个：

| 工具 | 作用 |
|---|---|
| `orchestrator_project_read` | 读取 Project、Milestone、Plan Item、依赖和项目摘要 |
| `orchestrator_project_route` | 给 Trigger 选择 Project / Plan Item，或留在 Inbox |
| `orchestrator_project_plan` | 创建或更新 Plan Item、Milestone、Dependency；不得创建 Ticket |

`orchestrator_route` 仍是 accept、attach、stop、ignore 的唯一工具。

### 8.2 Router Prompt 增量

Router 只收到紧凑 Project Cards：

```json
{
  "id": "project_123",
  "name": "Smart Space Station",
  "activeMilestone": "MVP",
  "sourceScopes": ["github:owner/repo", "feishu:chat_x"],
  "openTickets": 4,
  "needsPerson": 1,
  "keywords": ["super-agent", "project-management"]
}
```

只有出现歧义时才读取完整项目上下文，避免全局 Router Prompt 随项目数无限增长。

### 8.3 Project Summary

项目摘要由确定性 Projector 生成事实骨架，模型只负责压缩文字：

- 输入必须包含 Plan Item/Ticket ID；
- 不能发明进度或 ETA；
- 每个风险必须指向事实；
- 摘要失败不影响项目状态；
- 摘要结果可丢弃并重建。

## 九、状态投影与项目健康度

### 9.1 Ticket Stage 映射

| dsh Ticket Stage | Plan Board |
|---|---|
| working / queued | Authorized |
| working | Working |
| idle | Waiting |
| person / answer | Needs person: answer |
| person / review | Needs person: review |
| person / blocked | Needs person: blocked |
| person / failed | Needs person: failed |
| person / delivery | Needs person: delivery |
| ended + accepted evidence | Done |
| stopped / revoked | Cancelled 或 Backlog |

映射函数为纯函数，并建立表驱动测试。

### 9.2 Milestone Progress

```text
progress = sum(doneItem.weight) / sum(allItem.weight)
```

约束：

- 权重必须为正数；
- 未设置权重时退化为数量比例；
- 进行中 Ticket 不按自由文本估算部分进度；
- 进度与对应 Plan Item 列表在同一 Read Model 事务内更新。

### 9.3 Health Engine

确定性信号：

- 关键路径是否超期；
- Needs Person 持续时长；
- Plan Item 剩余权重与历史吞吐；
- Worker 排队时长；
- Source / Effect / Outbox 健康；
- Milestone 剩余时间；
- 缺少验收标准或依赖信息。

输出：`on_track | at_risk | off_track | needs_decision | unknown`，并附带 reason codes。模型可以解释，不决定状态。

## 十、数据持久化

### 10.1 延续 Store 设计

继续使用 `<stateDir>/orchestrator.sqlite` 和单写者 Store。新增表：

| 表 | 内容 | 写入者 |
|---|---|---|
| `project` | Project 配置、状态、并发和当前 Context 版本 | ProjectService |
| `project_source_binding` | Source Scope 到 Project 的唯一映射 | ProjectService |
| `project_context` | 不可变 Context 版本 | ContextService |
| `milestone` | 成功标准、时间和状态 | PlanningService |
| `plan_item` | 规划状态、优先级、权重和验收标准 | PlanningService / Projector |
| `plan_item_dependency` | 依赖边及类型 | PlanningService |
| `ticket_binding` | Ticket 与 Plan Item 的关联 | Projector |
| `project_event` | 项目域事件和投影游标 | ProjectService |
| `project_read_model` | Portfolio、Board、Health 投影 | Projector |

对现有 `trigger`、`thread`、`ticket` 增加可空 `project_id` 生成列或索引字段；历史数据可以保持未分配并在迁移后归档到默认 Project。

### 10.2 索引

- 唯一：`source_id + scope_key`，避免同一 Scope 绑定多个 Project；
- 唯一：`project_id + milestone_code`；
- 唯一：`plan_item_id + ticket_id`；
- 工作集：活跃 Project、开放 Milestone、非终态 Plan Item；
- 依赖：`plan_item_id` 与 `depends_on_plan_item_id` 双向索引；
- 投影：`project_id + updated_at`；
- 所有业务表包含修改时间索引和逻辑删除字段。

### 10.3 迁移与保留

- 新 Schema migration 一次性创建项目表和默认 Project；
- 当前单 GitHub 仓库、飞书配置绑定到默认 Project；
- 现有 Ticket 根据 origin Source 归属默认 Project；
- 无法确定归属的历史 Ticket 保持 Unassigned；
- 增加 Trigger、Decision、Ticket、Outbox 和项目事件的归档策略，解决原型数据无限增长问题；
- 迁移前自动备份 SQLite，失败则拒绝启动并保留原文件。

## 十一、Management API

| 方法 | 地址 | 用途 |
|---|---|---|
| GET | `/api/v1/projects` | Portfolio 项目列表与健康度 |
| POST | `/api/v1/projects` | 创建 Project |
| GET | `/api/v1/projects/{id}` | Project Cockpit |
| PATCH | `/api/v1/projects/{id}` | 修改项目元数据 |
| GET | `/api/v1/projects/{id}/board` | Plan Board |
| POST | `/api/v1/projects/{id}/milestones` | 创建 Milestone |
| POST | `/api/v1/projects/{id}/plan-items` | 创建 Plan Item |
| PATCH | `/api/v1/plan-items/{id}` | 更新规划字段 |
| POST | `/api/v1/plan-items/{id}/start-requests` | 通过 Project Source 请求启动 |
| POST | `/api/v1/plan-items/{id}/dependencies` | 新增依赖 |
| DELETE | `/api/v1/plan-items/{id}/dependencies/{dependencyId}` | 删除依赖 |
| GET | `/api/v1/projects/{id}/context` | 读取 Context 当前版本 |
| POST | `/api/v1/projects/{id}/context-versions` | 创建批准后的新版本 |

启动接口返回 202，不直接返回 Worker：

```json
{
  "code": 202,
  "message": "start request accepted for evaluation",
  "data": {
    "triggerId": "project-trigger-123",
    "planItemId": "item-42",
    "decisionUrl": "/api/v1/triggers/project-trigger-123"
  },
  "traceId": "trace-01J..."
}
```

所有写接口使用 `Idempotency-Key` 和 revision 乐观锁。依赖环、Project 状态冲突和已有 live Ticket 返回 409。

## 十二、Panel 设计

### 12.1 导航

建议调整为：

```text
Overview | Portfolio | Project | Source | Trigger | Eval | Execution | Settings
```

Overview 继续把“需要人”置顶。Portfolio 与 Project 是管理视图；Source 到 Execution 仍保留完整审计链。

### 12.2 页面职责

| 页面 | 只负责 |
|---|---|
| Overview | Attention、系统问题、24 小时活动、Worker 负载 |
| Portfolio | 项目健康、里程碑、跨项目风险与负载 |
| Project | 项目目标、Plan Board、依赖、Context、Artifact |
| Source | 来源状态和接入问题 |
| Trigger | Thread、Trigger、Subscription |
| Eval | Decision、理由、匹配规则 |
| Execution | Ticket、Mandate、Assignment、Worker |
| Settings | Source、Policy、Execution、Project Defaults、Prompts、Deployment |

遵循现有 Panel 原则：每个概念只有一个详细页面，摘要链接回事实，不复制另一套相互矛盾的状态。

## 十三、并发与隔离

### 13.1 Worker Slots

保留现有全局 `maxWorkers` 和人的消息额外槽位，增加：

- `workspaceMaxWorkers`；
- `project.maxWorkers`；
- 可选 Milestone WIP Limit；
- Project Pause。

获取槽位顺序：人的跟进唤醒 > 已运行 Ticket 恢复 > 高优先级项目 Ticket > 新 Ticket。

### 13.2 执行目录

默认路径：

```text
<executionRoot>/<project-short-name>/<ticket-short-name>
```

代码 Project 的 prepare command 创建独立 worktree，并校验路径位于配置的 execution root。不同 Project 不能共享可写目录。

### 13.3 安全补强

官方原型明确说明 Worker 命令以操作系统用户身份运行，目录和 blocked commands 不是完整安全边界。本方案生产化必须增加：

- 容器、gVisor 或受控本地沙箱；
- Project 级允许路径和网络出口；
- 凭证代理，不向 Prompt 暴露密钥；
- 命令与外部副作用审计；
- Project Context 的敏感信息分级；
- 删除、合并、发版等高风险动作的宿主级审批。

## 十四、可靠性与 DFX

### 14.1 可靠性

- Project 写入、Project Trigger 和 Ticket Binding 使用同一 Store 的原子事务或 AfterCommit Effect；
- `ticket.created` 重放不会重复 Binding；
- Projector 保存游标并支持从 Domain Event 重建；
- 健康度与摘要失败不影响 Ticket Engine；
- Dependency Source 使用稳定幂等键，重启不重复启动；
- Project Pause 不丢 Trigger，只延迟 Eval 与启动；
- Context 版本不可覆盖，旧 Ticket 始终可恢复当时上下文。

### 14.2 可观测性

新增指标：

- `project_plan_items_total{state}`；
- `project_milestone_progress{project,milestone}`；
- `project_health_total{status}`；
- `plan_item_ready_wait_seconds`；
- `dependency_blocked_seconds`；
- `project_ticket_binding_total{outcome}`；
- `project_context_version_total`；
- `project_worker_slots{project,state}`；
- `project_resolution_total{basis,outcome}`。

Trace 贯穿：Project Action → Project Trigger → Eval → Decision → Ticket → Assignment → Report → Projector。

### 14.3 测试

- Domain：Plan Item 状态、依赖环、Ticket Stage 投影；
- Authorization：Project Panel 不能绕过 Eval，System Trigger 不能成为 explicit；
- Concurrency：全局/Project 槽位和人的额外槽位；
- Context：版本、权限裁剪、运行中变更通知；
- Recovery：Projector 重放、重复事件、迁移失败回滚；
- Integration：GitHub/飞书 Trigger 归属、Ticket Binding、PR 完成推进；
- Panel：Portfolio 数字与列表严格一致；
- Security：跨项目读取、路径逃逸、Prompt 注入、越权启动；
- Compatibility：原有 dsh-superagent 测试必须继续通过。

## 十五、代码结构建议

```text
src/
├── core/                       # 原 dsh core，尽量不改
├── project/
│   ├── model.ts                # Project/Milestone/PlanItem
│   ├── service.ts              # Project commands
│   ├── planning.ts             # State/dependency rules
│   ├── resolver.ts             # Trigger -> Project
│   ├── context.ts              # Versioned context
│   ├── projector.ts            # Ticket -> project read model
│   ├── health.ts               # Progress/health/risk
│   └── source.ts               # Project Panel/Schedule Source
├── app/
│   ├── project-api.ts
│   ├── project-views.ts
│   └── tools/project.ts
├── panel/
│   ├── portfolio/
│   ├── project/
│   └── plan-board/
└── tests/
    └── project-*.spec.ts
```

## 十六、实施计划

| 阶段 | 周期建议 | 退出条件 |
|---|---|---|
| P0 架构验证 | 1–2 周 | Project Source 经 Eval 创建 Ticket；Binding 可恢复且不重复 |
| Sprint 1 Domain | 2 周 | Project/Milestone/Plan Item/Dependency/Context 与迁移 |
| Sprint 2 Integration | 2 周 | Resolver、Project Trigger、Router Tools、Worker Context |
| Sprint 3 Projection | 2 周 | Ticket Stage、Progress、Health、Risk 可重建 |
| Sprint 4 Panel | 2 周 | Portfolio、Cockpit、Board、增强 Ticket Detail |
| Sprint 5 Multi-project | 2 周 | Project 并发、Pause、目录隔离、默认项目迁移 |
| Sprint 6 Hardening | 2 周 | 安全沙箱、归档、压测、故障恢复、升级文档 |

## 十七、评审建议

推荐以以下约束批准方案：

1. Project 层只规划和投影，不直接启动 Executor；
2. Plan Item 通过 Project Source → Eval → Mandate → Ticket 才能执行；
3. Ticket Stage 是执行状态唯一真相；
4. Project Context 版本化且不能扩大 Mandate；
5. P0 先证明项目层与原 Engine 的边界，再开始完整 Panel；
6. 在真实项目使用前完成沙箱、数据归档和上游版本固定。

下一步应输出：Project Domain TypeScript 类型、SQLite Migration、Project Source Contract、Ticket Binding 状态表、Panel 线框图和 P0 自动化测试用例。
