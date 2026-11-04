import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeArgs, codexArgs, cursorArgs, workbuddyArgs, ExecutorRegistry, extractMessage, firstExecutable } from './executors.mjs';

test('Codex starts in a constrained workspace-write sandbox', () => {
  const args = codexArgs({ prompt:'run tests', cwd:'/tmp/project', model:'gpt-test' });
  assert.deepEqual(args.slice(0, 2), ['exec','--json']);
  assert.ok(args.includes('--approve-for-me'));
  assert.ok(!args.includes('--sandbox'));
  assert.ok(args.includes('/tmp/project'));
  assert.ok(!args.includes('--dangerously-bypass-approvals-and-sandbox'));
});

test('Codex resume preserves the external session', () => {
  const args = codexArgs({ prompt:'continue', cwd:'/tmp/project', sessionId:'thread-1' });
  assert.deepEqual(args.slice(0, 4), ['exec','resume','thread-1','continue']);
});

test('Claude uses structured streaming without permission bypass', () => {
  const args = claudeArgs({ prompt:'review', sessionId:'session-1', model:'sonnet' });
  assert.ok(args.includes('stream-json'));
  assert.ok(args.includes('acceptEdits'));
  assert.ok(args.includes('--resume'));
  assert.ok(!args.includes('--dangerously-skip-permissions'));
});

test('Registry exposes all five executor contracts', () => {
  assert.deepEqual(new ExecutorRegistry().list().map(item => item.id), ['dsh','codex','claude','workbuddy','cursor']);
});

test('Codex agent messages are projected into task results', () => {
  assert.equal(extractMessage({ type:'item.completed', item:{ type:'agent_message', text:'RUNTIME_OK' } }), 'RUNTIME_OK');
});

test('WorkBuddy uses its structured headless session protocol', () => {
  const args = workbuddyArgs({ prompt:'task', sessionId:'wb-1' });
  assert.ok(args.includes('stream-json'));
  assert.ok(args.includes('acceptEdits'));
  assert.ok(!args.includes('--dangerously-skip-permissions'));
});

test('Cursor uses sandbox and auto-review without force mode', () => {
  const args = cursorArgs({ prompt:'task', cwd:'/tmp/project', sessionId:'chat-1' });
  assert.ok(args.includes('enabled'));
  assert.ok(args.includes('--auto-review'));
  assert.ok(!args.includes('--force'));
  assert.ok(!args.includes('--yolo'));
});

test('Executable discovery falls back to absolute application paths', () => {
  assert.equal(firstExecutable(['definitely-not-installed', '/bin/sh']), '/bin/sh');
});
