import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ExecutorRegistry } from './executors.mjs';
import { TaskStore } from './task-store.mjs';
import { DesktopBridge } from './desktop-bridge.mjs';

const runtimeDir = fileURLToPath(new URL('.', import.meta.url));
const siteRoot = resolve(runtimeDir, '..');
const distRoot = join(siteRoot, 'dist');
const args = process.argv.slice(2);
const valueAfter = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : null; };
const workspaceRoot = resolve(valueAfter('--workspace') || process.env.SSS_WORKSPACE || process.cwd());
const port = Number(valueAfter('--port') || process.env.SSS_PORT || 4317);
const statePath = process.env.SSS_STATE_FILE || join(homedir(), '.smart-space-station', 'tasks.json');
const desktopBridge = new DesktopBridge({ projectPath:workspaceRoot });
const registry = new ExecutorRegistry(desktopBridge);
const store = new TaskStore(statePath);
const running = new Map();
const clients = new Set();
const hostedOrigin = process.env.SSS_HOSTED_ORIGIN || 'https://smart-space-station-workbench.shanuo.chatgpt.site';

function allowedOrigin(origin) {
  return !origin || origin === hostedOrigin || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
}

function sendJson(response, status, body) {
  response.writeHead(status, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' });
  response.end(JSON.stringify(body));
}

function emit(type, payload) {
  const message = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients) client.write(message);
}

async function readJson(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1024 * 1024) throw new Error('Request body too large');
  }
  return body ? JSON.parse(body) : {};
}

function safeWorkspace(candidate) {
  const target = resolve(candidate || workspaceRoot);
  const allowed = (process.env.SSS_ALLOWED_ROOTS || workspaceRoot).split(',').map(item => resolve(item.trim()));
  if (!allowed.some(root => target === root || target.startsWith(`${root}/`))) throw new Error('Workspace is outside SSS_ALLOWED_ROOTS');
  if (!existsSync(target) || !statSync(target).isDirectory()) throw new Error('Workspace directory does not exist');
  return target;
}

function publicTask(task) {
  const { stderr, events, ...summary } = task;
  return { ...summary, lastEvent:events.at(-1) || null, stderr:stderr.slice(-4000) };
}

async function createTask(request, response) {
  const input = await readJson(request);
  if (!input.prompt || typeof input.prompt !== 'string') return sendJson(response, 400, { error:'prompt is required' });
  const executor = registry.choose(input.executor || 'auto');
  if (!executor) return sendJson(response, 409, { error:'No executor is available' });
  const task = {
    id:`T-${Date.now().toString(36).toUpperCase()}`,
    title:input.prompt.slice(0, 80), prompt:input.prompt, executor:executor.id,
    model:input.model || null, cwd:safeWorkspace(input.cwd), sessionId:input.sessionId || null,
    status:'running', createdAt:new Date().toISOString(), updatedAt:new Date().toISOString(),
    events:[], attempts:[], stderr:'', result:''
  };
  launchTask(task, executor);
  sendJson(response, 202, publicTask(task));
}

