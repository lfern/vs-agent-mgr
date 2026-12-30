import * as path from 'node:path';
import * as vscode from 'vscode';
import { ClaudeAdapter } from './agents/claude/adapter';
import { Alerts } from './alerts';
import { t, useLanguage } from './l10n';
import { Launcher, type OpenSession } from './launcher';
import { registerListCommands } from './listCommands';
import type { AgentAdapter } from './model';
import { OpenSessionsView } from './openSessions';
import { openShell } from './openShell';
import { QuotaMonitor } from './quotaMonitor';
import { SessionCommands } from './sessionCommands';
import { Signals } from './signals';
import { openStore } from './store';
import { RepoTree, type Node } from './tree';

/** Creates the parts and connects them. What each one does is in its own module. */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  useLanguage(vscode.env.language, (message, ...args) => vscode.l10n.t(message, ...args));
  const storage = context.globalStorageUri.fsPath;
  const adapters: AgentAdapter[] = [new ClaudeAdapter(path.join(storage, 'settings'))];

  const store = openStore(path.join(storage, 'state.json'));
  const signals = new Signals(
    storage,
    adapters,
    (file, signal) => launcher.learnSession(file, signal),
    (alert) => void alerts.announce(alert),
  );
  const quota = new QuotaMonitor(storage, adapters);
  const launcher = new Launcher(
    storage,
    signals.inbox.dir,
    quota.inbox.dir,
    (file) => void signals.clear([file]),
    (sessionId) => void sessions.offerReopen(sessionId),
  );
  const tree = new RepoTree(adapters, store, signals);
  const view = vscode.window.createTreeView('agentMgr.repos', {
    treeDataProvider: tree,
    dragAndDropController: tree,
    canSelectMany: true,
    showCollapseAll: true,
  });
  const openSessions = new OpenSessionsView(launcher, signals, tree);
  const alerts = new Alerts(storage, launcher, signals, tree, view);
  const sessions = new SessionCommands(adapters, launcher, signals, tree);

  const showAccount = () => {
    view.description = tree.account ? t('account {0}', tree.account.label) : undefined;
    void quota.showOnly(tree.accountId, tree.account);
  };
  const showTabButton = () =>
    void vscode.commands.executeCommand('setContext', 'agentMgr.sessionInFront', !!launcher.activeSession());
  const { registerCommand } = vscode.commands;

  context.subscriptions.push(
    signals,
    launcher,
    view,
    quota,
    alerts,
    sessions,
    registerListCommands(tree, view, store),
    openSessions,
    registerCommand('agentMgr.goToOpen', ({ signalFile }: OpenSession) => alerts.goTo(signalFile)),
    registerCommand('agentMgr.closeOpen', ({ signalFile }: OpenSession) => launcher.close(signalFile)),
    registerCommand('agentMgr.openShell', (target: OpenSession | Node) => openShell(target, launcher)),
    registerCommand('agentMgr.openShellOfTab', () => {
      const session = launcher.activeSession();
      return session && openShell(session, launcher);
    }),
    launcher.onDidChangeActive(showTabButton),
    // Links in the quota tooltip.
    registerCommand('agentMgr.extendQuota', (account: string) => quota.extend(account, 5)),
    registerCommand('agentMgr.snoozeQuota', (account: string) => quota.snooze(account, 1)),
    tree.onDidChangeTreeData(showAccount),
    view.onDidChangeVisibility((e) => e.visible && void tree.refresh()),
    vscode.window.onDidChangeWindowState((e) => e.focused && view.visible && void tree.refresh()),
  );

  // The launcher first: signals need to know which terminals belong to this window.
  await launcher.start();
  openSessions.selectActive();
  showTabButton();
  await signals.start();
  await tree.reloadState();
  void sessions.offerRestore();
  await quota.start();
  for (const adapter of adapters) void adapter.prepare();
}
