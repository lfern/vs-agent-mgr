import * as path from 'node:path';
import * as vscode from 'vscode';
import { accountsOf, accountsToOffer, choicesForNewRepo, usualParent } from './catalog';
import { resolveCheckout } from './git';
import { t } from './l10n';
import type { Launcher } from './launcher';
import type { Account, AgentAdapter, AgentSession, DetectedAccount } from './model';
import type { Signals } from './signals';
import { addRepo } from './store';
import type { Node, RepoTree } from './tree';

/** Starts and resumes sessions. */
export class SessionCommands implements vscode.Disposable {
  private readonly subscriptions: vscode.Disposable[];

  constructor(
    private readonly adapters: AgentAdapter[],
    private readonly launcher: Launcher,
    private readonly signals: Signals,
    private readonly tree: RepoTree,
  ) {
    const register = (name: string, run: (node: Node) => unknown) =>
      vscode.commands.registerCommand(`agentMgr.${name}`, run);
    this.subscriptions = [
      register('resume', (node) => this.resumeNode(node, false)),
      register('resumeInWindow', (node) => this.resumeNode(node, true)),
      register('newSession', (node) => this.startInNode(node, false)),
      register('newSessionInWindow', (node) => this.startInNode(node, true)),
      register('addRepo', () => this.addRepo()),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.offerRestore()),
    ];
  }

  /** VS Code does not let us ask before a tab is closed, so we offer to undo it. */
  async offerReopen(sessionId: string): Promise<void> {
    const reopen = t('Reopen');
    const choice = await vscode.window.showInformationMessage(t('Session closed. The conversation is saved.'), reopen);
    if (choice === reopen) await this.reopen(sessionId);
  }

  private async reopen(sessionId: string): Promise<void> {
    const session = await this.tree.findSession(sessionId);
    if (session) await this.resume(session, session.cwd, false);
    else void vscode.window.showWarningMessage(t('The session was not found in the history.'));
  }

  /** After a restart, the agents of this window are gone, but their conversations are not. */
  async offerRestore(): Promise<void> {
    if (!vscode.workspace.isTrusted) return;
    const lost = await this.launcher.lost();
    if (!lost.length) return;
    const reopen = t('Reopen');
    const choice = await vscode.window.showInformationMessage(
      t('Sessions that were open when VS Code closed: {0}', lost.length),
      reopen,
    );
    await this.launcher.forgetLost();
    if (choice !== reopen) return;
    await this.launcher.closeEmptyShells(lost.length);
    for (const { sessionId } of lost) await this.reopen(sessionId!);
  }

  dispose(): void {
    vscode.Disposable.from(...this.subscriptions).dispose();
  }

  private async resumeNode(node: Node, ownWindow: boolean): Promise<void> {
    if (node.kind === 'session') await this.resume(node.entry.session, node.entry.folder, ownWindow);
  }

  private async resume(session: AgentSession, folder: string, ownWindow: boolean): Promise<void> {
    const adapter = this.adapters.find((a) => a.id === session.agentId)!;
    await this.signals.clear(this.signals.alerts.filter((a) => a.sessionId === session.id).map((a) => a.file));
    await this.launcher.run(
      {
        kind: 'run',
        folder,
        cwd: session.cwd,
        title: `${path.basename(folder)}: ${session.title}`,
        command: await adapter.resumeCommand(session),
        agentId: adapter.id,
        sessionId: session.id,
      },
      ownWindow,
    );
  }

  private async startInNode(node: Node, ownWindow: boolean): Promise<void> {
    if (node.kind !== 'repo' && node.kind !== 'worktree') return;
    const folder = node.kind === 'repo' ? node.repo.path : node.worktree.folder;
    const { all, detected } = await this.readAccounts(folder);
    const accounts = accountsToOffer(accountsOf(node.repo), all, detected);
    const account = accounts.length < 2 ? accounts[0] : await askAccount(accounts, folder, detected);
    if (account) await this.start(account, folder, ownWindow);
  }

  private async start(account: Account, folder: string, ownWindow: boolean): Promise<void> {
    const adapter = this.adapters.find((a) => account.id.startsWith(`${a.id}:`));
    if (!adapter) return;
    await this.launcher.run(
      {
        kind: 'run',
        folder,
        cwd: folder,
        title: t('{0}: new session', path.basename(folder)),
        command: await adapter.newSessionCommand(account.id, folder),
        agentId: adapter.id,
      },
      ownWindow,
    );
  }

  /** Any folder, used before or not: adds it to the list and, if wanted, starts a session. */
  private async addRepo(): Promise<void> {
    await this.tree.refresh();
    const picked = await askFolder(usualParent(this.tree.repos.map((r) => r.path)));
    if (!picked) return;
    const { repo, folder } = await resolveCheckout(picked);
    const isListed = this.tree.repos.some((r) => r.path === repo);
    const { all, detected } = await this.readAccounts(folder);
    const choice = await askWhatToDo(repo, isListed, choicesForNewRepo(all, detected), detected);
    if (!choice) return;
    if (!isListed) await this.tree.change((s) => addRepo(s, repo));
    if (choice.account) await this.start(choice.account, folder, false);
  }

  /** All accounts, and the one the user has set for a folder. */
  private readAccounts(folder: string): Thenable<{ all: Account[]; detected: DetectedAccount }> {
    // Claude is the only agent for now.
    const [adapter] = this.adapters;
    return vscode.window.withProgress({ location: { viewId: 'agentMgr.repos' } }, async () => {
      const [all, detected] = await Promise.all([adapter.listAccounts(), adapter.detectAccount(folder)]);
      return { all, detected };
    });
  }
}