function launchTask(task, executor) {
  store.save(task); emit('task', publicTask(task));
  if (executor.mode === 'desktop-app') {
    task.status = 'desktop_queued'; task.updatedAt = new Date().toISOString();
    store.save(task); emit('task', publicTask(task));
    desktopBridge.enqueue(executor.id, task).then(desktop => {
      task.desktop = desktop; task.sessionId = desktop.route?.threadId || task.sessionId; task.status = 'desktop_active';
      task.result = `任务已发送到 ${desktop.appName} 桌面端。请在桌面应用中查看执行过程；工作台不会使用 CLI 代跑。`;
      task.updatedAt = new Date().toISOString(); store.save(task); emit('task', publicTask(task));
    }).catch(error => {
      task.status = 'needs_attention'; task.error = error.message;
      task.desktop = { app:executor.id, transport:'macos-accessibility', permissionRequired:error.code === 'ACCESSIBILITY_REQUIRED' };
      task.updatedAt = new Date().toISOString(); store.save(task); emit('task', publicTask(task));
    });
    return;
  }
  const child = registry.run(executor, task, {
    event(event) {
      if (event.sessionId) task.sessionId = event.sessionId;
      if (event.message) task.result = event.message;
      task.events.push({ at:new Date().toISOString(), type:event.raw?.type || 'event', sessionId:event.sessionId || null, message:event.message || '' });
      task.updatedAt = new Date().toISOString(); store.save(task); emit('task', publicTask(task));
    },
    stderr(text) { task.stderr += text; task.updatedAt = new Date().toISOString(); store.save(task); emit('task', publicTask(task)); },
    error(error) { task.status='failed'; task.error=error.message; task.updatedAt=new Date().toISOString(); store.save(task); emit('task', publicTask(task)); },
    close({code,signal}) {
      running.delete(task.id);
      const needsLogin = /authentication required|please .*login|not logged in|sign in to your account/i.test(task.result || task.stderr);
      task.status = needsLogin ? 'needs_attention' : code===0 ? 'completed' : (signal ? 'cancelled' : 'failed');
      if (needsLogin) task.error = 'Executor authentication required';
      task.exitCode=code; task.signal=signal; task.updatedAt=new Date().toISOString(); store.save(task); emit('task', publicTask(task));
    }
  });
  running.set(task.id, child);
}

async function retryTask(request, response, id) {
  const task = store.get(id);
  if (!task) return sendJson(response, 404, { error:'Task not found' });
  if (running.has(id)) return sendJson(response, 409, { error:'Task is already running' });
  const input = await readJson(request);
  const executor = registry.choose(input.executor || task.executor || 'auto');
  if (!executor) return sendJson(response, 409, { error:'No executor is available' });
  task.attempts ||= [];
  task.attempts.push({
    executor:task.executor, sessionId:task.sessionId || null, status:task.status,
    result:task.result || '', error:task.error || null, startedAt:task.updatedAt
  });
  const sameExecutor = executor.id === task.executor;
  task.executor = executor.id;
  task.model = input.model || task.model || null;
  task.sessionId = sameExecutor && input.resume === true ? task.sessionId : null;
  task.status = 'running'; task.updatedAt = new Date().toISOString();
  task.events = []; task.stderr = ''; task.result = '';
  delete task.error; delete task.exitCode; delete task.signal;
  launchTask(task, executor);
  sendJson(response, 202, publicTask(task));
}

