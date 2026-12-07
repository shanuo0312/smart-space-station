import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { CodexThreadRouter } from './codex-thread-router.mjs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sourceDispatchScript = fileURLToPath(new URL('./desktop-dispatch.applescript', import.meta.url));
const unpackedDispatchScript = sourceDispatchScript.replace(`${join('app.asar', 'runtime')}`, `${join('app.asar.unpacked', 'runtime')}`);
const dispatchScript = existsSync(unpackedDispatchScript) ? unpackedDispatchScript : sourceDispatchScript;
const execFileAsync = promisify(execFile);

const DESKTOP_APPS = {
  codex: {
    id:'codex', name:'Codex Desktop', appName:'ChatGPT', bundleId:'com.openai.codex',
    path:'/Applications/ChatGPT.app', description:'通过 Codex 桌面端创建可见 Chat。'
  },
  workbuddy: {
    id:'workbuddy', name:'WorkBuddy Desktop', appName:'WorkBuddy', bundleId:'com.tencent.workbuddy.mac',
    path:'/Applications/WorkBuddy.app', description:'通过 WorkBuddy 桌面端创建可见任务。'
  }
};

function run(command, args, options={}) {
  return spawnSync(command, args, { encoding:'utf8', timeout:20_000, ...options });
}

export function accessibilityEnabled() {
  if (process.platform !== 'darwin') return false;
  const result = run('osascript', ['-e', 'tell application "System Events" to get UI elements enabled']);
  return result.status === 0 && result.stdout.trim() === 'true';
}

export function desktopApp(id) { return DESKTOP_APPS[id] || null; }

export class DesktopBridge {
  constructor({ projectPath }={}) {
    this.tail = Promise.resolve();
    this.codexRouter = new CodexThreadRouter({ projectPath });
  }

  status(id) {
    const app = desktopApp(id);
    if (!app) return null;
    const installed = existsSync(app.path);
    return { ...app, installed, accessibility:accessibilityEnabled(), available:installed };
  }

  list() { return Object.keys(DESKTOP_APPS).map(id => this.status(id)); }

  enqueue(id, task) {
    const operation = () => this.dispatch(id, task);
    const pending = this.tail.then(operation, operation);
    this.tail = pending.catch(() => {});
    return pending;
  }

  async dispatch(id, task) {
    const app = this.status(id);
    if (!app?.installed) throw new Error(`${id} desktop app is not installed`);
    const route = id === 'codex' ? this.codexRouter.route(task) : null;
    const prompt = `[Smart Space Station · ${task.id}]\n${task.prompt}`.slice(0, 100_000);
    let stdout = '';
    const promptDirectory = await mkdtemp(join(tmpdir(), 'smart-space-station-'));
    const promptPath = join(promptDirectory, 'prompt.txt');
    try {
      await writeFile(promptPath, prompt, 'utf8');
      ({ stdout } = await execFileAsync('osascript', [dispatchScript], {
        encoding:'utf8', timeout:30_000, maxBuffer:1024 * 1024,
        env:{
          ...process.env, SSS_DESKTOP_TARGET:id, SSS_DESKTOP_PROMPT_FILE:promptPath,
          SSS_CODEX_THREAD_ID:route?.threadId || '', SSS_CODEX_THREAD_TITLE:route?.threadTitle || ''
        }
      }));
    } catch (cause) {
      const timedOut = cause?.code === 'ETIMEDOUT' || cause?.killed;
      const message = (cause?.stderr || cause?.stdout || (timedOut ? 'Desktop dispatch timed out while locating app controls' : cause?.message || 'Desktop dispatch failed')).trim();
      const error = new Error(message);
      if (/assistive|accessibility|not authorized|不允许辅助|辅助功能/i.test(message)) error.code = 'ACCESSIBILITY_REQUIRED';
      throw error;
    } finally {
      await rm(promptDirectory, { recursive:true, force:true });
    }
    return {
      app:id, bundleId:app.bundleId, appName:app.appName,
      dispatchedAt:new Date().toISOString(), transport:'macos-accessibility', receipt:stdout.trim(),
      ...(id === 'workbuddy' ? { submissionVerified:true } : {}),
      ...(route ? { route } : {})
    };
  }

  open(id) {
    const app = this.status(id);
    if (!app?.installed) throw new Error(`${id} desktop app is not installed`);
    const result = run('open', ['-a', app.appName]);
    if (result.status !== 0) throw new Error((result.stderr || 'Unable to open desktop app').trim());
    return app;
  }

  openAccessibilitySettings() {
    const result = run('open', ['x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility']);
    if (result.status !== 0) throw new Error((result.stderr || 'Unable to open Accessibility settings').trim());
  }
}

