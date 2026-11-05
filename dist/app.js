const state = {
  paused: false,
  filter: 'all',
  boardView: 'board',
  selectedTaskId: null,
  runtime: { connected:false, executors:[], tasks:[], workspace:null },
  tasks: [
    { id:'P-112', ticket:'PLAN', title:'Project health 规则引擎', desc:'等待依赖 #A-104 完成', column:'ready', priority:'P1', meta:'2 dependencies', people:['R'], progress:0 },
    { id:'P-117', ticket:'PLAN', title:'项目摘要生成策略', desc:'事实骨架 + 模型文字压缩', column:'ready', priority:'P2', meta:'Context v12', people:['R'], progress:0 },
    { id:'A-110', ticket:'TICKET', title:'SQLite project migration', desc:'默认 Project 与历史 Ticket 归属', column:'authorized', priority:'P1', meta:'Queued · slot 4', people:['W'], progress:10 },
    { id:'A-111', ticket:'TICKET', title:'Portfolio read model', desc:'Projector 可重建投影', column:'authorized', priority:'P2', meta:'Queued · slot 5', people:['W'], progress:8 },
    { id:'A-106', ticket:'TICKET', title:'Plan Item domain model', desc:'状态机与依赖环检测', column:'working', priority:'P0', meta:'worker-A-106 · 28m', people:['W','S'], progress:72 },
    { id:'A-107', ticket:'TICKET', title:'Project Resolver', desc:'GitHub / Feishu scope 归属', column:'working', priority:'P1', meta:'worker-A-107 · 16m', people:['W'], progress:46 },
    { id:'A-108', ticket:'TICKET', title:'Project Source API', desc:'显式 Trigger 与幂等 Binding', column:'needs', priority:'P0', meta:'Ready · 12m ago', people:['W','Y'], progress:100, alert:'等待合并批准' },
    { id:'A-109', ticket:'TICKET', title:'Milestone Done 规则', desc:'需要确认 PR 是否必须合并', column:'needs', priority:'P1', meta:'Blocked · 38m', people:['W','Y'], progress:58, alert:'等待一个明确回答' },
    { id:'A-103', ticket:'TICKET', title:'Project Context versioning', desc:'不可变版本与 Worker 注入', column:'done', priority:'P1', meta:'Completed · 1h', people:['W'], progress:100 },
    { id:'A-104', ticket:'TICKET', title:'Dependency graph tests', desc:'blocks / relates / duplicates', column:'done', priority:'P1', meta:'Completed · 2m', people:['W'], progress:100 },
    { id:'A-101', ticket:'TICKET', title:'Project aggregate', desc:'项目边界与 Source Binding', column:'done', priority:'P0', meta:'Merged · yesterday', people:['W'], progress:100 },
    { id:'A-102', ticket:'TICKET', title:'Panel navigation', desc:'Portfolio / Project tabs', column:'done', priority:'P2', meta:'Merged · yesterday', people:['W'], progress:100 }
  ]
};

const columnConfig = [
  { key:'ready', label:'Ready' },
  { key:'authorized', label:'Authorized' },
  { key:'working', label:'Working' },
  { key:'needs', label:'Needs person' },
  { key:'done', label:'Done' }
];

const $ = (selector, root=document) => root.querySelector(selector);
const $$ = (selector, root=document) => [...root.querySelectorAll(selector)];
const runtimeOrigin = /^(127\.0\.0\.1|localhost)$/.test(location.hostname) ? '' : 'http://127.0.0.1:4317';
const runtimeUrl = path => `${runtimeOrigin}${path}`;
const runtimeFetch = (path, options) => fetch(runtimeUrl(path), options);

async function runtimeProbe(path) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try { return await runtimeFetch(path, { signal:controller.signal }); }
  finally { clearTimeout(timeout); }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#039;','"':'&quot;'}[ch]));
}

