import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { ProfileDetector } from '../src/agents/claude/detectProfile';

let dir: string;
let repo: string;
let detector: ProfileDetector;

const script = (name: string, text: string) => {
  writeFileSync(path.join(dir, name), `#!/bin/sh\n${text}\n`);
  chmodSync(path.join(dir, name), 0o755);
};
/** A shell that sets a profile, and is slow from its second start. */
const shell = (profile: string) => script('shell', `
  [ -e "${dir}/started" ] && sleep 1 && touch "${dir}/slow-done"
  echo x >> "${dir}/started"
  export CLAUDE_CONFIG_DIR='${profile}' ONLY_IN_SHELL=yes
  shift; exec sh -c "$1"`);

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'detect-'));
  repo = path.join(dir, 'repo');
  mkdirSync(repo);
  shell('/usual');
  script('direnv', 'shift 2; exec "$@"');
  detector = new ProfileDetector({ PATH: `${dir}:${process.env.PATH}`, SHELL: path.join(dir, 'shell') });
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }));

test('only waits for the shell of the user the first time', async () => {
  assert.deepEqual(await detector.detect(repo), { profile: '/usual', source: 'default' });
  assert.deepEqual(await detector.detect(repo), { profile: '/usual', source: 'default' });
  assert.equal(existsSync(path.join(dir, 'slow-done')), false);
});

test('always asks for the folder, whose settings may have changed', async () => {
  await detector.detect(repo);
  script('direnv', '[ "$ONLY_IN_SHELL" ] && export CLAUDE_CONFIG_DIR=/of-the-folder; shift 2; exec "$@"');
  assert.deepEqual(await detector.detect(repo), { profile: '/of-the-folder', source: 'folder' });
});

test('learns a change in the shell of the user for the next time', async () => {
  await detector.detect(repo);
  shell('/new');
  const profiles: (string | undefined)[] = [];
  for (let i = 0; i < 40 && profiles.at(-1) !== '/new'; i++) {
    profiles.push((await detector.detect(repo)).profile);
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.equal(profiles[0], '/usual');
  assert.equal(profiles.at(-1), '/new');
});

test('does not start several shells at the same time', async () => {
  await Promise.all([detector.prepare(), detector.detect(repo), detector.detect(repo)]);
  await Promise.all([detector.detect(repo), detector.detect(repo)]);
  await detector.detect(repo);
  // Time for all of them to start.
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(readFileSync(path.join(dir, 'started'), 'utf8'), 'x\n', 'the second one is still sleeping');
  await new Promise((done) => setTimeout(done, 1500));
  assert.equal(readFileSync(path.join(dir, 'started'), 'utf8'), 'x\nx\n');
});

test('a folder that does not exist has no known profile', async () => {
  assert.deepEqual(await detector.detect(path.join(dir, 'gone')), { source: 'unknown' });
});
