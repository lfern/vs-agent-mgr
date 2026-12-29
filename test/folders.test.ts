import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { firstFolder } from '../src/folders';

let home: string;
beforeEach(() => (home = mkdtempSync(path.join(tmpdir(), 'agent-folders-'))));
afterEach(() => rmSync(home, { recursive: true, force: true }));

test('opens where the agent is, or where it started if that folder is gone', async () => {
  const [repo, worktree, file] = ['repo', 'worktree', 'file'].map((name) => path.join(home, name));
  mkdirSync(repo);
  mkdirSync(worktree);
  writeFileSync(file, '');
  assert.equal(await firstFolder([worktree, repo]), worktree);
  rmSync(worktree, { recursive: true });
  assert.equal(await firstFolder([worktree, repo]), repo);
  assert.equal(await firstFolder([undefined, file, repo]), repo, 'a file is not a folder');
  assert.equal(await firstFolder([undefined, worktree]), undefined);
});