function taskCard(task) {
  const show = state.filter === 'all'
    || (state.filter === 'active' && ['authorized','working'].includes(task.column))
    || task.column === state.filter;
  if (!show) return '';
  return `
    <article class="task-card" data-task-id="${task.id}" tabindex="0" role="button" aria-label="查看 ${escapeHtml(task.title)}">
      <div class="task-top"><span>${task.ticket} · ${task.id}</span><span class="priority">${task.priority}</span></div>
      <h4>${escapeHtml(task.title)}</h4>
      <p>${escapeHtml(task.desc)}</p>
      ${task.alert ? `<div class="task-alert">${escapeHtml(task.alert)}</div>` : ''}
      ${task.column === 'done' ? '<span class="task-done-mark">✓</span>' : ''}
      <div class="task-meta">
        <span>${escapeHtml(task.meta)}${task.executor ? ` · ${escapeHtml(task.executor)}` : ''}</span>
        <span class="task-assignees">${task.people.map(p=>`<i>${p}</i>`).join('')}</span>
      </div>
      ${task.progress && task.column !== 'done' ? `<div class="task-progress"><i style="width:${task.progress}%"></i></div>` : ''}
    </article>`;
}

function renderBoard() {
  const board = $('#board');
  const columns = state.filter === 'all'
    ? columnConfig
    : state.filter === 'active'
      ? columnConfig.filter(column => ['authorized','working'].includes(column.key))
      : columnConfig.filter(column => column.key === state.filter);
  const visibleTasks = state.tasks.filter(task => state.filter === 'all'
    || (state.filter === 'active' && ['authorized','working'].includes(task.column))
    || task.column === state.filter);
  board.classList.toggle('list-view', state.boardView === 'list');
  board.innerHTML = columns.map(column => {
    const tasks = state.tasks.filter(t => t.column === column.key);
    return `<section class="board-column" data-column="${column.key}">
      <header class="column-head"><div><i></i><h3>${column.label}</h3><span>${tasks.length}</span></div></header>
      <div class="task-stack">${tasks.map(taskCard).join('') || '<div class="empty-column">No items</div>'}</div>
    </section>`;
  }).join('');
  $('#taskCount').textContent = `${visibleTasks.length} 项`;
  const workingMetric = $('#metricWorking');
  if (workingMetric) {
    workingMetric.textContent = state.tasks.filter(task => ['authorized','working'].includes(task.column)).length;
    $('#metricNeeds').textContent = state.tasks.filter(task => task.column === 'needs').length;
    $('#metricDone').textContent = state.tasks.filter(task => task.column === 'done').length;
  }
  $$('.task-card', board).forEach(card => {
    card.addEventListener('click', () => openTask(card.dataset.taskId));
    card.addEventListener('keydown', e => { if(e.key === 'Enter') openTask(card.dataset.taskId); });
  });
}