async function askFolder(start: string | undefined): Promise<string | undefined> {
  const picked = await vscode.window.showOpenDialog({
    title: t('Add repo'),
    openLabel: t('Add'),
    canSelectFiles: false,
    canSelectFolders: true,
    defaultUri: start ? vscode.Uri.file(start) : undefined,
  });
  return picked?.[0].fsPath;
}

async function askAccount(accounts: Account[], folder: string, detected: DetectedAccount): Promise<Account | undefined> {
  const items = accounts.map((a) => ({ label: a.label, description: whyAccount(a, detected), account: a }));
  const title = t('{0}: which account?', path.basename(folder));
  return (await vscode.window.showQuickPick(items, { title, placeHolder: accountHelp(detected) }))?.account;
}

type Choice = vscode.QuickPickItem & { account?: Account };

/** Nothing if it was cancelled; no account to only add the repo. */
async function askWhatToDo(
  repo: string,
  isListed: boolean,
  accounts: Account[],
  detected: DetectedAccount,
): Promise<Choice | undefined> {
  const open: Choice[] = accounts.map((account) => ({
    label: `$(comment-discussion) ${t('Open Claude with {0}', account.label)}`,
    description: whyAccount(account, detected),
    account,
  }));
  const onlyAdd: Choice = { label: `$(add) ${t('Only add to the list')}` };
  const items = isListed ? open : [...open.slice(0, 1), onlyAdd, ...open.slice(1)];
  const name = path.basename(repo);
  const title = isListed ? t('{0} is already in the list', name) : t('{0}: what do you want to do?', name);
  return vscode.window.showQuickPick(items, { title, placeHolder: accountHelp(detected) });
}

function whyAccount(account: Account, { account: found, source }: DetectedAccount): string | undefined {
  if (account.id !== found?.id) return undefined;
  return source === 'folder' ? t('set in its .envrc') : t('your default account');
}

function accountHelp({ source }: DetectedAccount): string | undefined {
  if (source !== 'unknown') return undefined;
  return t('Could not find out its account. If it has an .envrc, it may need "direnv allow".');
}
