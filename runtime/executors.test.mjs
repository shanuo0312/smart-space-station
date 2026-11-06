import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { claudeArgs, cursorArgs, ExecutorRegistry, extractMessage, firstExecutable } from './executors.mjs';
import { desktopApp } from './desktop-bridge.mjs';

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

test('Codex and WorkBuddy use desktop transport when desktop apps are installed', () => {
  const bridge = { status:id => ({ installed:['codex','workbuddy'].includes(id) }) };
  const executors = new ExecutorRegistry(bridge).list();
  assert.equal(executors.find(item => item.id === 'codex').mode, 'desktop-app');
  assert.equal(executors.find(item => item.id === 'workbuddy').mode, 'desktop-app');
  assert.equal(executors.find(item => item.id === 'codex').command, null);
});

test('Desktop app registry uses the real macOS bundle identifiers', () => {
  assert.equal(desktopApp('codex').bundleId, 'com.openai.codex');
  assert.equal(desktopApp('workbuddy').bundleId, 'com.tencent.workbuddy.mac');
});

test('Codex agent messages are projected into task results', () => {
  assert.equal(extractMessage({ type:'item.completed', item:{ type:'agent_message', text:'RUNTIME_OK' } }), 'RUNTIME_OK');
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

test('WorkBuddy desktop dispatch submits through the real composer and verifies acceptance', () => {
  const scriptPath = fileURLToPath(new URL('./desktop-dispatch.applescript', import.meta.url));
  const script = readFileSync(scriptPath, 'utf8');
  assert.match(script, /on firstWindowForProcess\(processName\)/);
  assert.match(script, /on findEditableInWindow\(windowElement\)/);
  assert.match(script, /set allElements to entire contents of windowElement/);
  assert.match(script, /candidateValue contains "\[Smart Space Station"/);
  assert.match(script, /settable of valueAttribute/);
  assert.match(script, /set composerX to/);
  assert.match(script, /set composerY to/);
  assert.match(script, /set sendX to/);
  assert.match(script, /set sendY to/);
  assert.match(script, /tell process processName/);
  assert.match(script, /reopen/);
  assert.match(script, /repeat with windowAttempt from 1 to 10/);
  assert.match(script, /repeat with fallbackWindowAttempt from 1 to 6/);
  assert.match(script, /WorkBuddy window disappeared before composer input/);
  assert.match(script, /set keyboardFallback to true/);
  assert.match(script, /repeat with verifyAttempt from 1 to 4/);
  assert.match(script, /set initialSpaceCountLabel to/);
  assert.match(script, /currentSpaceCountLabel is not initialSpaceCountLabel/);
  assert.match(script, /WorkBuddy task or space list did not change after Return submission/);
  assert.match(script, /set largestArea to 0/);
  assert.match(script, /repeat with candidateWindow in windows/);
  assert.match(script, /repeat with sendAttempt from 1 to 12/);
  assert.match(script, /keystroke "a" using command down/);
  assert.match(script, /keystroke "v" using command down/);
  assert.match(script, /WorkBuddy Send control stayed disabled after paste/);
  assert.match(script, /WorkBuddy did not accept the submitted task/);
  assert.ok(!/set isEnabled to enabled of rootElement/.test(script));
  assert.ok(!/set workBuddyProcess to it/.test(script));
  assert.ok(!/findEditableElement\(window 1\)/.test(script));
  assert.ok(!/findNamedElement\(window 1, "新建任务"/.test(script));
  assert.ok(!/WorkBuddy New Task control was not found/.test(script));
  assert.ok(!/set value of promptField to taskPrompt/.test(script));
  assert.ok(!/set promptField to my findEditableInWindow/.test(script));
});