function openTask(id) {
  const task = state.tasks.find(t => t.id === id);
  if (!task) return;
  state.selectedTaskId = id;
  $('#drawerTicket').textContent = `${task.ticket} #${task.id}`;
  $('#drawerTitle').textContent = task.title;
  $('#drawerStage').textContent = {ready:'待开始',authorized:'已授权',working:'进行中',needs:'待处理',done:'已完成'}[task.column] || task.column;
  $('#drawerWorker').textContent = task.executor ? `${task.executor}${task.sessionId ? ` · ${task.sessionId.slice(0,8)}` : ''}` : 'worker-A-108';
  $('#drawerTime').textContent = task.runtimeStatus ? task.runtimeStatus.toUpperCase() : 'Active 1h 24m';
  if (task.executor) {
    const desktopMode = task.desktop || ['desktop_queued','desktop_active'].includes(task.runtimeStatus);
    const codexRoute = task.desktop?.route;
    const permissionRequired = Boolean(task.desktop?.permissionRequired);
    const desktopDispatched = ['desktop_active','completed'].includes(task.runtimeStatus) && desktopMode;
    $('#chainTrigger').textContent = '用户明确创建';
    $('#chainEval').textContent = `已选择 · ${task.executor}${desktopMode ? ' 桌面端' : ''}`;
    $('#chainMandate').textContent = codexRoute ? `${codexRoute.project} · ${codexRoute.threadTitle}` : desktopMode ? 'desktop app · visible' : 'workspace · local';
    $('#chainTicket').textContent = {desktop_queued:'等待桌面端',desktop_active:'桌面端执行中',running:'执行中',completed:'已完成',needs_attention:'需要处理',failed:'失败'}[task.runtimeStatus] || task.column;
    $('#drawerProject').textContent = 'Smart Space Station';
    $('#drawerMilestone').textContent = 'Local Runtime';
    $('#drawerContext').textContent = codexRoute ? `Session ${codexRoute.threadId.slice(0,8)} · ${codexRoute.threadTitle}` : desktopMode ? `Ticket binding ${task.id}` : (task.sessionId ? `Session ${task.sessionId.slice(0,8)}` : 'Session not created');
    $('#drawerMandate').textContent = codexRoute ? `${codexRoute.fallback ? '000 fallback' : 'semantic route'} · desktop UI` : `${task.executor} · ${desktopMode ? 'desktop UI only' : 'workspace scoped'}`;
    const authenticated = task.runtimeStatus !== 'needs_attention';
    const finished = task.runtimeStatus === 'completed';
    $('#criteriaList').innerHTML = desktopMode
      ? `<li class="done"><i>✓</i>Trigger 已记录并归入项目</li><li class="done"><i>✓</i>Eval 已选择 ${escapeHtml(task.executor)} Desktop</li>${task.executor === 'codex' ? `<li class="${codexRoute?'done':''}"><i>${codexRoute?'✓':''}</i>${codexRoute ? `已路由到 ${escapeHtml(codexRoute.project)} / ${escapeHtml(codexRoute.threadTitle)}` : '正在匹配项目线程'}</li>` : ''}<li class="${permissionRequired?'':'done'}"><i>${permissionRequired?'':'✓'}</i>${permissionRequired?'需要授予 macOS 辅助功能权限':'Desktop Bridge 权限有效'}</li><li class="${desktopDispatched?'done':''}"><i>${desktopDispatched?'✓':''}</i>桌面端可见任务已创建</li><li class="${finished?'done':''}"><i>${finished?'✓':''}</i>任务已确认完成</li>`
      : `<li class="done"><i>✓</i>Trigger 已记录并归入项目</li><li class="done"><i>✓</i>Eval 已选择 ${escapeHtml(task.executor)} Executor</li><li class="${task.sessionId?'done':''}"><i>${task.sessionId?'✓':''}</i>Executor Session 已创建</li><li class="${authenticated?'done':''}"><i>${authenticated?'✓':''}</i>${authenticated?'执行器认证有效':'需要完成执行器登录'}</li><li class="${finished?'done':''}"><i>${finished?'✓':''}</i>任务结果已交付</li>`;
    $('#drawerReport').textContent = task.result || task.error || task.stderr || '执行器已接收任务，结构化事件会持续同步到工作台。';
    $('#artifactRow').style.display = 'none';
    const secondary = $('#stopTask');
    secondary.style.display = task.runtimeStatus === 'running' || task.runtimeStatus === 'desktop_active' ? '' : 'none';
    secondary.textContent = task.runtimeStatus === 'desktop_active' ? '确认完成' : '停止任务';
    secondary.dataset.action = task.runtimeStatus === 'desktop_active' ? 'complete' : 'stop';
    const action = $('#primaryTaskAction');
    const canRetry = ['failed','cancelled','needs_attention'].includes(task.runtimeStatus);
    action.style.display = permissionRequired || canRetry || desktopMode ? '' : 'none';
    action.textContent = permissionRequired ? '开启桌面权限' : canRetry ? `在 ${task.executor === 'codex' ? 'Codex' : 'WorkBuddy'} 中重试` : desktopMode ? `打开 ${task.executor === 'codex' ? 'Codex' : 'WorkBuddy'} 桌面端` : '重试任务';
    action.dataset.action = permissionRequired ? 'permission' : canRetry ? 'retry' : desktopMode ? 'open_desktop' : 'retry';
  } else {
    $('#chainTrigger').textContent = 'Project panel · explicit'; $('#chainEval').textContent = 'accepted · policy v18';
    $('#chainMandate').textContent = 'scope: project-api'; $('#chainTicket').textContent = 'awaiting review';
    $('#drawerProject').textContent = 'Smart Space Station'; $('#drawerMilestone').textContent = 'MVP · Control plane';
    $('#drawerContext').textContent = 'Version 12'; $('#drawerMandate').textContent = 'Explicit · active';
    $('#criteriaList').innerHTML = '<li class="done"><i>✓</i>面板操作必须产生不可变 Trigger</li><li class="done"><i>✓</i>只有 Eval 可以创建 Ticket</li><li class="done"><i>✓</i>重复请求不得重复创建 Binding</li><li><i></i>获得人工合并批准</li>';
    $('#drawerReport').textContent = '实现完成。Project Source 已接入 Engine.receive，测试覆盖显式启动、幂等重放与拒绝分支。PR #42 等待审批。';
    $('#artifactRow').style.display = ''; $('#stopTask').style.display = '';
    $('#primaryTaskAction').style.display = ''; $('#primaryTaskAction').textContent = 'Approve merge'; $('#primaryTaskAction').dataset.action = 'approve';
  }
  $('#taskDrawer').classList.add('open');
  $('#taskDrawer').setAttribute('aria-hidden','false');
  $('#drawerBackdrop').classList.add('open');
}

