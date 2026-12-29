import * as path from 'node:path';
import * as vscode from 'vscode';
import { firstFolder } from './folders';
import { t } from './l10n';
import type { Launcher, OpenSession } from './launcher';
import type { Node } from './tree';

/** Opens a normal terminal where an agent works, or in the folder of a repo or worktree. */
export async function openShell(target: OpenSession | Node, launcher: Launcher): Promise<void> {
  const cwd = await firstFolder(await foldersOf(target, launcher));
  if (!cwd) {
    void vscode.window.showWarningMessage(t('The folder no longer exists.'));
    return;
  }
  vscode.window.createTerminal({ cwd, name: path.basename(cwd) }).show();
}

/** The best first. */
async function foldersOf(target: OpenSession | Node, launcher: Launcher): Promise<(string | undefined)[]> {
  if ('signalFile' in target) return [target.agentFolder, target.cwd];
  switch (target.kind) {
    case 'session': {
      const { session, folder } = target.entry;
      const running = (await launcher.sessions()).find((s) => s.sessionId === session.id);
      return [running?.agentFolder, session.cwd, folder];
    }
    case 'worktree':
      return [target.worktree.folder];
    case 'repo':
      return [target.repo.path];
    case 'group':
      return [];
  }
}
