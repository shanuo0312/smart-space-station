# Smart Space Station 产品方案 v0.3

> 版本：0.3  
> 日期：2026-11-04  
> 产品定义：基于 dsh-superagent 的项目型 Super-agent 工作台

## 1. 产品结论

本方案不再另造一套多 AI 工具调度系统，而是直接以 `dsh-superagent` 的核心工作方式为基础：

- Source 持续接收 GitHub、飞书等事件；
- Trigger 进入 Eval；
- Policy 决定是否接受工作；
- 接受后创建带 Mandate 的 Ticket；
- Router 统一对人沟通和分发；
- 每个 Ticket 由独立 Worker Session 和目录执行；
- 后续消息通过 Thread Subscription 回到原 Ticket；
- 系统只在需要人回答、评审或处理失败时占用注意力。

在这套机制之上增加原生项目管理能力，让用户不仅看到“有哪些 Ticket 正在执行”，还能看到：

- 为什么要做这些工作；
- 它们属于哪个项目和里程碑；
- Ticket 之间有什么依赖；
- 哪些计划项尚未授权或尚未开始；
- 项目整体是否健康、能否按期交付；
- 当前最需要人处理的项目风险是什么。

一句话定位：

> 一个能够主动接收工作、并行执行 Ticket，并用项目目标、里程碑和依赖关系管理长期交付的 Super-agent。