function closeTask() {
  state.selectedTaskId = null;
  $('#taskDrawer').classList.remove('open');
  $('#taskDrawer').setAttribute('aria-hidden','true');
  $('#drawerBackdrop').classList.remove('open');
}

function showToast(title, message) {
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerHTML = `<strong>${escapeHtml(title)}</strong><span>${escapeHtml(message)}</span>`;
  $('#toastRegion').appendChild(toast);
  setTimeout(() => toast.remove(), 4200);
}

function addActivity(title, text, color='blue') {
  const li = document.createElement('li');
  li.innerHTML = `<span class="event-dot ${color}"></span><div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(text)}</p></div><time>now</time>`;
  $('#activityList').prepend(li);
}

function runtimeTaskToBoard(task) {
  const statusColumn = { running:'working', desktop_queued:'authorized', desktop_active:'working', completed:'done', failed:'needs', cancelled:'needs', needs_attention:'needs' };
  const desktopMode = task.desktop || ['desktop_queued','desktop_active'].includes(task.status);
  return {
    id:task.id, ticket:'TICKET', title:task.title, desc:desktopMode ? `${task.executor} 桌面端` : `本地 ${task.executor} 执行器`,
    column:statusColumn[task.status] || 'authorized', priority:'P1',
    meta:task.status === 'running' ? '本地执行中' : task.status === 'desktop_active' ? '桌面端执行中' : `${task.status} · ${new Date(task.updatedAt).toLocaleTimeString()}`,
    people:[task.executor === 'codex' ? 'C' : task.executor === 'claude' ? 'A' : task.executor === 'cursor' ? 'U' : 'W'],
    progress:task.status === 'completed' ? 100 : task.status === 'desktop_active' ? 60 : task.status === 'running' ? 44 : task.status === 'desktop_queued' ? 15 : 0,
    alert:['failed','needs_attention'].includes(task.status) ? (task.error || 'Executor failed') : undefined,
    executor:task.executor, sessionId:task.sessionId, runtimeStatus:task.status, desktop:task.desktop || null,
    result:task.result || task.lastEvent?.message || '', error:task.error || '', stderr:task.stderr || ''
  };
}

function upsertRuntimeTask(task) {
  const runtimeIndex = state.runtime.tasks.findIndex(item => item.id === task.id);
  if (runtimeIndex >= 0) state.runtime.tasks[runtimeIndex] = task; else state.runtime.tasks.unshift(task);
  const boardTask = runtimeTaskToBoard(task);
  const boardIndex = state.tasks.findIndex(item => item.id === task.id);
  if (boardIndex >= 0) state.tasks[boardIndex] = boardTask; else state.tasks.unshift(boardTask);
  renderBoard();
  if (state.selectedTaskId === task.id) openTask(task.id);
  if ($('#genericView').classList.contains('active')) renderExecution();
}

