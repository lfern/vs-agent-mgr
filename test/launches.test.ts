import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { isNewShell, isRunning, lostSessions, parseProcesses, processesOf, type Launch } from '../src/launches';

const launch = (name: string, pid: number, extra: Partial<Launch> = {}): Launch => ({
  signalFile: `/signals/${name}.json`, command: '', pid, sessionId: name, window: '/repo', ...extra,
});
const agent = (name: string) => ({ age: 5, command: `bash -mc rm '/tickets/${name}.json'; claude` });

test('reads the age and the command of each process', () => {
  const text = '    1    01:02 /sbin/init\n  234 2-03:04:05 bash -mc a  b\nnoise\n  9 01:00:00 [idle]\n';
  assert.deepEqual([...parseProcesses(text)], [
    [1, { age: 62, command: '/sbin/init' }],
    [234, { age: 2 * 86400 + 3 * 3600 + 4 * 60 + 5, command: 'bash -mc a  b' }],
    [9, { age: 3600, command: '[idle]' }],
  ]);
});

test('finds the processes that exist and ignores the rest', async () => {
  const child = spawn('sleep', ['30']);
  try {
    const found = await processesOf([child.pid!, undefined]);
    assert.equal(found.get(child.pid!)?.command, 'sleep 30');
    assert.equal((await processesOf([])).size, 0);
  } finally {
    child.kill();
  }
});

test('without ps, a process that exists may be the session, and is never a new shell', async () => {
  const gone = spawn('true');
  await new Promise((done) => gone.once('exit', done));
  const processes = await processesOf([process.pid, gone.pid], '/no/such/ps');
  assert.equal(isRunning(launch('a', process.pid), processes), true);
  assert.equal(isRunning(launch('b', gone.pid!), processes), false);
  assert.equal(isNewShell(processes.get(process.pid), 1e9), false);
});

test('a ps that does not know our options, as in Alpine, is not an answer', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ps-'));
  try {
    const ps = path.join(dir, 'ps');
    writeFileSync(ps, '#!/bin/sh\necho "ps: unrecognized option: p" >&2\nexit 1\n', { mode: 0o755 });
    assert.equal(isRunning(launch('a', process.pid), await processesOf([process.pid], ps)), true);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('a process with a reused number is not the session', () => {
  const processes = new Map([[1, agent('a')], [2, { age: 5, command: '/usr/bin/other' }]]);
  assert.equal(isRunning(launch('a', 1), processes), true);
  assert.equal(isRunning(launch('b', 2), processes), false);
  assert.equal(isRunning(launch('c', 3), processes), false);
});

test('the lost sessions are the ones of this window that stopped without being closed', () => {
  const processes = new Map([[1, agent('alive')], [2, agent('moved-again')]]);
  const lost = lostSessions([
    launch('alive', 1),
    launch('gone', 10),
    launch('gone-twice', 11, { sessionId: 'gone' }),
    launch('elsewhere', 12, { window: '/other' }),
    launch('never-started', 13, { sessionId: undefined }),
    launch('moved', 14, { sessionId: 'moved' }),
    launch('moved-again', 2, { sessionId: 'moved' }),
  ], processes, '/repo');
  assert.deepEqual(lost.map((l) => l.sessionId), ['gone']);
});

test('a new shell is one that started with the window', () => {
  assert.equal(isNewShell({ age: 12, command: 'bash' }, 10), true);
  assert.equal(isNewShell({ age: 3600, command: 'bash' }, 10), false);
  assert.equal(isNewShell(undefined, 10), false);
});
