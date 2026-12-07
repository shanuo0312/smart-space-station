const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
const { existsSync, readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { homedir } = require('node:os');
const path = require('node:path');
const http = require('node:http');

const RUNTIME_PORT = 4317;
const RUNTIME_URL = `http://127.0.0.1:${RUNTIME_PORT}`;
let mainWindow = null;
let runtimeProcess = null;
let runtimeOwnedByApp = false;

app.setName('Smart Space Station');

function settingsPath() { return path.join(app.getPath('userData'), 'settings.json'); }
function readSettings() {
  try { return JSON.parse(readFileSync(settingsPath(), 'utf8')); }
  catch { return {}; }
}
function writeSettings(settings) {
  mkdirSync(path.dirname(settingsPath()), { recursive:true });
  writeFileSync(settingsPath(), `${JSON.stringify(settings, null, 2)}\n`, { mode:0o600 });
}
function defaultWorkspace() {
  const candidates = [
    process.env.SSS_WORKSPACE,
    app.isPackaged ? null : path.resolve(__dirname, '../..'),
    path.join(homedir(), 'Project', 'VibeCoding', 'smart-space-station'),
    path.join(homedir(), 'Projects', 'smart-space-station'),
    path.join(homedir(), 'Documents')
  ].filter(Boolean);
  return candidates.find(candidate => existsSync(candidate)) || homedir();
}
function workspace() {
  const configured = readSettings().workspace;
  return configured && existsSync(configured) ? configured : defaultWorkspace();
}
function healthCheck(timeout=800) {
  return new Promise(resolve => {
    const request = http.get(`${RUNTIME_URL}/api/health`, { timeout }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => {
        try { resolve(response.statusCode === 200 && JSON.parse(body).runtime === 'local'); }
        catch { resolve(false); }
      });
    });
    request.on('timeout', () => { request.destroy(); resolve(false); });
    request.on('error', () => resolve(false));
  });
}
async function waitForRuntime(attempts=50) {
  for (let attempt=0; attempt<attempts; attempt += 1) {
    if (await healthCheck()) return true;
    await new Promise(resolve => setTimeout(resolve, 120));
  }
  return false;
}
async function startRuntime() {
  if (await healthCheck()) { runtimeOwnedByApp = false; return; }
  const runtimeScript = path.join(app.getAppPath(), 'runtime', 'server.mjs');
  runtimeProcess = spawn(process.execPath, [runtimeScript, '--workspace', workspace(), '--port', String(RUNTIME_PORT)], {
    env:{ ...process.env, ELECTRON_RUN_AS_NODE:'1', SSS_DESKTOP_HOST:'electron' },
    stdio:['ignore', 'pipe', 'pipe']
  });
  runtimeOwnedByApp = true;
  runtimeProcess.stdout.on('data', chunk => console.log(`[runtime] ${String(chunk).trim()}`));
  runtimeProcess.stderr.on('data', chunk => console.error(`[runtime] ${String(chunk).trim()}`));
  runtimeProcess.once('exit', () => { runtimeProcess = null; runtimeOwnedByApp = false; });
  if (!(await waitForRuntime())) throw new Error('Local Runtime did not become ready on port 4317.');
}
function stopRuntime() {
  if (runtimeProcess && runtimeOwnedByApp) runtimeProcess.kill('SIGTERM');
  runtimeProcess = null;
  runtimeOwnedByApp = false;
}
async function chooseWorkspace() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title:'选择 AI 任务工作目录', defaultPath:workspace(), properties:['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths[0]) return;
  if (!runtimeOwnedByApp && await healthCheck()) {
    await dialog.showMessageBox(mainWindow, {
      type:'warning', title:'Runtime 正由其他进程运行',
      message:'请先退出终端中运行的 Smart Space Station Runtime，再切换工作目录。'
    });
    return;
  }
  writeSettings({ ...readSettings(), workspace:result.filePaths[0] });
  stopRuntime();
  await startRuntime();
  await mainWindow.loadURL(`${RUNTIME_URL}/?desktop=1`);
}
function buildMenu() {
  const template = [
    {
      label:'Smart Space Station', submenu:[
        { role:'about' }, { type:'separator' },
        { label:'选择工作目录…', accelerator:'CmdOrCtrl+Shift+O', click:() => chooseWorkspace().catch(showLaunchError) },
        { label:'打开当前工作目录', click:() => shell.openPath(workspace()) },
        { type:'separator' }, { role:'hide' }, { role:'hideOthers' }, { role:'unhide' },
        { type:'separator' }, { role:'quit' }
      ]
    },
    { role:'editMenu' },
    {
      label:'显示', submenu:[
        { role:'reload' }, { role:'forceReload' }, { type:'separator' },
        { role:'resetZoom' }, { role:'zoomIn' }, { role:'zoomOut' },
        { type:'separator' }, { role:'togglefullscreen' }
      ]
    },
    { label:'窗口', submenu:[{ role:'minimize' }, { role:'zoom' }, { type:'separator' }, { role:'front' }] },
    {
      role:'help', submenu:[
        { label:'打开辅助功能设置', click:() => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility') }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
function createWindow() {
  mainWindow = new BrowserWindow({
    title:'Smart Space Station', width:1480, height:940, minWidth:1080, minHeight:720,
    backgroundColor:'#02080d', titleBarStyle:'hiddenInset', trafficLightPosition:{ x:18, y:18 }, show:false,
    webPreferences:{ contextIsolation:true, nodeIntegration:false, sandbox:true, spellcheck:false }
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(RUNTIME_URL)) shell.openExternal(url);
    return { action:'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(RUNTIME_URL)) { event.preventDefault(); shell.openExternal(url); }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  return mainWindow.loadURL(`${RUNTIME_URL}/?desktop=1`);
}
async function showLaunchError(error) {
  console.error(error);
  await dialog.showMessageBox(mainWindow, {
    type:'error', title:'Smart Space Station 启动失败', message:error.message,
    detail:'请确认 4317 端口未被其他程序占用，然后重新打开 App。'
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', () => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); }
  });
  app.whenReady().then(async () => {
    buildMenu();
    try { await startRuntime(); await createWindow(); }
    catch (error) { await showLaunchError(error); app.quit(); }
  });
}
app.on('activate', () => { if (!mainWindow) createWindow().catch(showLaunchError); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', stopRuntime);