async function retrySelectedTask() {
  const id = state.selectedTaskId;
  if (!id) return;
  const button = $('#primaryTaskAction');
  button.disabled = true;
  button.textContent = '正在路由…';
  try {
    const response = await runtimeFetch(`/api/tasks/${encodeURIComponent(id)}/retry`, {
      method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ executor:state.tasks.find(item => item.id === id)?.executor || 'auto' })
    });
    const task = await response.json();
    if (!response.ok) throw new Error(task.error || 'Unable to retry task');
    upsertRuntimeTask(task);
    addActivity(`Ticket ${task.id} retried`, `${task.executor} Desktop Bridge accepted the task`, 'green');
    showToast('已重新派发', `保留原 Ticket 与历史尝试，正在通过 ${task.executor} 桌面端创建任务。`);
  } catch (error) {
    showToast('改派失败', error.message);
  } finally {
    button.disabled = false;
  }
}

async function desktopAction(path, successTitle, successMessage) {
  try {
    const response = await runtimeFetch(path, { method:'POST', headers:{'content-type':'application/json'}, body:'{}' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Desktop action failed');
    showToast(successTitle, successMessage);
    return body;
  } catch (error) { showToast('Desktop Bridge 操作失败', error.message); return null; }
}

async function openSelectedDesktop() {
  const id = state.selectedTaskId;
  if (id) await desktopAction(`/api/tasks/${encodeURIComponent(id)}/open-desktop`, '已打开桌面端', '请在桌面应用中查看任务执行过程。');
}

async function openDesktopPermissions() {
  await desktopAction('/api/desktop/permissions/open', '已打开系统设置', '请为运行 Smart Space Station Runtime 的终端授予“辅助功能”权限，然后重试任务。');
}

async function completeSelectedDesktopTask() {
  const id = state.selectedTaskId;
  if (!id) return;
  const body = await desktopAction(`/api/tasks/${encodeURIComponent(id)}/complete`, '任务已确认完成', '工作台状态已更新，桌面端会话仍保留。');
  if (body?.id) upsertRuntimeTask(body);
}

async function stopSelectedTask() {
  const id = state.selectedTaskId;
  if (!id) return;
  try {
    const response = await runtimeFetch(`/api/tasks/${encodeURIComponent(id)}/cancel`, {
      method:'POST', headers:{'content-type':'application/json'}, body:'{}'
    });
    const task = await response.json();
    if (!response.ok) throw new Error(task.error || 'Unable to stop task');
    upsertRuntimeTask(task);
    showToast('任务已停止', `Ticket ${id} 已取消。`);
  } catch (error) {
    showToast('停止失败', error.message);
  }
}

async function dispatchCommand() {
  const input = $('#commandInput');
  const value = input.value.trim();
  if (!value) { input.focus(); return; }
  if (state.runtime.connected) {
    const button = $('#sendCommand');
    button.disabled = true; button.textContent = '正在路由…';
    try {
      const response = await runtimeFetch('/api/tasks', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ prompt:value, executor:$('#executorSelect').value }) });
      const task = await response.json();
      if (!response.ok) throw new Error(task.error || 'Unable to create task');
      input.value = ''; input.style.height = 'auto'; upsertRuntimeTask(task);
      addActivity(`Ticket ${task.id} started`, `${task.executor} Executor accepted the Assignment`, 'green');
      showToast('任务已进入队列', ['codex','workbuddy'].includes(task.executor) ? `Desktop Bridge 正在通过 ${task.executor} 桌面应用创建可见任务。` : `${task.executor} 正在 ${task.cwd || '项目目录'} 中执行。`);
    } catch (error) { showToast('任务启动失败', error.message); }
    finally { button.disabled = false; button.innerHTML = '开始任务 <span>→</span>'; }
    return;
  }
  const suffix = String(118 + state.tasks.length).padStart(3,'0');
  const item = { id:`P-${suffix}`, ticket:'PLAN', title:value.slice(0,34), desc:'Runtime 未连接，仅保存为待执行草稿', column:'ready', priority:'P1', meta:'Draft · local runtime required', people:['R'], progress:0 };
  state.tasks.unshift(item);
  input.value = '';
  input.style.height = 'auto';
  renderBoard();
  addActivity(`Plan Item ${item.id} created`, 'Project Source emitted explicit Trigger', 'violet');
  showToast('已保存为草稿', '运行 npm start 连接本地 Runtime 后才能调用 Codex 或 Claude Code。');
}

function pageIntro(kicker, title, text) {
  return `<div class="page-intro"><div class="eyebrow">${kicker}</div><h1>${title}</h1><p>${text}</p></div>`;
}

