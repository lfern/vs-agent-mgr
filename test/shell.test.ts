import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { withoutShell } from '../src/shell';

let home: string;
let ticket: string;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "agent's-shell-"));
  ticket = path.join(home, 'ticket');
  writeFileSync(ticket, '');
  writeFileSync(path.join(home, '.hushlogin'), ''); // Without it, Ubuntu greets new users.
  mkdirSync(path.join(home, 'bin'));
  direnv('exit 0');
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function direnv(script: string): void {
  const file = path.join(home, 'bin/direnv');
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
}

/** Like the launcher does, with an interactive shell that reads the user's start-up file. */
async function run(command: string): Promise<string> {
  const env = { PATH: `${path.join(home, 'bin')}:${process.env.PATH}`, HOME: home };
  // Detached: an interactive shell would try to take over the terminal of the tests.
  const child = spawn('bash', ['-ic', `${withoutShell(command, ticket)}\necho SHELL`], { env, detached: true });
  child.stdin.on('error', () => undefined).end('\n');
  let output = '';
  child.stdout.setEncoding('utf8').on('data', (text: string) => (output += text));
  await once(child, 'close');
  return output;
}

test('the terminal shows only the agent and never goes back to a shell', async () => {
  assert.equal(await run("echo 'it works'"), 'it works\n');
});

test('the error of the agent stays on screen', async () => {
  const failed = await run("sh -c 'echo BOOM; exit 3'");
  assert.match(failed, /^BOOM\n[^]*code 3/);
  assert.doesNotMatch(failed, /SHELL/);
});

test('the agent gets the environment of the shell and of direnv', async () => {
  writeFileSync(path.join(home, '.bashrc'), 'export FROM_SHELL=1');
  direnv('[ "$1 $2" = "export bash" ] && echo "export FROM_DIRENV=2;"');
  assert.equal(await run('sh -c \'echo "$FROM_SHELL$FROM_DIRENV"\''), '12\n');
});

test('the agent starts even if direnv does not allow the folder', async () => {
  direnv('echo blocked >&2; exit 1');
  assert.equal(await run('echo started'), 'started\n');
});

test('a terminal that VS Code restores does not start the agent again', async () => {
  assert.equal(await run('echo started'), 'started\n');
  assert.equal(existsSync(ticket), false);
  assert.equal(await run('echo started'), '');
});
