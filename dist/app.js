const state = {
  paused: false,
  filter: 'all',
  boardView: 'board',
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

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#039;','"':'&quot;'}[ch]));
}

function taskCard(task) {
  const show = state.filter === 'all' || task.column === 'needs';
  if (!show) return '';
  return `
    <article class="task-card" data-task-id="${task.id}" tabindex="0" role="button" aria-label="查看 ${escapeHtml(task.title)}">
      <div class="task-top"><span>${task.ticket} · ${task.id}</span><span class="priority">${task.priority}</span></div>
      <h4>${escapeHtml(task.title)}</h4>
      <p>${escapeHtml(task.desc)}</p>
      ${task.alert ? `<div class="task-alert">${escapeHtml(task.alert)}</div>` : ''}
      ${task.column === 'done' ? '<span class="task-done-mark">✓</span>' : ''}
      <div class="task-meta">
        <span>${escapeHtml(task.meta)}</span>
        <span class="task-assignees">${task.people.map(p=>`<i>${p}</i>`).join('')}</span>
      </div>
      ${task.progress && task.column !== 'done' ? `<div class="task-progress"><i style="width:${task.progress}%"></i></div>` : ''}
    </article>`;
}

function renderBoard() {
  const board = $('#board');
  const columns = columnConfig.filter(c => state.filter === 'all' || c.key === 'needs');
  board.classList.toggle('list-view', state.boardView === 'list');
  board.innerHTML = columns.map(column => {
    const tasks = state.tasks.filter(t => t.column === column.key);
    return `<section class="board-column" data-column="${column.key}">
      <header class="column-head"><div><i></i><h3>${column.label}</h3><span>${tasks.length}</span></div></header>
      <div class="task-stack">${tasks.map(taskCard).join('') || '<div class="empty-column">No items</div>'}</div>
    </section>`;
  }).join('');
  $('#taskCount').textContent = `${state.tasks.length} items`;
  $$('.task-card', board).forEach(card => {
    card.addEventListener('click', () => openTask(card.dataset.taskId));
    card.addEventListener('keydown', e => { if(e.key === 'Enter') openTask(card.dataset.taskId); });
  });
}

function openTask(id) {
  const task = state.tasks.find(t => t.id === id);
  if (!task) return;
  $('#drawerTicket').textContent = `${task.ticket} #${task.id}`;
  $('#drawerTitle').textContent = task.title;
  $('#drawerStage').textContent = task.column === 'needs' ? 'NEEDS PERSON' : task.column.toUpperCase();
  $('#taskDrawer').classList.add('open');
  $('#taskDrawer').setAttribute('aria-hidden','false');
  $('#drawerBackdrop').classList.add('open');
}

function closeTask() {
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

function dispatchCommand() {
  const input = $('#commandInput');
  const value = input.value.trim();
  if (!value) { input.focus(); return; }
  const suffix = String(118 + state.tasks.length).padStart(3,'0');
  const item = { id:`P-${suffix}`, ticket:'PLAN', title:value.slice(0,34), desc:'从 Router 命令创建 · 等待 Eval', column:'ready', priority:'P1', meta:'New · explicit trigger', people:['R'], progress:0 };
  state.tasks.unshift(item);
  input.value = '';
  input.style.height = 'auto';
  renderBoard();
  addActivity(`Plan Item ${item.id} created`, 'Project Source emitted explicit Trigger', 'violet');
  showToast('Router 已接收', '已创建 Plan Item，并提交给 Eval 判断授权范围。');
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

function renderGeneric(view) {
  const copy = {
    source:['SOURCE OPERATIONS','Sources','连接 GitHub、飞书和 Project Panel，检查读取位置、配置和健康度。'],
    trigger:['EVENT INTAKE','Triggers','查看 Thread、不可变 Trigger、Subscription 和 Project 归属。'],
    eval:['POLICY & ADMISSION','Eval','审查主动行为、Decision 理由、Policy 版本和匹配规则。'],
    execution:['AUTHORIZED WORK','Execution','管理 Ticket、Mandate、Assignment、Worker 槽位和恢复。'],
    settings:['SYSTEM CONTROL','Settings','配置 Source、Eval、Execution、Project defaults、Prompts 与 Deployment。']
  }[view];
  $('#genericView').innerHTML = `${pageIntro(copy[0],copy[1],copy[2])}<div class="placeholder-panel"><h2>${copy[1]} surface is connected</h2><p>这版 MVP 重点实现项目驾驶舱。该页面保留在信息架构中，下一阶段会接入 dsh-superagent Management API 的真实数据。</p></div>`;
}

function switchView(view) {
  $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === view));
  $$('.view').forEach(v => v.classList.remove('active'));
  const breadcrumbTitle = view.charAt(0).toUpperCase() + view.slice(1);
  $('#breadcrumb').innerHTML = `<span>Workspace</span><i>/</i><strong>${breadcrumbTitle}</strong>`;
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
  $$('.approve-button').forEach(button => button.addEventListener('click', approveAttention));
  $('.answer-button').addEventListener('click', () => { showToast('Question opened', '回答会作为 Input 送达 Ticket #A-109。'); openTask('A-109'); });
  $('#mobileMenu').addEventListener('click', () => $('.sidebar').classList.toggle('open'));
  $$('[data-view-jump]').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.viewJump)));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeTask(); closeContext(); } if (e.key === '/' && !/input|textarea/i.test(document.activeElement.tagName)) { e.preventDefault(); $('#commandInput').focus(); } });
  setTimeout(() => showToast('Router online', '4 Sources connected · Policy v18 · Context v12'), 700);
}

init();