官方原型当前定位为单 GitHub 仓库的主动编码 Agent，并明确标注为研究代码而非生产产品。本方案保留其领域思想，但会对多项目、数据增长、隔离和安全进行生产化补强。[dsh-superagent 官方原型](https://github.com/deepseek-ai/dsh-superagent-prototype)

## 2. 设计边界

### 2.1 完整保留的 dsh-superagent 能力

| 现有概念 | 本方案中的作用 |
|---|---|
| Source | GitHub、飞书、Project Panel 等事件来源 |
| Trigger | 不可变、可去重的输入事件 |
| Thread | 连续讨论及上下文边界 |
| Eval / Decision | 判断是否启动、附加、停止或忽略工作 |
| Policy | 主动行为、人员和来源的授权规则 |
| Mandate | Ticket 不可变的授权范围 |
| Ticket | 一项已经授权的执行工作 |
| Assignment | Ticket 与某次 Worker 执行的绑定 |
| Subscription | 将后续消息持续送回 Ticket |
| Report / Attention | Worker 的结构化结果和问题 |
| Effect / Outbox | 可恢复的副作用与消息投递 |

### 2.2 新增的项目管理能力

| 新概念 | 定义 | 为什么需要 |
|---|---|---|
| Project | 长期目标、代码库、来源和上下文的管理边界 | Ticket 不再散落 |
| Milestone | 一段时间内可验收的阶段目标 | 判断阶段交付 |
| Plan Item | 尚未执行或正在规划的工作项 | Ticket 只代表已授权工作，不能充当 Backlog |
| Dependency | Plan Item 之间的前置、阻塞关系 | 支持有序交付 |
| Project Context | 项目目标、规范、术语、决策和风险 | Worker 获得稳定背景 |
| Ticket Binding | Plan Item 与 Ticket 的关联 | 连接“规划”和“授权执行” |
| Project Health | 基于事实计算的进度、风险和阻塞 | 支撑管理判断 |

### 2.3 不改变的原则

1. **只有 Eval 创建 Ticket**：项目看板不能绕过 Policy 和 Mandate 直接启动 Worker。
2. **Plan Item 不是授权**：把事项放进 Backlog 或 Milestone 不等于允许 Agent 执行。
3. **Project Manager 不直接干活**：执行仍由 Ticket Worker 完成。
4. **项目进度不能覆盖 Ticket 事实**：项目视图是投影，不是另一套状态真相。
5. **Attention First**：项目管理不能重新制造大量状态汇报和通知。

## 3. 产品对象与关系

```mermaid
flowchart TB
    P[Project] --> M[Milestone]
    P --> C[Project Context]
    M --> I[Plan Item]
    I --> D[Dependencies]
    I --> B[Ticket Binding]
    B --> T[Ticket + Mandate]
    T --> A[Assignments]
    A --> W[Worker Session]
    T --> R[Reports / Attention]
    T --> AR[Artifacts / PR]
```

### 3.1 为什么同时需要 Plan Item 和 Ticket

`dsh-superagent` 中的 Ticket 是已经被授权的工作：它由 Eval 创建，拥有 Mandate，可以被 Executor 执行和恢复。

项目管理还必须表达以下状态：

- 暂时只记录、还未决定是否做；
- 已排期但前置任务未完成；
- 方案待确认，不能启动；
- 同一个计划项需要重新执行或拆出多个 Ticket；
- 已取消但需要保留规划历史。

因此新增 Plan Item 作为规划对象，而不是扩张 Ticket 的语义。

## 4. 核心用户体验

### 4.1 首页仍然回答三个问题

沿用 dsh Panel 的顺序：

1. 现在有什么需要我？
2. 系统是否健康，是否在做正确的事？
3. 某项工作从 Trigger、Decision 到 Ticket 和项目目标经历了什么？

项目管理只在第二、第三个问题上增加信息，不改变第一个问题的优先级。

### 4.2 Portfolio：项目组合视图

展示：

- 所有 Project 的健康度和当前 Milestone；
- 需要人的 Ticket、阻塞的 Plan Item 和即将到期的里程碑；
- Worker 槽位与跨项目负载；
- 过去 24 小时新工作、完成结果和主动判断；
- 本周可交付内容与高风险项目。

健康项目只占一行，不展开过程噪音。

### 4.3 Project Cockpit：项目驾驶舱

```mermaid
flowchart LR
    H[目标与健康度] --> M[Milestone]
    M --> B[Plan Board]
    B --> T[Ticket Execution]
    H --> R[风险与依赖]
    H --> C[Project Context]
    T --> A[Artifact / PR]
```

包括：

- 项目目标、成功标准、负责人和时间范围；
- 当前 Milestone 和交付预测；
- Plan Item 看板与依赖图；
- 已绑定 Ticket 的实时阶段；
- Project Context、关键决策和变更历史；
- 代码分支、Pull Request、文档和其他 Artifact；
- 项目级风险、预算和 Worker 占用。

### 4.4 Plan Board

建议列：

| 列 | 含义 |
|---|---|
| Inbox | 尚未梳理的候选工作 |
| Backlog | 已确认但未排期 |
| Ready | 依赖满足，可以请求授权执行 |
| Authorized | 已创建 Ticket，等待 Worker |
| Working | Ticket 正在执行 |
| Needs person | 等待回答、评审、处理失败或投递问题 |
| Waiting | Worker 已完成当前轮，等待新 Trigger |
| Done | Ticket 达成 Plan Item 的验收标准 |
| Cancelled | 计划取消或 Mandate 被撤销 |

其中 `Authorized` 之后的状态由 Ticket Stage 投影而来，用户不能直接拖动伪造。

### 4.5 Ticket Detail 增强

在现有 Trigger、Decision、Mandate、Subscription、Assignment 和 Report 之外增加：

- 所属 Project、Milestone 和 Plan Item；
- 前置与后续依赖；
- 对项目目标的贡献；
- 创建 Ticket 时使用的 Project Context 版本；
- 验收标准与完成证据；
- 对里程碑进度和风险的影响。

### 4.6 Project Context

用户可维护：

- 项目目标与非目标；
- 代码库、默认分支和环境；
- 技术与业务规范；
- 术语表；
- 长期决策与废弃决策；
- 风险、约束和干系人；
- Definition of Ready / Done；
- 项目级提示词补充。

每次修改生成版本。Worker 只收到与其 Ticket 相关、大小受控的上下文片段。

## 5. 工作流设计

### 5.1 外部事件进入项目

```mermaid
flowchart TD
    A[GitHub / 飞书 Trigger] --> B[Project Resolver]
    B -->|确定匹配| C[归属 Project]
    B -->|不确定| D[Router 判断或进入 Project Inbox]
    C --> E[原有 Eval / Policy]
    D --> E
    E -->|忽略/观察| F[记录 Decision]
    E -->|接受| G[创建 Ticket + Mandate]
    G --> H{是否匹配 Plan Item?}
    H -->|是| I[建立 Ticket Binding]
    H -->|否| J[按 Policy 创建或建议 Plan Item]
```

项目归属只影响上下文和展示，不能增强 Trigger 的授权强度。

### 5.2 从项目计划启动工作

```mermaid
sequenceDiagram
    participant U as 用户
    participant P as Project Panel Source
    participant E as Eval / Policy
    participant T as Ticket Engine
    participant W as Worker

    U->>P: 启动 Ready Plan Item
    P->>E: 显式 Trigger
    E->>E: 校验人员、依赖和 Policy
    alt accepted
        E->>T: 创建 Ticket + Mandate + Binding
        T->>W: Assignment
    else refused / clarification
        E-->>U: 原因或一个具体问题
    end
```

依赖自动满足后，系统可以：

- Observe：记录“本来会启动”；
- Ask：把启动建议放入 Attention；
- Auto：只有命中用户书写的项目规则时才生成推断 Trigger 并经 Eval 接受。

### 5.3 Ticket 完成与项目推进

Ticket 结束并不自动等于 Plan Item 完成。Projector 检查：

- Ticket outcome；
- Plan Item 验收标准；
- 必要测试、PR 或 Artifact 是否存在；
- 是否还有绑定 Ticket 未结束；
- 是否需要用户验收。

完成后解除后续 Plan Item 的依赖，并重新计算 Milestone 健康度。

## 6. 项目进度与健康度

### 6.1 进度

不使用模型凭感觉生成百分比。

- Milestone 进度 = 已完成 Plan Item 权重 / 全部 Plan Item 权重；
- 无权重时使用完成数量，但标注为数量进度；
- 正在执行的 Ticket 不自动贡献“部分完成百分比”；
- 可展示 Ticket Stage、最近证据和预计完成区间。

### 6.2 健康度

健康度由可检查事实产生：

| 状态 | 条件示例 |
|---|---|
| On track | 无关键阻塞，按当前吞吐可在目标日前完成 |
| At risk | 关键依赖临近超期、失败率升高或剩余容量不足 |
| Off track | 关键路径已超期或必须交付项明确无法按期完成 |
| Needs decision | 关键 Plan Item 或 Ticket 等待人决策 |
| Unknown | 计划不完整或缺少估算，拒绝假装可预测 |

### 6.3 风险

风险来源：

- Ticket `person/blocked`、`person/failed`、`person/delivery`；
- 关键路径依赖阻塞；
- Milestone 到期时间；
- Worker 槽位持续满载；
- Source、Effect 或 Outbox 健康问题；
- Project Context 或 Policy 发生影响运行中 Ticket 的变化。

## 7. 多项目与并行执行

- 一个 Workspace 可包含多个 Project；
- 每个 Project 绑定一个或多个 Source Scope，例如 GitHub 仓库和飞书群；
- Ticket 仍按现有 Worker Slot 并行；
- 增加 Workspace 和 Project 两级并发上限；
- 人的跟进消息保留额外唤醒槽位，避免新任务占满后无法处理旧任务；
- 每个 Ticket 独立目录，代码项目推荐独立 git worktree；
- 项目暂停只阻止该 Project 的新 Eval、Assignment 和自动推进，不影响其他 Project。

## 8. MVP 范围

### 8.1 MVP 必做

- 多 Project；
- GitHub 仓库和飞书群的 Project Binding；
- Project、Milestone、Plan Item 和 Dependency；
- Project Panel Source，将用户操作转成受 Policy 约束的 Trigger；
- Plan Item 与 Ticket Binding；
- Portfolio、Project Cockpit、Plan Board 和增强 Ticket Detail；
- Project Context 版本化与 Worker 上下文注入；
- Ticket Stage 到看板状态的事实投影；
- Project / Workspace 并发限制；
- 里程碑进度、健康度、风险和项目摘要；
- 原系统的 Attention、Source、Trigger、Eval、Execution、Settings 页面继续可用。

### 8.2 MVP 不做

- 另建一套绕过 Eval 的任务执行器；
- 自动改写 Mandate；
- 复杂工时、财务、OKR 和人力资源管理；
- 甘特图自动精确排期；
- 用自由文本猜测进度；
- 跨组织多租户和复杂计费；
- 一开始兼容 Jira、Linear 等大量外部项目工具。

### 8.3 验收场景

1. GitHub Issue 自动归入正确 Project，经 Eval 后创建 Ticket 并绑定 Plan Item；
2. 用户从 Ready Plan Item 点击启动，操作生成显式 Trigger，而不是直接启动 Worker；
3. 前置 Plan Item 完成后，后续事项进入 Ready，并按 Observe/Ask/Auto 规则处理；
4. 四个 Ticket 在两个 Project 中并行，项目级并发限制生效；
5. Ticket 重启恢复后，Plan Board 和 Milestone 进度不重复或倒退；
6. Ticket 进入 blocked/failed/review 时，Portfolio 和 Attention 展示一致；
7. Project Context 更新后，新 Ticket 使用新版本，运行中 Ticket 收到影响通知但不被悄悄改权；
8. 用户可从 Project 追溯到 Plan Item、Ticket、Mandate、Trigger 和原始 Source Thread。

## 9. 指标

北极星指标：**每周按 Milestone 验收的有效交付数 / 用户投入的项目协调次数**。

| 维度 | 指标 |
|---|---|
| 执行 | Ticket 完成率、平均排队时间、Worker 利用率 |
| 规划 | Ready 到 Ticket 转化率、依赖阻塞时长、Milestone 达成率 |
| 注意力 | 每个完成 Plan Item 的人工介入次数、无效通知率 |
| 主动性 | Observe 判断精确率、主动启动撤销率 |
| 连续性 | 后续消息回到正确 Ticket 的比例、恢复成功率 |
| 可信度 | 项目健康度误判率、状态与 Ticket 事实不一致次数 |

## 10. 版本路线

| 阶段 | 目标 |
|---|---|
| P0 Domain Extension | Project / Plan Item / Binding 与原 Ticket Engine 的契约验证 |
| MVP | 多项目、里程碑、依赖、看板、上下文和健康度 |
| V1 | 项目模板、周期规划、自动风险报告、跨项目资源视图 |
| V2 | Jira/Linear 双向同步、团队权限、远程执行与私有化部署 |

## 11. 产品判断

这版不是“给 dsh-sa 外面套一个项目管理 UI”，而是增加一个不会破坏授权模型的规划层：

```text
Project / Milestone / Plan Item
               ↓ 通过 Project Source 产生 Trigger
       Eval / Policy / Mandate
               ↓
      Ticket / Assignment / Worker
               ↓
      Report / Artifact / Attention
               ↓ 投影回项目
```

项目层负责“为什么做、何时做、依赖什么”；dsh-sa 核心负责“是否被授权、由谁执行、如何持续和恢复”。
