import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dispatchScript = fileURLToPath(new URL('./desktop-dispatch.applescript', import.meta.url));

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
  constructor() { this.tail = Promise.resolve(); }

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
    if (!app.accessibility) {
      const error = new Error('Desktop Bridge needs macOS Accessibility permission');
      error.code = 'ACCESSIBILITY_REQUIRED';
      throw error;
    }
    const prompt = `[Smart Space Station · ${task.id}]\n${task.prompt}`.slice(0, 100_000);
    const result = run('osascript', [dispatchScript], {
      env:{ ...process.env, SSS_DESKTOP_TARGET:id, SSS_DESKTOP_PROMPT:prompt }
    });
    if (result.status !== 0) throw new Error((result.stderr || result.stdout || 'Desktop dispatch failed').trim());
    return {
      app:id, bundleId:app.bundleId, appName:app.appName,
      dispatchedAt:new Date().toISOString(), transport:'macos-accessibility', receipt:result.stdout.trim()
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