function renderOverview() {
  $('#overviewView').innerHTML = `${pageIntro('ATTENTION FIRST','Overview','先处理真正需要人的事项，再查看系统健康与历史。')}
    <div class="metric-grid" style="margin-top:24px"><div><span>NEEDS YOU</span><strong style="color:var(--amber)">3</strong><small>2 approvals · 1 answer</small></div><div><span>WORKING</span><strong>6</strong><small>3 projects · 5 workers</small></div><div><span>COMPLETED 24H</span><strong style="color:var(--green)">14</strong><small>92% accepted</small></div></div>
    <div class="overview-grid"><section class="overview-card"><h2>Action queue</h2>${$$('.attention-card').map(c=>c.outerHTML).join('')}</section><section class="overview-card"><h2>System health</h2><div class="placeholder-panel"><h2>All systems nominal</h2><p>GitHub、飞书、Eval、Effects 和 Outbox 均正常。Worker 使用 3 / 6 个槽位。</p></div></section></div>`;
}

function renderPortfolio() {
  const rows = [
    ['SS','Smart Space Station','On track','64%','6','2'],
    ['ID','IDaaS Console','At risk','48%','4','1'],
    ['DS','Data Studio','On track','82%','2','0'],
    ['WB','WorkBuddy Connector','Unknown','—','0','0']
  ];
  $('#portfolioView').innerHTML = `${pageIntro('4 ACTIVE PROJECTS','Portfolio','在一个视图中管理里程碑、风险、Ticket 与 Worker 容量。')}
    <div class="portfolio-table"><div class="portfolio-row header"><span>PROJECT</span><span>HEALTH</span><span>PROGRESS</span><span>OPEN TICKETS</span><span>NEEDS YOU</span></div>${rows.map(r=>`<div class="portfolio-row"><div class="portfolio-project"><i>${r[0]}</i><span><strong>${r[1]}</strong><small>Updated moments ago</small></span></div><span>${r[2]}</span><span>${r[3]}</span><span>${r[4]}</span><span>${r[5]}</span></div>`).join('')}</div>`;
}

function renderExecution() {
  const runtime = state.runtime;
  const executorCards = (runtime.executors.length ? runtime.executors : [
    {id:'dsh',name:'DeepSeek Harness',available:false,mode:'native-model',description:'原生模型执行器'},
    {id:'codex',name:'Codex Desktop',available:false,mode:'desktop-app',description:'在 Codex 桌面端创建可见 Chat'},
    {id:'claude',name:'Claude Code',available:false,mode:'external-agent',description:'Claude Session'},
    {id:'workbuddy',name:'WorkBuddy Desktop',available:false,mode:'desktop-app',description:'在 WorkBuddy 桌面端创建可见任务'},
    {id:'cursor',name:'Cursor Agent',available:false,mode:'external-agent',description:'Cursor Chat Session'}
  ]).map(executor => `<article class="executor-card">
    <div class="executor-card-head"><h3>${escapeHtml(executor.name)}</h3><span class="executor-state ${executor.available?'ready':''}">${executor.available ? (executor.mode === 'desktop-app' ? 'Desktop ready' : 'Detected') : 'Offline'}</span></div>
    <p>${escapeHtml(executor.description || '')}</p>
    <div class="executor-meta"><span>${escapeHtml(executor.mode)}</span><span>${escapeHtml(executor.version || 'not detected')}</span></div>
  </article>`).join('');
  const taskRows = runtime.tasks.length ? runtime.tasks.map(task => `<div class="runtime-task-row"><strong>${escapeHtml(task.title)}</strong><span>${escapeHtml(task.executor)}</span><span>${escapeHtml(task.status)}</span><span>${task.desktop?.route ? escapeHtml(task.desktop.route.threadTitle) : task.sessionId ? escapeHtml(task.sessionId.slice(0,8)) : 'starting'}</span></div>`).join('') : '<div class="runtime-task-row"><span>No local runtime tasks yet</span><span>—</span><span>—</span><span>—</span></div>';
  $('#genericView').innerHTML = `${pageIntro('EXECUTOR REGISTRY','Execution','Codex 与 WorkBuddy 通过桌面端执行；Claude Code、Cursor 与 Harness 保留各自执行路径。')}
    <div class="runtime-banner"><div><strong>${runtime.connected?'Local Runtime connected':'Local Runtime required'}</strong><span>${runtime.connected ? `Workspace · ${escapeHtml(runtime.workspace)}` : '托管页面不会直接访问你的 Mac；在本地启动工作台后即可执行真实任务。'}</span></div><code>cd workbench && npm start</code></div>
    <div class="executor-grid">${executorCards}</div>
    <div class="runtime-task-list">${taskRows}</div>`;
}

