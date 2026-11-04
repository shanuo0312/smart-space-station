import { accessSync, constants, existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { homedir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';

function executableOnPath(name) {
  if (!name) return null;
  if (name.includes('/') && existsSync(name)) return name;
  for (const directory of (process.env.PATH || '').split(delimiter)) {
    const candidate = join(directory, name);
    try { accessSync(candidate, constants.X_OK); return candidate; } catch {}
  }
  return null;
}

export function firstExecutable(candidates) {
  return candidates.map(executableOnPath).find(Boolean) || null;
}

function versionOf(command) {
  if (!command) return null;
  const result = spawnSync(command, ['--version'], { encoding: 'utf8', timeout: 3000 });
  return result.status === 0 ? (result.stdout || result.stderr).trim().split('\n')[0] : null;
}

export function codexArgs({ prompt, cwd, sessionId, model }) {
  if (sessionId) {
    return ['exec', 'resume', sessionId, prompt, '--json', ...(model ? ['--model', model] : [])];
  }
  return ['exec', '--json', '--color', 'never', '--approve-for-me', '--cd', cwd, ...(model ? ['--model', model] : []), prompt];
}

export function claudeArgs({ prompt, sessionId, model }) {
  return ['--print', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', ...(sessionId ? ['--resume', sessionId] : []), ...(model ? ['--model', model] : []), prompt];
}

export function workbuddyArgs({ prompt, sessionId, model }) {
  return ['--print', '--output-format', 'stream-json', '--permission-mode', 'acceptEdits', ...(sessionId ? ['--resume', sessionId] : []), ...(model ? ['--model', model] : []), prompt];
}

export function cursorArgs({ prompt, cwd, sessionId, model }) {
  return ['--print', '--output-format', 'stream-json', '--auto-review', '--sandbox', 'enabled', '--workspace', cwd, ...(sessionId ? ['--resume', sessionId] : []), ...(model ? ['--model', model] : []), prompt];
}

function jsonLineEvents(stream, onEvent) {
  let pending = '';
  stream.setEncoding('utf8');
  stream.on('data', chunk => {
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try { onEvent(JSON.parse(line)); } catch { onEvent({ type: 'output', text: line }); }
    }
  });
  stream.on('end', () => {
    if (!pending.trim()) return;
    try { onEvent(JSON.parse(pending)); } catch { onEvent({ type: 'output', text: pending }); }
  });
}

function extractSessionId(executor, event) {
  if (executor === 'codex') return event.thread_id || event.threadId || (event.type === 'thread.started' ? event.thread_id : null);
  if (executor === 'cursor') return event.chat_id || event.chatId || event.session_id || event.sessionId || null;
  return event.session_id || event.sessionId || event.conversation_id || event.conversationId || null;
}

export function extractMessage(event) {
  if (typeof event.item?.text === 'string') return event.item.text;
  if (typeof event.item?.message === 'string') return event.item.message;
  if (typeof event.result === 'string') return event.result;
  if (typeof event.message === 'string') return event.message;
  if (typeof event.text === 'string') return event.text;
  const content = event.item?.content || event.message?.content || event.content;
  if (Array.isArray(content)) return content.map(item => item?.text || '').filter(Boolean).join('\n');
  return '';
}

export class ExecutorRegistry {
  constructor() {
    const configuredWorkBuddy = process.env.SSS_WORKBUDDY_COMMAND || 'workbuddy';
    const configuredCodex = process.env.SSS_CODEX_COMMAND || 'codex';
    const configuredDsh = process.env.SSS_DSH_COMMAND || null;
    const bundledCodex = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';
    const bundledWorkBuddy = '/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/bin/codebuddy';
    const cursorAgent = process.env.SSS_CURSOR_COMMAND || join(homedir(), '.local', 'bin', 'cursor-agent');
    this.executors = new Map([
      ['dsh', { id:'dsh', name:'DeepSeek Harness', command:executableOnPath(configuredDsh), mode:'native-model', description:'保留原生 Harness Session 与模型 Provider。' }],
      ['codex', { id:'codex', name:'Codex', command:firstExecutable([configuredCodex, bundledCodex]), mode:'external-agent', description:'通过 codex exec JSONL 管理 Thread 与 Turn。' }],
      ['claude', { id:'claude', name:'Claude Code', command:executableOnPath('claude'), mode:'external-agent', description:'通过 stream-json 管理 Claude Session。' }],
      ['workbuddy', { id:'workbuddy', name:'WorkBuddy', command:executableOnPath(configuredWorkBuddy) || executableOnPath(bundledWorkBuddy), mode:'external-agent', description:'通过内置 CodeBuddy CLI 管理 WorkBuddy Session。', env:{ CODEBUDDY_FORCE_LITE_WB_BUNDLE:'1' } }],
      ['cursor', { id:'cursor', name:'Cursor Agent', command:executableOnPath(cursorAgent), mode:'external-agent', description:'通过 Cursor Agent stream-json 管理 Chat Session。' }]
    ]);
  }

  list() {
    return [...this.executors.values()].map(item => {
      if (item.version === undefined) item.version = versionOf(item.command);
      const { env, ...visible } = item;
      return { ...visible, available:Boolean(item.command), command:item.command || null };
    });
  }

  choose(requested='auto') {
    if (requested !== 'auto') {
      const selected = this.executors.get(requested);
      if (!selected) throw new Error(`Unknown executor: ${requested}`);
      if (!selected.command) throw new Error(`${selected.name} is not installed or configured`);
      return selected;
    }
    return ['codex','claude','workbuddy','cursor','dsh'].map(id => this.executors.get(id)).find(item => item?.command) || null;
  }

  run(executor, request, callbacks) {
    let args;
    if (executor.id === 'codex') args = codexArgs(request);
    else if (executor.id === 'claude') args = claudeArgs(request);
    else if (executor.id === 'workbuddy') args = workbuddyArgs(request);
    else if (executor.id === 'cursor') args = cursorArgs(request);
    else throw new Error('DshExecutor requires a configured Harness management bridge; set SSS_DSH_COMMAND after installing the bridge.');

    const child = spawn(executor.command, args, {
      cwd: request.cwd,
      env: { ...process.env, ...(executor.env || {}) },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    jsonLineEvents(child.stdout, event => {
      const sessionId = extractSessionId(executor.id, event);
      const message = extractMessage(event);
      callbacks.event({ raw:event, sessionId, message });
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', text => callbacks.stderr(text));
    child.on('error', callbacks.error);
    child.on('close', (code, signal) => callbacks.close({ code, signal }));
    return child;
  }
}