function serveStatic(pathname, response, method='GET') {
  const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = normalize(join(distRoot, relative));
  if (!file.startsWith(`${distRoot}/`) || !existsSync(file) || !statSync(file).isFile()) return false;
  const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml' };
  response.writeHead(200, { 'content-type':types[extname(file)] || 'application/octet-stream', 'cache-control':'no-cache' });
  if (method === 'HEAD') response.end(); else createReadStream(file).pipe(response); return true;
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || '127.0.0.1'}`);
  try {
    const host = request.headers.host || '';
    if (!host.match(/^(127\.0\.0\.1|localhost)(:\d+)?$/)) return sendJson(response, 403, { error:'Local Host header required' });
    const origin = request.headers.origin;
    if (!allowedOrigin(origin)) return sendJson(response, 403, { error:'Cross-origin request blocked' });
    if (origin) {
      response.setHeader('access-control-allow-origin', origin);
      response.setHeader('vary', 'Origin');
      response.setHeader('access-control-allow-private-network', 'true');
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204, {
        'access-control-allow-methods':'GET, POST, OPTIONS',
        'access-control-allow-headers':'content-type',
        'access-control-max-age':'600'
      });
      response.end();
      return;
    }
    if (request.method !== 'GET') {
      if (request.method === 'POST' && url.pathname.startsWith('/api/tasks') && !String(request.headers['content-type'] || '').startsWith('application/json')) return sendJson(response, 415, { error:'application/json required' });
    }
    if (request.method === 'GET' && url.pathname === '/api/health') return sendJson(response, 200, { ok:true, runtime:'local', workspace:workspaceRoot, version:'0.3.0', desktopBridge:{ accessibility:desktopBridge.list().every(item => !item.installed || item.accessibility) } });
    if (request.method === 'GET' && url.pathname === '/api/desktop/status') return sendJson(response, 200, { executors:desktopBridge.list() });
    if (request.method === 'POST' && url.pathname === '/api/desktop/permissions/open') {
      desktopBridge.openAccessibilitySettings(); return sendJson(response, 200, { ok:true });
    }
    if (request.method === 'GET' && url.pathname === '/api/executors') return sendJson(response, 200, { executors:registry.list().map(({command,...item}) => item) });
    if (request.method === 'GET' && url.pathname === '/api/tasks') return sendJson(response, 200, { tasks:store.list().map(publicTask) });
    if (request.method === 'POST' && url.pathname === '/api/tasks') return await createTask(request, response);
    if (request.method === 'GET' && url.pathname === '/api/events') {
      response.writeHead(200, { 'content-type':'text/event-stream', 'cache-control':'no-cache', connection:'keep-alive' });
      response.write(`event: ready\ndata: ${JSON.stringify({ ok:true })}\n\n`); clients.add(response); request.on('close', () => clients.delete(response)); return;
    }
    const retryMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/retry$/);
    if (request.method === 'POST' && retryMatch) return await retryTask(request, response, retryMatch[1]);
    const cancelMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/cancel$/);
    if (request.method === 'POST' && cancelMatch) {
      const child = running.get(cancelMatch[1]);
      if (!child) return sendJson(response, 404, { error:'Running task not found' });
      child.kill('SIGTERM'); return sendJson(response, 202, { ok:true });
    }
    const taskMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)$/);
    if (request.method === 'GET' && taskMatch) {
      const task = store.get(taskMatch[1]); return task ? sendJson(response, 200, publicTask(task)) : sendJson(response, 404, { error:'Task not found' });
    }
    const openDesktopMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/open-desktop$/);
    if (request.method === 'POST' && openDesktopMatch) {
      const task = store.get(openDesktopMatch[1]);
      if (!task) return sendJson(response, 404, { error:'Task not found' });
      const app = desktopBridge.open(task.executor); return sendJson(response, 200, { ok:true, app:app.appName });
    }
    const completeMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/complete$/);
    if (request.method === 'POST' && completeMatch) {
      const task = store.get(completeMatch[1]);
      if (!task) return sendJson(response, 404, { error:'Task not found' });
      if (task.status !== 'desktop_active') return sendJson(response, 409, { error:'Only active desktop tasks can be marked complete' });
      task.status='completed'; task.updatedAt=new Date().toISOString(); store.save(task); emit('task', publicTask(task));
      return sendJson(response, 200, publicTask(task));
    }
    if ((request.method === 'GET' || request.method === 'HEAD') && serveStatic(url.pathname, response, request.method)) return;
    sendJson(response, 404, { error:`Not found: ${basename(url.pathname)}` });
  } catch (error) { sendJson(response, 400, { error:error.message }); }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Smart Space Station runtime: http://127.0.0.1:${port}`);
  console.log(`Workspace: ${workspaceRoot}`);
  console.log(`Executors: ${registry.list().map(item => `${item.id}=${item.available?'ready':'offline'}`).join(', ')}`);
  console.log(`Desktop Bridge accessibility: ${desktopBridge.list().some(item => item.accessibility) ? 'granted' : 'required'}`);
});

for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => {
  for (const child of running.values()) child.kill('SIGTERM');
  for (const client of clients) client.end();
  clients.clear();
  server.close(() => process.exit(0));
});