function renderGeneric(view) {
  if (view === 'execution') { renderExecution(); return; }
  const copy = {
    source:['SOURCE OPERATIONS','Sources','连接 GitHub、飞书和 Project Panel，检查读取位置、配置和健康度。'],
    trigger:['EVENT INTAKE','Triggers','查看 Thread、不可变 Trigger、Subscription 和 Project 归属。'],
    eval:['POLICY & ADMISSION','Eval','审查主动行为、Decision 理由、Policy 版本和匹配规则。'],
    execution:['AUTHORIZED WORK','Execution','管理 Ticket、Mandate、Assignment、Worker 槽位和恢复。'],
    settings:['SYSTEM CONTROL','Settings','配置 Source、Eval、Execution、Project defaults、Prompts 与 Deployment。']
  }[view];
  $('#genericView').innerHTML = `${pageIntro(copy[0],copy[1],copy[2])}<div class="placeholder-panel"><h2>${copy[1]} surface is connected</h2><p>这版 MVP 重点实现项目驾驶舱。该页面保留在信息架构中，下一阶段会接入 dsh-superagent Management API 的真实数据。</p></div>`;
}

async function connectRuntime() {
  const chip = $('#runtimeChip');
  const hint = $('#routingHint');
  try {
    const [healthResponse, executorsResponse, tasksResponse] = await Promise.all([runtimeProbe('/api/health'), runtimeProbe('/api/executors'), runtimeProbe('/api/tasks')]);
    if (![healthResponse, executorsResponse, tasksResponse].every(response => response.ok)) throw new Error('Runtime API unavailable');
    const [health, executors, tasks] = await Promise.all([healthResponse.json(), executorsResponse.json(), tasksResponse.json()]);
    state.runtime = { connected:true, workspace:health.workspace, executors:executors.executors, tasks:tasks.tasks };
    chip.classList.add('connected'); chip.querySelector('b').textContent = 'Local Runtime';
    hint.textContent = `${executors.executors.filter(item=>item.available).length} 个执行器可用 · ${health.workspace}`;
    const executorMetric = $('#metricExecutors');
    if (executorMetric) executorMetric.textContent = executors.executors.filter(item=>item.available).length;
    const select = $('#executorSelect');
    select.innerHTML = '<option value="auto">自动选择</option>' + executors.executors.map(item => `<option value="${item.id}" ${item.available?'':'disabled'}>${escapeHtml(item.id === 'dsh' ? 'DeepSeek Harness (dsh)' : item.name)}${item.available?'':' · 离线'}</option>`).join('');
    tasks.tasks.forEach(upsertRuntimeTask);
    const events = new EventSource(runtimeUrl('/api/events'));
    events.addEventListener('task', event => upsertRuntimeTask(JSON.parse(event.data)));
    events.onerror = () => { hint.textContent = 'Runtime event stream reconnecting…'; };
  } catch {
    state.runtime.connected = false;
    chip.classList.remove('connected'); chip.querySelector('b').textContent = 'Preview mode';
    hint.textContent = runtimeOrigin ? '浏览器未放行本机访问 · 点击顶部 Preview mode 打开本地工作台' : 'Runtime offline · run npm start';
  }
}

function switchView(view) {
  $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === view));
  $$('.view').forEach(v => v.classList.remove('active'));
  const breadcrumbTitle = {project:'工作台',overview:'待处理',portfolio:'项目',execution:'执行器',settings:'设置'}[view] || view;
  $('#breadcrumb').innerHTML = `<span>Smart Space Station</span><i>/</i><strong>${breadcrumbTitle}</strong>`;
  if (view === 'project') $('#projectView').classList.add('active');
  else if (view === 'overview') { renderOverview(); $('#overviewView').classList.add('active'); }
  else if (view === 'portfolio') { renderPortfolio(); $('#portfolioView').classList.add('active'); }
  else { renderGeneric(view); $('#genericView').classList.add('active'); }
  $('.sidebar').classList.remove('open');
}

