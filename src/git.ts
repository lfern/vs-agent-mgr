import { readFile, stat } from 'node:fs/promises';
import * as path from 'node:path';

export interface Checkout {
  /** Main repo folder; the same for all its worktrees. */
  repo: string;
  /** Folder to open: the repo itself or one of its worktrees. */
  folder: string;
  /** Whether the session's folder still exists. */
  exists: boolean;
}

/** Finds the repo of a folder by reading git's own files. Works for deleted worktrees too. */
export async function resolveCheckout(cwd: string): Promise<Checkout> {
  if (await isDirectory(cwd)) {
    const folder = await findGitRoot(cwd);
    return folder
      ? { repo: await mainRepo(folder), folder, exists: true }
      : { repo: cwd, folder: cwd, exists: true };
  }

  // Deleted folder: the usual worktree locations still tell us the repo.
  const match = /^(.+?)\/(?:\.claude\/worktrees|\.worktrees)\/[^/]+/.exec(cwd);
  if (match) {
    const parent = await resolveCheckout(match[1]);
    return { repo: parent.repo, folder: match[0], exists: false };
  }
  return { repo: cwd, folder: cwd, exists: false };
}

async function findGitRoot(start: string): Promise<string | undefined> {
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (await stat(path.join(dir, '.git')).catch(() => undefined)) return dir;
    if (dir === path.dirname(dir)) return undefined;
  }
}

async function mainRepo(folder: string): Promise<string> {
  try {
    // In a worktree `.git` is a file pointing to <repo>/.git/worktrees/<name>, which has
    // a `commondir` file. Submodules have no `commondir`, so they stay as their own repo.
    const pointer = /^gitdir:\s*(.+)$/m.exec(await readFile(path.join(folder, '.git'), 'utf8'));
    if (!pointer) return folder;
    const gitDir = path.resolve(folder, pointer[1].trim());
    const common = path.resolve(gitDir, (await readFile(path.join(gitDir, 'commondir'), 'utf8')).trim());
    return path.basename(common) === '.git' ? path.dirname(common) : common;
  } catch {
    return folder;
  }
}

async function isDirectory(dir: string): Promise<boolean> {
  return stat(dir).then((s) => s.isDirectory(), () => false);
}
