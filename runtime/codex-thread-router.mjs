import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DEFAULT_CODEX_PROJECT = 'smart-space-station';
export const DEFAULT_CODEX_FALLBACK = '000号员工';

const ROUTE_ALIASES = new Map([
  ['设计 AI 工作台方案', [
    'smart space station', 'smart-space-station', '工作台', 'super agent', 'dsh-sa',
    'router', 'worker', '任务路由', '任务管理', '项目管理', 'workbuddy',
    'executor runtime', 'desktop bridge'
  ]]
]);

function normalize(value='') {
  return value.toLowerCase().replace(/[\s_./\\-]+/g, ' ').replace(/[^a-z0-9\u3400-\u9fff ]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function tokens(value='') {
  const text = normalize(value);
  const result = new Set(text.split(' ').filter(token => /^[a-z0-9]/.test(token) && token.length >= 2));
  const chinese = text.replace(/[^\u3400-\u9fff]/g, '');
  for (let index = 0; index < chinese.length - 1; index += 1) result.add(chinese.slice(index, index + 2));
  return result;
}

function scoreThread(promptTokens, thread) {
  const aliases = ROUTE_ALIASES.get(thread.title) || [];
  const titleTokens = tokens([thread.title, ...aliases].join(' '));
  let overlap = 0;
  for (const token of promptTokens) if (titleTokens.has(token)) overlap += /[\u3400-\u9fff]/.test(token) ? 2 : 3;
  return overlap;
}

export function chooseCodexThread({ prompt, threads, requestedThreadId=null, fallbackTitle=DEFAULT_CODEX_FALLBACK }) {
  if (!Array.isArray(threads) || threads.length === 0) throw new Error('No Codex threads were found in the smart-space-station project');
  const fallback = threads.find(thread => thread.title === fallbackTitle || thread.title.includes(fallbackTitle));
  if (!fallback) throw new Error(`Codex fallback thread “${fallbackTitle}” was not found in the smart-space-station project`);

  if (requestedThreadId) {
    const requested = threads.find(thread => thread.id === requestedThreadId);
    if (requested) return { ...requested, fallback:false, score:1000, reason:'explicit-session' };
  }

  const promptTokens = tokens(prompt);
  const ranked = threads
    .filter(thread => thread.id !== fallback.id)
    .map(thread => ({ ...thread, score:scoreThread(promptTokens, thread) }))
    .sort((left, right) => right.score - left.score || right.updatedAt - left.updatedAt);
  const best = ranked[0];
  if (best && best.score >= 4) return { ...best, fallback:false, reason:'semantic-match' };
  return { ...fallback, fallback:true, score:best?.score || 0, reason:'fallback-000' };
}

export class CodexThreadRouter {
  constructor({ projectPath, projectName=DEFAULT_CODEX_PROJECT, fallbackTitle=DEFAULT_CODEX_FALLBACK }={}) {
    this.projectPath = resolve(projectPath || process.cwd());
    this.projectName = projectName;
    this.fallbackTitle = fallbackTitle;
    this.catalogPath = join(homedir(), '.codex', 'sqlite', 'codex.db');
  }

  threads() {
    if (!existsSync(this.catalogPath)) return [];
    const database = new DatabaseSync(this.catalogPath, { readOnly:true });
    try {
      return database.prepare(`
        SELECT thread_id AS id, display_title AS title, cwd, project_id AS projectId,
               source_recency_at AS updatedAt
        FROM local_thread_catalog
        WHERE host_id = 'local' AND missing_candidate = 0 AND cwd = ?
        ORDER BY source_recency_at DESC
      `).all(this.projectPath).map(row => ({ ...row, updatedAt:Number(row.updatedAt || 0) }));
    } finally {
      database.close();
    }
  }

  route(task) {
    const selected = chooseCodexThread({
      prompt:task.prompt, threads:this.threads(), requestedThreadId:task.sessionId, fallbackTitle:this.fallbackTitle
    });
    return {
      project:this.projectName, projectPath:this.projectPath,
      threadId:selected.id, threadTitle:selected.title,
      fallback:selected.fallback, score:selected.score, reason:selected.reason
    };
  }
}
