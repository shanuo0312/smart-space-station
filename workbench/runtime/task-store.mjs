import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export class TaskStore {
  constructor(path) {
    this.path = path;
    this.tasks = [];
    try { this.tasks = JSON.parse(readFileSync(path, 'utf8')); } catch {}
    for (const task of this.tasks) {
      if (['completed','failed'].includes(task.status) && /authentication required|please .*login|not logged in|sign in to your account/i.test(task.result || task.stderr || '')) {
        task.status = 'needs_attention'; task.error = 'Executor authentication required';
      }
    }
  }

  list() { return [...this.tasks].sort((a,b) => b.createdAt.localeCompare(a.createdAt)); }
  get(id) { return this.tasks.find(task => task.id === id); }

  save(task) {
    const index = this.tasks.findIndex(item => item.id === task.id);
    if (index >= 0) this.tasks[index] = task; else this.tasks.push(task);
    mkdirSync(dirname(this.path), { recursive:true, mode:0o700 });
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, JSON.stringify(this.tasks, null, 2), { mode:0o600 });
    renameSync(temporary, this.path);
    return task;
  }
}
