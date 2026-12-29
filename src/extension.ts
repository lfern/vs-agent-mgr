import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ClaudeAdapter } from './agents/claude/adapter';
import { Launcher, type OpenSession } from './launcher';
import { accountsOf, accountsToOffer } from './catalog';
import { resolveCheckout } from './git';
import { t, useLanguage } from './l10n';
import type { Account, AgentAdapter, AgentSession, DetectedAccount } from './model';
import { OpenSessionsView } from './openSessions';
import { openShell } from './openShell';
import { QuotaMonitor } from './quotaMonitor';
import { Signals, type Alert } from './signals';
import { playSound } from './sound';
import { addRepo, moveToProject, openStore, removeRepos, type Store } from './store';
import { RepoTree, type Node } from './tree';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  useLanguage(vscode.env.language, (message, ...args) => vscode.l10n.t(message, ...args));
  const storage = context.globalStorageUri.fsPath;
  const adapters: AgentAdapter[] = [new ClaudeAdapter(path.join(storage, 'settings'))];

  const store = openStore(path.join(storage, 'state.json'));
  const signals = new Signals(
    storage,
    adapters,
    (file, signal) => launcher.learnSession(file, signal),
    (alert) => void announce(alert),
  );
  const quota = new QuotaMonitor(storage, adapters);
  const launcher = new Launcher(
    storage,
    signals.inbox.dir,
    quota.inbox.dir,
    (file) => void signals.clear([file]),
    (sessionId) => void offerReopen(sessionId),
  );
  const tree = new RepoTree(adapters, store, signals);
  const view = vscode.window.createTreeView('agentMgr.repos', {
    treeDataProvider: tree,
    dragAndDropController: tree,
    canSelectMany: true,
    showCollapseAll: true,
  });
  const openSessions = new OpenSessionsView(launcher, signals, tree);
  const openView = vscode.window.createTreeView('agentMgr.open', { treeDataProvider: openSessions });
  const alertBar = vscode.window.createStatusBarItem('agentMgr.alerts', vscode.StatusBarAlignment.Left, 0);
  alertBar.name = t('Agent alerts');
  alertBar.command = 'agentMgr.showAlerts';

  const describe = async (alert: Alert) => {
    const session = await tree.findSession(alert.sessionId);
    return { title: session?.title ?? t('New session'), repo: path.basename(alert.cwd) };
  };

  async function announce(alert: Alert): Promise<void> {
    const own = launcher.owns(alert.file);
    // Only the window that runs the session makes a sound, so it is heard once.
    if (own && vscode.workspace.getConfiguration('agentMgr').get('sound')) {
      void playSound(alert.kind, storage).catch(() => undefined);
    }
    if (launcher.isLookingAt(alert.file)) return signals.clear([alert.file]);
    if (!own && !vscode.window.state.focused) return;

    const { title, repo } = await describe(alert);
    const go = t('Go to session');
    const choice =
      alert.kind === 'done'
        ? await vscode.window.showInformationMessage(t('{0} has finished in {1}: {2}', alert.agentLabel, repo, title), go)
        : await vscode.window.showWarningMessage(t('{0} needs you in {1}: {2}', alert.agentLabel, repo, title), go);
    if (choice === go) await goTo(alert);
  }

  async function goTo(alert: Alert): Promise<void> {
    await launcher.show(alert.file);
    await signals.clear([alert.file]);
  }

  const showAlertCount = () => {
    const count = signals.alerts.length;
    const text = count === 1 ? t('1 session is waiting for you') : t('{0} sessions are waiting for you', count);
    view.badge = count ? { value: count, tooltip: text } : undefined;
    alertBar.text = `$(bell-dot) ${count}`;
    alertBar.tooltip = text;
    if (count) alertBar.show();
    else alertBar.hide();
  };

  const markTabs = () =>
    launcher.markTabs(
      (file) => signals.stateOf(file),
      ({ sessionId, title, cwd }) => {
        const known = sessionId ? tree.knownSession(sessionId) : undefined;
        return known ? `${path.basename(cwd ?? known.cwd)}: ${known.title}` : title ?? t('Session');
      },
    );

  const clearSeen = () =>
    void signals.clear(signals.alerts.map((a) => a.file).filter((file) => launcher.isLookingAt(file)));

  const change = async (update: Parameters<Store['update']>[0]) => {
    await store.update(update);
    await tree.reloadState();
  };

  const showAccount = () => {
    view.description = tree.account ? t('account {0}', tree.account.label) : undefined;
    void quota.showOnly(tree.accountId, tree.account);
  };

  /** All accounts, and the one the user has set for a folder. */
  const readAccounts = (folder: string) =>
    vscode.window.withProgress({ location: { viewId: 'agentMgr.repos' } }, async () => {
      // Claude is the only agent for now.
      const [all, detected] = await Promise.all([adapters[0].listAccounts(), adapters[0].detectAccount(folder)]);
      return { all, detected };
    });

  const whyAccount = (account: Account, { account: found, source }: DetectedAccount) =>
    account.id !== found?.id ? undefined : source === 'folder' ? t('set in its .envrc') : t('your default account');

  const accountHelp = ({ source }: DetectedAccount) =>
    source === 'unknown'
      ? t('Could not find out its account. If it has an .envrc, it may need "direnv allow".')
      : undefined;

  const resume = async (node: Node, ownWindow: boolean) => {
    if (node.kind !== 'session') return;
    await resumeSession(node.entry.session, node.entry.folder, ownWindow);
  };

  const resumeSession = async (session: AgentSession, folder: string, ownWindow: boolean) => {
    const adapter = adapters.find((a) => a.id === session.agentId)!;
    await signals.clear(signals.alerts.filter((a) => a.sessionId === session.id).map((a) => a.file));
    await launcher.run(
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
  };

  /** VS Code does not let us ask before a tab is closed, so we offer to undo it. */
  async function offerReopen(sessionId: string): Promise<void> {
    const reopen = t('Reopen');
    const choice = await vscode.window.showInformationMessage(t('Session closed. The conversation is saved.'), reopen);
    if (choice !== reopen) return;
    const session = await tree.findSession(sessionId);
    if (session) await resumeSession(session, session.cwd, false);
    else void vscode.window.showWarningMessage(t('The session was not found in the history.'));
  }

  const newSession = async (node: Node, ownWindow: boolean) => {
    if (node.kind !== 'repo' && node.kind !== 'worktree') return;
    const folder = node.kind === 'repo' ? node.repo.path : node.worktree.folder;
    const { all, detected } = await readAccounts(folder);
    const accounts = accountsToOffer(accountsOf(node.repo), all, detected);
    const account =
      accounts.length < 2
        ? accounts[0]
        : (
            await vscode.window.showQuickPick(
              accounts.map((a) => ({ label: a.label, description: whyAccount(a, detected), account: a })),
              { title: t('{0}: which account?', path.basename(folder)), placeHolder: accountHelp(detected) },
            )
          )?.account;
    if (account) await startSession(account, folder, ownWindow);
  };

  const startSession = async (account: Account, folder: string, ownWindow: boolean) => {
    const adapter = adapters.find((a) => account.id.startsWith(`${a.id}:`));
    if (!adapter) return;
    await launcher.run(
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
  };

  /** Any folder, used before or not: adds it to the list and, if wanted, starts a session. */
  const addFolder = async () => {
    await tree.refresh();
    const parents = tree.repos.map((r) => path.dirname(r.path));
    const count = (dir: string) => parents.filter((p) => p === dir).length;
    const usual = [...parents].sort((a, b) => count(b) - count(a))[0];
    const [picked] =
      (await vscode.window.showOpenDialog({
        title: t('Add repo'),
        openLabel: t('Add'),
        canSelectFiles: false,
        canSelectFolders: true,
        defaultUri: usual ? vscode.Uri.file(usual) : undefined,
      })) ?? [];
    if (!picked) return;

    const { repo, folder } = await resolveCheckout(picked.fsPath);
    const known = tree.repos.find((r) => r.path === repo);
    const { all, detected } = await readAccounts(folder);
    const [first, ...others] = accountsToOffer([], all, detected);
    const rest = [...others, ...all].filter((a, i, list) => a.id !== first?.id && list.findIndex((b) => b.id === a.id) === i);
    const open = (account: Account) => ({
      label: `$(comment-discussion) ${t('Open Claude with {0}', account.label)}`,
      description: whyAccount(account, detected),
      account: account as Account | undefined,
    });
    const onlyAdd = { label: `$(add) ${t('Only add to the list')}`, description: undefined, account: undefined };
    const choice = await vscode.window.showQuickPick(
      [...(first ? [open(first)] : []), ...(known ? [] : [onlyAdd]), ...rest.map(open)],
      {
        title: known ? t('{0} is already in the list', path.basename(repo)) : t('{0}: what do you want to do?', path.basename(repo)),
        placeHolder: accountHelp(detected),
      },
    );
    if (!choice) return;
    if (!known) await change((s) => addRepo(s, repo));
    if (choice.account) await startSession(choice.account, folder, false);
  };

  const search = (query: string) => {
    tree.search(query);
    view.message = query.trim() ? t('Searching: {0}', query.trim()) : undefined;
    void vscode.commands.executeCommand('setContext', 'agentMgr.filtering', !!query.trim());
  };

  const askProjectName = (value = '') =>
    vscode.window.showInputBox({
      title: t('Project name'),
      value,
      validateInput: (text) => (text.trim() ? undefined : t('Enter a name')),
    });

  /** Commands get the clicked node and, with several selected, all of them. */
  const reposOf = (node: Node, selected?: Node[]) =>
    (selected?.includes(node) ? selected : [node]).flatMap((n) => (n.kind === 'repo' ? [n.repo.path] : []));

  let lastQuery = '';
  const commands: Record<string, (node: Node, selected?: Node[]) => unknown> = {
    search: () => {
      const input = vscode.window.createInputBox();
      input.title = t('Search by project, repo or title');
      input.value = lastQuery;
      input.onDidChangeValue((value) => search((lastQuery = value)));
      input.onDidAccept(() => input.hide());
      input.onDidHide(() => input.dispose());
      input.show();
    },
    clearSearch: () => search((lastQuery = '')),
    refresh: () => tree.refresh(),
    showAutomated: () => change((s) => void (s.showAutomated = true)),
    hideAutomated: () => change((s) => void (s.showAutomated = false)),

    resume: (node) => resume(node, false),
    resumeInWindow: (node) => resume(node, true),
    addRepo: addFolder,
    removeRepo: (node, selected) => {
      const chosen = selected?.includes(node) ? selected : [node];
      // Only those without sessions: the others would come back from the history.
      const repos = chosen.flatMap((n) =>
        n.kind === 'repo' && !n.repo.main.length && !n.repo.worktrees.length ? [n.repo.path] : [],
      );
      return change((s) => removeRepos(s, repos));
    },
    newSession: (node) => newSession(node, false),
    newSessionInWindow: (node) => newSession(node, true),

    selectAccount: async () => {
      if (!tree.accounts.length) await tree.refresh();
      const all = { label: t('All'), id: undefined };
      const items = [all, ...tree.accounts.map((a) => ({ label: a.label, id: a.id }))].map((i) => ({
        ...i,
        description: i.id === tree.account?.id ? t('current') : undefined,
      }));
      const choice = await vscode.window.showQuickPick(items, { title: t('Account to show') });
      if (choice) await change((s) => void (s.account = choice.id));
    },
    showAlerts: async () => {
      const items = await Promise.all(
        signals.alerts.map(async (alert) => {
          const { title, repo } = await describe(alert);
          return { label: title, description: repo, detail: alert.kind === 'done' ? t('Finished') : t('Needs you'), alert };
        }),
      );
      const choice = await vscode.window.showQuickPick(items, { title: t('Sessions waiting for you') });
      if (choice) await goTo(choice.alert);
    },

    pin: (node, selected) => {
      const repos = reposOf(node, selected);
      return change((s) => void (s.pinned = [...new Set([...s.pinned, ...repos])]));
    },
    unpin: (node, selected) => {
      const repos = reposOf(node, selected);
      return change((s) => void (s.pinned = s.pinned.filter((r) => !repos.includes(r))));
    },
    newProject: async () => {
      const name = await askProjectName();
      if (name) await change((s) => void s.projects.push({ id: randomUUID(), name: name.trim(), repos: [] }));
    },
    moveToProject: async (node, selected) => {
      const repos = reposOf(node, selected);
      const { projects } = await store.read();
      const create = { label: `$(new-folder) ${t('New project…')}`, id: 'new' };
      const none = { label: `$(close) ${t('No project')}`, id: undefined };
      const choice = await vscode.window.showQuickPick(
        [...projects.map((p) => ({ label: p.name, id: p.id })), create, none],
        { title: t('Move to project') },
      );
      if (!choice) return;
      if (choice !== create) return change((s) => moveToProject(s, repos, choice.id));
      const name = await askProjectName();
      if (!name) return;
      await change((s) => {
        const id = randomUUID();
        s.projects.push({ id, name: name.trim(), repos: [] });
        moveToProject(s, repos, id);
      });
    },
    renameProject: async (node) => {
      if (node.kind !== 'group') return;
      const name = await askProjectName(node.group.label);
      if (name) {
        await change((s) => {
          const project = s.projects.find((p) => p.id === node.group.id);
          if (project) project.name = name.trim();
        });
      }
    },
    deleteProject: async (node) => {
      if (node.kind !== 'group') return;
      const remove = t('Delete project');
      const choice = await vscode.window.showWarningMessage(
        t('Delete the project "{0}"?', node.group.label),
        { modal: true, detail: t('Its repos move to "No project". Nothing is deleted from the disk.') },
        remove,
      );
      if (choice === remove) await change((s) => void (s.projects = s.projects.filter((p) => p.id !== node.group.id)));
    },
  };

  context.subscriptions.push(
    signals,
    launcher,
    view,
    quota,
    alertBar,
    ...Object.entries(commands).map(([name, run]) => vscode.commands.registerCommand(`agentMgr.${name}`, run)),
    openSessions,
    openView,
    vscode.commands.registerCommand('agentMgr.goToOpen', async ({ signalFile }: OpenSession) => {
      await launcher.show(signalFile);
      await signals.clear(signals.alerts.map((a) => a.file).filter((file) => file === signalFile));
    }),
    vscode.commands.registerCommand('agentMgr.closeOpen', ({ signalFile }: OpenSession) => launcher.close(signalFile)),
    vscode.commands.registerCommand('agentMgr.openShell', (target: OpenSession | Node) => openShell(target, launcher)),
    signals.onDidChange(showAlertCount),
    signals.onDidChange(markTabs),
    tree.onDidChangeTreeData(showAccount),
    // Links in the quota tooltip.
    vscode.commands.registerCommand('agentMgr.extendQuota', (account: string) => quota.extend(account, 5)),
    vscode.commands.registerCommand('agentMgr.snoozeQuota', (account: string) => quota.snooze(account, 1)),
    view.onDidChangeVisibility((e) => e.visible && void tree.refresh()),
    vscode.window.onDidChangeWindowState((e) => {
      if (!e.focused) return;
      clearSeen();
      if (view.visible) void tree.refresh();
    }),
    vscode.window.onDidChangeActiveTerminal(clearSeen),
    vscode.window.tabGroups.onDidChangeTabs(clearSeen),
    vscode.window.tabGroups.onDidChangeTabGroups(clearSeen),
  );

  // The launcher first: signals need to know which terminals belong to this window.
  await launcher.start();
  await signals.start();
  await tree.reloadState();
  await quota.start();
}
