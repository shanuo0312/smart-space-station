# Smart Space Station 技术方案

> 版本：0.1（架构方案）  
> 日期：2026-11-04  
> 架构目标：持续、并行、主动、持久、可授权、可恢复、可审计

## 一、项目描述

| 字段 | 内容 |
|---|---|
| 项目名称 | Smart Space Station 智能空间站 |
| 关联需求 | 持续型 AI 工作台产品方案 v0.1 |
| 应用 / 模块 | Web Workbench、Agent Runtime、Source Connectors、Tool Gateway、Sandbox、Policy & Audit |
| 关联系统 | 飞书、GitHub、模型供应商、本地文件与后续办公连接器 |
| 影响范围 | 新建系统，无存量兼容负担 |
| 核心约束 | 权限不可由提示词扩大；任务状态可恢复；外部副作用幂等；高风险操作需审批 |

### 1.1 技术决策摘要

第一版建议采用 **TypeScript 单体模块化 + 独立 Worker Runtime**，而不是一开始拆成大量微服务：

- 前端：Next.js + React + TypeScript；
- API / 控制面：NestJS + TypeScript；
- Agent Runtime：独立 Node.js 进程，使用显式状态机；
- 工作流与长任务：Temporal；
- 事件总线：NATS JetStream；
- 主数据库：PostgreSQL 16 + pgvector；
- 缓存与租约：Redis；
- Artifact：S3 / MinIO；
- 执行隔离：Docker 起步，生产升级为 gVisor 或 Firecracker；
- 可观测性：OpenTelemetry + Prometheus + Loki + Tempo + Grafana；
- 身份与密钥：OIDC + Vault/KMS。

理由：当前仓库是绿地项目，产品形态同时包含 Web、实时事件、连接器 SDK 和 Agent Runtime，TypeScript 可以共享领域类型并加快 MVP。核心领域和端口保持语言无关；当执行规模、合规或团队结构需要时，再把 Scheduler、Sandbox、Connector 拆成独立服务。

