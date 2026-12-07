import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseCodexThread } from './codex-thread-router.mjs';

const threads = [
  { id:'000', title:'000号员工', updatedAt:2 },
  { id:'workbench', title:'设计 AI 工作台方案', updatedAt:1 }
];

test('Codex workbench tasks route to the matching project thread', () => {
  const route = chooseCodexThread({ prompt:'修复 Smart Space Station 工作台的任务路由和上下文连续性', threads });
  assert.equal(route.id, 'workbench');
  assert.equal(route.fallback, false);
});

test('Unrecognized Codex tasks route to employee 000', () => {
  const route = chooseCodexThread({ prompt:'请计算 17 乘以 23，只回复数字', threads });
  assert.equal(route.id, '000');
  assert.equal(route.reason, 'fallback-000');
});

test('Explicit project session wins when it belongs to the project', () => {
  const route = chooseCodexThread({ prompt:'任意任务', threads, requestedThreadId:'workbench' });
  assert.equal(route.id, 'workbench');
  assert.equal(route.reason, 'explicit-session');
});