function approveAttention() {
  const task = state.tasks.find(t => t.id === 'A-108');
  if (task) { task.column = 'done'; task.meta = 'Approved · now'; delete task.alert; }
  const card = $('[data-attention="approval"]');
  card.classList.add('resolved');
  renderBoard();
  closeTask();
  addActivity('Ticket #A-108 approved', 'Merge permission delivered to Worker', 'green');
  showToast('审批已发送', 'Ticket #A-108 将继续完成合并和结束流程。');
}

function init() {
  renderBoard();
  $$('.nav-item').forEach(item => item.addEventListener('click', () => switchView(item.dataset.view)));
  $$('.filter-button').forEach(button => button.addEventListener('click', () => {
    state.filter = button.dataset.filter;
    $$('.filter-button').forEach(b => b.classList.toggle('active', b === button));
    renderBoard();
  }));
  $$('.view-switch button').forEach(button => button.addEventListener('click', () => {
    state.boardView = button.dataset.boardView;
    $$('.view-switch button').forEach(b => b.classList.toggle('active', b === button));
    renderBoard();
  }));
  $('#sendCommand').addEventListener('click', dispatchCommand);
  $('#commandInput').addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') dispatchCommand(); });
  $('#commandInput').addEventListener('input', e => { e.target.style.height='auto'; e.target.style.height=Math.min(e.target.scrollHeight,110)+'px'; });
  $('#pauseButton').addEventListener('click', () => {
    state.paused = !state.paused;
    $('#pauseButton').classList.toggle('paused', state.paused);
    $('#pauseButton span').textContent = state.paused ? 'Resume project' : 'Pause project';
    showToast(state.paused ? 'Project paused' : 'Project resumed', state.paused ? '新的 Eval、Assignment 和自动推进已暂停。' : '队列将按优先级继续执行。');
  });
  $('#contextButton').addEventListener('click', () => { $('#contextModal').classList.add('open'); $('#modalBackdrop').classList.add('open'); $('#contextModal').setAttribute('aria-hidden','false'); });
  const closeContext = () => { $('#contextModal').classList.remove('open'); $('#modalBackdrop').classList.remove('open'); $('#contextModal').setAttribute('aria-hidden','true'); };
  $('#closeContext').addEventListener('click', closeContext); $('#modalBackdrop').addEventListener('click', closeContext);
  $('#closeDrawer').addEventListener('click', closeTask); $('#drawerBackdrop').addEventListener('click', closeTask);
  $$('.attention-card .approve-button').forEach(button => button.addEventListener('click', approveAttention));
  $('#primaryTaskAction').addEventListener('click', event => {
    const action = event.currentTarget.dataset.action;
    if (action === 'retry') retrySelectedTask();
    else if (action === 'permission') openDesktopPermissions();
    else if (action === 'open_desktop') openSelectedDesktop();
    else approveAttention();
  });
  $('#stopTask').addEventListener('click', event => event.currentTarget.dataset.action === 'complete' ? completeSelectedDesktopTask() : stopSelectedTask());
  $('.answer-button').addEventListener('click', () => { showToast('Question opened', '回答会作为 Input 送达 Ticket #A-109。'); openTask('A-109'); });
  $('#mobileMenu').addEventListener('click', () => $('.sidebar').classList.toggle('open'));
  $('#runtimeChip').addEventListener('click', () => { if (!state.runtime.connected && runtimeOrigin) location.href = 'http://127.0.0.1:4317'; });
  $$('[data-view-jump]').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.viewJump)));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeTask(); closeContext(); } if (e.key === '/' && !/input|textarea/i.test(document.activeElement.tagName)) { e.preventDefault(); $('#commandInput').focus(); } });
  setTimeout(() => showToast('Router online', '4 Sources connected · Policy v18 · Context v12'), 700);
  connectRuntime();
}

init();