DeepSeek 的开源原型依赖 DeepSeek Harness，官方标记为 developer preview，且 Super-agent 原型明确不是生产产品。因此本项目只借鉴 Router/Worker、Trigger、Mandate、Thread Subscription 和 Attention Panel 等设计，不直接把业务核心绑定到其运行时。[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) · [dsh-superagent prototype](https://github.com/deepseek-ai/dsh-superagent-prototype)

## 二、总体设计

### 2.1 系统架构

```mermaid
flowchart TB
    subgraph UX[体验层]
        WEB[Web Workbench]
        MOBILE[移动审批 / PWA]
        CHANNEL[飞书 / GitHub / 后续连接器]
    end

    subgraph CONTROL[控制面]
        API[API Gateway + BFF]
        AUTH[Identity / RBAC / ABAC]
        ATT[Attention Service]
        POLICY[Policy & Mandate Engine]
        AUDIT[Audit & Cost]
    end

    subgraph EVENT[事件与编排]
        INGEST[Event Ingress]
        BUS[NATS JetStream]
        ROUTER[Router / Orchestrator]
        FLOW[Temporal Workflows]
        SCHED[Worker Scheduler]
        OUTBOX[Outbox / Channel Delivery]
    end

    subgraph EXEC[执行面]
        WORKER[Ephemeral Workers]
        TOOL[Tool Gateway]
        SANDBOX[Docker / gVisor Sandbox]
        MODEL[Model Gateway]
        WATCH[Watchdog / Evaluator]
    end

    subgraph DATA[数据面]
        PG[(PostgreSQL + pgvector)]
        REDIS[(Redis)]
        OBJ[(S3 / MinIO)]
        VAULT[(Vault / KMS)]
    end

    UX --> API
    CHANNEL --> INGEST
    API --> ROUTER
    INGEST --> BUS --> POLICY --> ROUTER
    ROUTER --> FLOW --> SCHED --> WORKER
    WORKER --> MODEL
    WORKER --> TOOL --> SANDBOX
    TOOL --> VAULT
    WORKER --> WATCH
    ROUTER --> ATT --> API
    ROUTER --> OUTBOX --> CHANNEL
    CONTROL --> PG
    EVENT --> PG
    EVENT --> REDIS
    WORKER --> OBJ
```

### 2.2 核心分层

#### Router 层

Router 是长期存在的统一入口，但不直接执行重任务。职责包括：

- 接收标准化 Trigger；
- 识别 Thread、Goal 和已有 Work Item；
- 判断新建、附加、停止、忽略或请求澄清；
- 创建不可变的 Mandate（授权范围）；
- 选择 Worker Profile、模型、预算和执行环境；
- 汇总 Worker 的问题、结果与风险；
- 通过 Attention Inbox 或原始 Channel 对人沟通。

Router 默认不持有 Shell、文件写入和外部发送工具，从能力层面阻止其绕过 Worker 与审批流程。

#### Worker 层

每个 Work Item 拥有独立 Worker Session、工作目录、短期上下文和资源预算。职责包括：

- 根据 Mandate 规划和执行；
- 调用 Tool Gateway，而不是直接读取生产凭证；
- 写入 Step / Tool Call / Artifact / Checkpoint；
- 在每个有外部影响的操作前发起 Approval；
- 输出结构化 Report：`ready`、`waiting`、`blocked`、`failed`；
- 任务结束时释放计算资源，但保留持久状态。

#### Watchdog 层

Watchdog 不替 Worker 做任务，负责检测：

- 长时间无进展或重复循环；
- Token、费用、时间和工具调用超预算；
- 计划与 Mandate 偏离；
- 输出声称完成但验收条件未满足；
- Worker 异常退出、心跳丢失或副作用状态未知。

### 2.3 事件驱动模型

所有来源先转换为统一 Event Envelope：

```json
{
  "eventId": "evt_01J...",
  "eventType": "source.message.created",
  "source": "feishu",
  "tenantId": "t_001",
  "threadId": "thr_001",
  "actor": { "type": "human", "id": "u_001" },
  "addressedToAgent": true,
  "occurredAt": "2026-11-04T10:30:00+08:00",
  "dedupKey": "feishu:message:om_xxx",
  "payloadRef": "obj://events/evt_01J..."
}
```

处理顺序：确定性去重与过滤 → Source Policy → 语义评估 → Router 路由 → Workflow → Worker。原始内容保存在加密对象存储或受控数据库中，事件总线只传最小必要字段和引用。

### 2.4 功能模块

```mermaid
mindmap
  root((Smart Space Station))
    Workbench
      Attention Inbox
      Mission Control
      Work Item Timeline
      Artifact Preview
    Orchestration
      Trigger Admission
      Router
      Worker Scheduler
      Thread Subscription
      Recovery
    Autonomy
      Observe Ask Auto
      Policy
      Mandate
      Approval
    Execution
      Model Gateway
      Tool Gateway
      Sandbox
      Watchdog
    Integration
      Feishu
      GitHub
      Local Workspace
      Plugin SDK
    Governance
      Identity
      Secrets
      Audit
      Cost
      Evaluation
```

## 三、领域模型

### 3.1 核心实体

| 实体 | 说明 | 关键约束 |
|---|---|---|
| Workspace | 个人或团队空间 | 数据、权限和预算隔离边界 |
| Source | 外部事件来源 | 只保存密钥引用，不保存明文密钥 |
| Thread | 外部或内部连续对话 | 同一消息可被多个任务作为只读上下文订阅 |
| Trigger | 不可变的输入事件 | `source + dedup_key` 唯一 |
| Decision | Router / Policy 对 Trigger 的判定 | 保存依据、模型版本和策略版本 |
| Goal | 用户希望持续达成的目标 | 可包含多个 Work Item |
| Work Item | 一项可执行、可验收的工作 | 是调度与恢复的最小业务单元 |
| Mandate | 接受任务时生成的授权快照 | Worker 不可修改，只能由人撤销或重新授权 |
| Run | Work Item 的一次执行尝试 | 重试创建新 Run，不覆盖历史 |
| Step | Run 中的计划与执行步骤 | 状态机驱动，可检查点恢复 |
| Tool Call | 一次工具调用 | 参数摘要、权限决策、副作用和结果可审计 |
| Artifact | 文档、代码、报告等交付物 | 内容进对象存储，元数据进主库 |
| Approval | 需要人的决策 | 单次、可过期、不可被模型自批 |
| Subscription | Work Item 对 Thread 的订阅 | 后续消息先交给已归属 Worker |
| Attention Item | 需要人处理的聚合项 | 去重、合并、可批量处理 |

### 3.2 关系图

```mermaid
erDiagram
    WORKSPACE ||--o{ SOURCE : configures
    WORKSPACE ||--o{ GOAL : owns
    SOURCE ||--o{ THREAD : receives
    THREAD ||--o{ TRIGGER : contains
    TRIGGER ||--o{ DECISION : evaluated_by
    GOAL ||--o{ WORK_ITEM : contains
    WORK_ITEM ||--|| MANDATE : bounded_by
    WORK_ITEM ||--o{ RUN : attempts
    WORK_ITEM ||--o{ SUBSCRIPTION : follows
    THREAD ||--o{ SUBSCRIPTION : subscribed_by
    RUN ||--o{ STEP : executes
    STEP ||--o{ TOOL_CALL : invokes
    WORK_ITEM ||--o{ ARTIFACT : produces
    WORK_ITEM ||--o{ APPROVAL : requests
    WORK_ITEM ||--o{ ATTENTION_ITEM : surfaces
```

### 3.3 Work Item 状态机

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running: worker slot acquired
    running --> waiting_input: concrete question
    running --> waiting_approval: external side effect
    running --> waiting_review: result ready
    running --> retrying: transient failure
    retrying --> running
    waiting_input --> running: human answered
    waiting_approval --> running: approved
    waiting_approval --> cancelled: rejected and cannot continue
    waiting_review --> completed: accepted
    running --> blocked: non-transient dependency
    blocked --> running: human resolves
    running --> failed: retries exhausted
    queued --> cancelled
    running --> cancelled
    completed --> [*]
    failed --> [*]
    cancelled --> [*]
```

状态转换只能由领域命令触发，禁止 Controller 或模型直接修改状态字段。

### 3.4 数据存储策略

- PostgreSQL：业务真相、事件索引、状态机、策略、授权、审批和审计；
- pgvector：可选语义检索，仅保存经过权限裁剪的 Chunk；
- Redis：短租约、并发槽位、限流和热点读缓存，不作为任务真相；
- S3 / MinIO：原始事件正文、大文件、Artifact、沙箱快照；
- NATS JetStream：事件传递，不作为永久业务数据库；
- Temporal：长流程编排与定时器，业务状态仍以 PostgreSQL 为准。

正式 DDL 在产品范围确认后输出。所有业务表统一包含创建人、创建时间、修改人、修改时间和逻辑删除字段；业务唯一键、`update_time` 和高频工作集建立索引，不使用物理外键级联。

## 四、核心详细设计

### 4.1 Trigger 接入与主动判断

```mermaid
sequenceDiagram
    participant S as Source Adapter
    participant I as Event Ingress
    participant P as Policy Engine
    participant R as Router
    participant D as PostgreSQL
    participant Q as Scheduler

    S->>I: webhook / poll event
    I->>D: INSERT Trigger by dedupKey
    alt duplicate
        D-->>I: existing Trigger
        I-->>S: 200 OK
    else new event
        I->>P: admission check
        P->>P: deterministic filters + policy version
        alt ignored
            P->>D: save Decision(ignored)
        else observe
            P->>D: save Decision(would_accept)
        else ask/auto
            P->>R: routing candidate
            R->>D: atomic create WorkItem + Mandate + Outbox
            R->>Q: enqueue workflow
        end
        I-->>S: 202 Accepted
    end
```

关键点：

- Webhook 在持久化后立即返回，长任务完全异步；
- 所有 Provider Event ID 进入唯一索引，保证重复投递不重复启动；
- 确定性规则先于模型，减少费用并抵御无关输入；
- 语义评估输出结构化结果，并保存模型、Prompt、策略版本；
- `observe` 只产生 Decision，不生成 Work Item；
- Policy 变化不会悄悄扩大已有 Mandate，只会触发重验证或重新授权。

### 4.2 Router 路由

Router 对候选事件只允许输出以下命令：

```ts
type RouteDecision =
  | { type: 'create'; goalId?: string; title: string; mandateDraft: MandateDraft }
  | { type: 'attach'; workItemId: string; reason: string }
  | { type: 'clarify'; question: string }
  | { type: 'stop'; workItemId: string; reason: string }
  | { type: 'ignore'; reasonCode: string };
```

Router 的输出必须经过宿主程序验证：实体是否存在、操作者是否有权限、状态是否允许、Mandate 是否不超过 Policy 上限。模型输出本身不产生副作用。

### 4.3 Mandate 授权模型

Mandate 是任务级、不可变的能力边界：

```json
{
  "workItemId": "wi_001",
  "basis": "explicit_request",
  "policyVersion": "pol_17",
  "allowedTools": ["github.read", "repo.write_branch", "test.run"],
  "resourceScopes": ["repo:acme/app", "branch:agent/*"],
  "networkScopes": ["api.github.com", "registry.npmjs.org"],
  "maxCostUsd": 3,
  "maxDurationMinutes": 45,
  "maxChangedLines": 200,
  "approvalRequired": ["github.open_pr", "github.merge", "message.external"],
  "expiresAt": "2026-11-04T12:00:00+08:00"
}
```

Tool Gateway 每次调用都同时校验：用户身份、Workspace 策略、Mandate、工具风险等级、资源范围和审批凭据。任何自然语言内容都不能修改这些字段。

### 4.4 Worker 执行与恢复

每个 Run 遵循 Plan → Act → Observe → Checkpoint → Evaluate 循环，但循环控制在宿主状态机中：

1. Scheduler 获取租约并创建短生命周期 Worker；
2. Worker 加载最小上下文：Goal、Work Item、Mandate、相关 Trigger、最新 Checkpoint；
3. 模型返回结构化 Plan，宿主检查步骤数量、预算和工具权限；
4. 每次工具调用通过 Tool Gateway；
5. 产生外部副作用前先写 `pending_effect`，使用 idempotency key 执行，再记录结果；
6. 每个步骤结束写 Checkpoint；
7. Worker 退出后租约释放，下一 Worker 可从 Checkpoint 恢复；
8. Watchdog 根据验收条件做独立验证，不能仅相信 Worker 的完成声明。

对于代码任务，每个 Work Item 使用独立 git worktree / 分支；对于文档和数据任务，使用独立对象存储前缀和临时目录。

### 4.5 Attention Inbox

Attention Item 不是普通通知，而是具有生命周期的业务对象：

- `question`：需要一个具体回答；
- `approval`：授权一次有副作用的动作；
- `review`：结果可验收；
- `incident`：失败、风险或权限问题。

同一 Work Item 的同类事件聚合为一张卡；健康状态、普通重试和 Worker 思考过程不生成卡片。Channel Notification 由 Transactional Outbox 发送，失败重试不阻塞业务事务。

### 4.6 Tool Gateway 与插件

统一工具协议：

```ts
interface ToolDefinition<I, O> {
  name: string;
  risk: 'read' | 'write' | 'external' | 'destructive';
  inputSchema: JsonSchema<I>;
  outputSchema: JsonSchema<O>;
  requiredCapabilities(input: I): Capability[];
  idempotencyKey?(input: I, context: ToolContext): string;
  execute(input: I, context: ToolContext): Promise<O>;
}
```

插件分为 Source、Tool、Model Provider、Artifact Renderer 四类。插件只依赖稳定 Port，不直接访问领域表；写操作通过 Application Command 完成。MVP 可兼容 MCP 工具，但 MCP Server 仍需经过 Tool Gateway 的身份、授权、超时、输出大小和网络策略检查。

## 五、接口设计

### 5.1 核心 REST API

| 方法 | 地址 | 用途 | 幂等策略 |
|---|---|---|---|
| POST | `/api/v1/work-items` | 手动创建工作项 | `Idempotency-Key` |
| GET | `/api/v1/work-items` | 分页查询工作项 | 安全读 |
| GET | `/api/v1/work-items/{id}` | 获取详情与当前状态 | 安全读 |
| POST | `/api/v1/work-items/{id}/messages` | 补充上下文或回答问题 | 客户端消息 ID |
| POST | `/api/v1/work-items/{id}/cancellation` | 取消任务 | 状态机幂等 |
| GET | `/api/v1/attention-items` | 获取注意力队列 | 安全读 |
| POST | `/api/v1/approvals/{id}/decision` | 批准或拒绝 | Approval 单次消费 |
| GET | `/api/v1/artifacts/{id}` | 获取 Artifact 元数据 | 安全读 |
| POST | `/api/v1/sources` | 新增来源 | `Idempotency-Key` |
| PUT | `/api/v1/policies/{id}` | 更新策略版本 | `If-Match` 乐观锁 |
| POST | `/api/v1/webhooks/{sourceType}/{sourceId}` | Source Webhook | Provider Event ID |

统一成功响应：

```json
{
  "code": 200,
  "message": "success",
  "data": {},
  "traceId": "01J..."
}
```

异步创建返回 HTTP 202：

```json
{
  "code": 202,
  "message": "accepted",
  "data": {
    "workItemId": "wi_001",
    "status": "queued",
    "statusUrl": "/api/v1/work-items/wi_001"
  },
  "traceId": "01J..."
}
```

Web 前端通过 Server-Sent Events 订阅 `work-item.updated`、`attention.created` 和 `artifact.ready`。MVP 不需要双向 WebSocket；用户命令仍通过有审计的 REST API 提交。

## 六、安全设计

### 6.1 威胁边界

把所有外部文本视为不可信数据，包括网页、邮件、Issue、聊天消息、工具输出和文件内容。系统 Prompt 不应承担权限控制职责。

主要控制：

- OIDC 登录，Workspace 内使用 RBAC，资源与任务使用 ABAC；
- Source Token 和用户凭证进入 Vault/KMS，Worker 只拿短期、最小权限凭证；
- Worker 无宿主机文件系统权限，默认无网络，按 Mandate 开白名单；
- 输入内容与系统指令在数据结构上分离，工具返回值标记来源与信任等级；
- 危险工具需要确定性审批，不允许模型调用“批准自己”；
- 删除、付款、发版、合并主分支等动作默认禁止或强制双确认；
- Artifact 做恶意文件扫描、敏感数据检测与内容类型校验；
- 所有 Prompt、Decision、Tool Call、Approval 和外部发送均写不可抵赖审计日志；
- 支持全局 Kill Switch、Workspace Pause 和单 Work Item Cancel。

### 6.2 Prompt Injection 防护

采用多层防护而不是尝试“检测所有恶意文本”：

1. 工具与数据分离，外部内容不能创建能力；
2. Mandate 和 Policy 由宿主代码校验；
3. 读取网页的 Worker 与执行高权限动作的 Worker 可分离；
4. 高风险工具只接受结构化参数并使用允许列表；
5. 对跨信任域内容做来源标记和引用追踪；
6. Watchdog 检测计划是否突然请求新资源或扩大范围；
7. 红队测试覆盖间接提示注入、数据外带和工具混淆。

## 七、可靠性与 DFX

### 7.1 可靠性

- 控制面目标可用性 99.9%，任务与审批数据 RPO = 0，RTO < 15 分钟；
- PostgreSQL 多可用区 + PITR；对象存储版本化；
- 所有消费端至少一次投递，业务侧通过唯一键和幂等记录实现效果上的一次；
- Transactional Outbox 保证领域状态与待发送事件一致；
- Temporal 管理超时、重试、补偿和长定时器；
- Worker 采用租约与心跳，失联后由 Scheduler 接管；
- 外部副作用采用 `prepared -> executing -> succeeded/unknown/failed` 状态，`unknown` 必须核验，禁止盲重试。

### 7.2 可扩展性

- API、Router、Connector Processor 无状态水平扩展；
- Worker 按 Profile、风险级别和资源需求分队列；
- Source、Tool 和 Provider 使用插件端口；
- Router 与 Worker 可独立选择模型；分类、路由和总结优先使用低成本模型；
- 单表达到容量阈值后按 `workspace_id` 与时间归档，不在 MVP 预先分库分表。

### 7.3 可观测性

Trace ID 贯穿 Source Event → Trigger → Decision → Work Item → Run → Step → Tool Call → Outbox。

关键指标：

- `trigger_admission_total{decision}`；
- `router_decision_duration_ms`；
- `work_item_stage_total{stage}`；
- `worker_slot_utilization`；
- `tool_call_total{tool,risk,outcome}`；
- `attention_item_total{type}`；
- `human_interventions_per_completed_work_item`；
- `model_tokens_total{provider,model,role}`；
- `artifact_acceptance_rate`；
- `duplicate_side_effect_total`（必须为 0）。

### 7.4 可测试性

- 领域状态机采用纯函数和表驱动测试；
- Source / Tool 插件使用契约测试；
- 模型输出使用 Schema 校验和录制回放；
- 对真实任务建立 Golden Set，持续评测路由、主动判断和结果质量；
- 使用 Testcontainers 验证 PostgreSQL、NATS、Redis 和 MinIO；
- E2E 覆盖“事件重复投递、Worker 崩溃、审批过期、Policy 更新、凭证失效、Outbox 重发”；
- 核心领域逻辑覆盖率目标 ≥ 85%。

### 7.5 成本控制

- 规则和确定性过滤优先；
- Router 使用短上下文与结构化卡片，不加载完整历史；
- Worker 按需检索上下文，不把所有资料塞入 Prompt；
- Prompt 与工具输出做前缀缓存；
- 任务级预算硬限制，达到 80% 预警，达到 100% 暂停并请求用户；
- 相同 Artifact 的摘要、Embedding 与解析结果复用。

## 八、部署设计

### 8.1 MVP 单机 / 开发环境

Docker Compose：Web、API、Runtime、PostgreSQL、Redis、NATS、Temporal、MinIO、OpenTelemetry Collector。Worker 使用独立容器和专用网络。

### 8.2 云端生产

Kubernetes：

- Control Plane Deployment；
- Connector Processor Deployment；
- Worker Job / 沙箱节点池；
- Temporal 与 PostgreSQL 使用托管高可用服务或独立集群；
- NetworkPolicy 默认拒绝，按 Worker Profile 允许出口；
- HPA 根据队列深度、工作槽位和 API 指标扩容；
- 生产与用户工作区严格分离命名空间和密钥。

### 8.3 本地优先演进

若产品评审选择本地优先，可将 Web Workbench 封装为 Tauri 桌面端，并让本地 Agent Daemon 执行文件与代码任务；云端仅保存加密同步状态。领域模型和 API 不变，Source Secret、Sandbox 和 Artifact Storage 替换为本地实现。

## 九、代码结构建议

```text
smart-space-station/
├── apps/
│   ├── web/                  # Next.js Workbench
│   ├── api/                  # NestJS API / BFF
│   ├── runtime/              # Router, workflows, scheduler
│   └── connector-worker/     # Source webhook and polling
├── packages/
│   ├── domain/               # 纯领域模型与状态机，不做 I/O
│   ├── application/          # Commands, queries, ports
│   ├── contracts/            # API/events/schema
│   ├── model-gateway/        # 多模型适配
│   ├── tool-gateway/         # 工具授权与执行
│   ├── plugin-sdk/           # Source/Tool/Renderer SDK
│   ├── observability/        # tracing, metrics, audit helpers
│   └── ui/                   # 共享组件
├── plugins/
│   ├── source-feishu/
│   ├── source-github/
│   ├── tool-local-workspace/
│   └── tool-github/
├── infra/
│   ├── compose/
│   ├── kubernetes/
│   └── terraform/
└── docs/
```

依赖规则：`domain` 不依赖框架与 I/O；`application` 只依赖 `domain` 和端口；基础设施实现端口；插件不得直接导入 API/Runtime 内部模块。

## 十、实施计划与风险

### 10.1 建议迭代

| 迭代 | 交付内容 | 技术验收 |
|---|---|---|
| Sprint 0 | Monorepo、领域模型、事件契约、Compose | 状态机与重复事件测试通过 |
| Sprint 1 | 手动 Trigger、Router、单 Worker、Timeline | 可完成一个端到端研究任务 |
| Sprint 2 | 多 Worker、Scheduler、Checkpoint、Artifact | 三任务并行且重启可恢复 |
| Sprint 3 | 飞书/GitHub、Thread Subscription、Outbox | 结果返回原 Thread，不重复发送 |
| Sprint 4 | Policy、Observe/Ask/Auto、Mandate、Approval | 越权工具调用全部被宿主阻断 |
| Sprint 5 | Attention Inbox、Watchdog、审计、成本 | 五个 MVP 场景全部通过 |
| Sprint 6 | 沙箱强化、压测、红队、灰度 | 满足上线门槛 |

### 10.2 主要风险

| 风险 | 影响 | 应对 |
|---|---|---|
| 主动判断误报 | 通知噪音、用户不信任 | Observe 默认、规则版本化、精确率看板 |
| Agent 越权 | 数据与业务风险 | Mandate、Tool Gateway、短期凭证、强审批 |
| Worker 长循环 | 成本失控 | Watchdog、硬预算、最大步数和超时 |
| 上下文污染 | 错误路由或泄密 | Workspace/Work Item 隔离、权限裁剪检索 |
| 重试重复副作用 | 重复消息/PR/修改 | Outbox、Idempotency Key、副作用状态机 |
| 模型供应商变化 | 可用性和成本波动 | Model Gateway、多供应商、能力评测 |
| 过早微服务化 | 交付缓慢 | 模块化单体起步，按瓶颈拆分 |

## 十一、方案评审门槛

进入实现前至少确认：

- MVP 面向研发场景还是通用个人工作；
- 云端多租户还是本地优先；
- 首批模型供应商与数据出域策略；
- 飞书/GitHub/本地文件的具体授权范围；
- 永远禁止、始终审批、可按规则自动执行的动作清单；
- 并发 Worker、单任务时间和费用上限。

确认后下一步应输出：领域事件字典、OpenAPI 3.1 契约、核心表 DDL、威胁模型、MVP 交互原型与 Sprint 0 可执行任务清单。
