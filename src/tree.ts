import * as path from 'node:path';
import * as vscode from 'vscode';
import { accountsOf, buildRepos, groupRepos, projectOf, resolveFolders } from './catalog';
import type { CheckoutSessions, Repo, RepoGroup, SessionEntry } from './catalog';
import { resolveCheckout, type Checkout } from './git';
import { locale, t } from './l10n';
import type { Account, AgentAdapter, AgentSession } from './model';
import type { Signals } from './signals';
import { moveToProject, pin, type State, type Store } from './store';
import { ago } from './time';

export type Node =
  | { kind: 'group'; group: RepoGroup }
  | { kind: 'repo'; repo: Repo }
  | { kind: 'worktree'; repo: Repo; worktree: CheckoutSessions }
  | { kind: 'session'; entry: SessionEntry; parent: string };

const MIME = 'application/vnd.code.tree.agentsessions.repos';

export class RepoTree implements vscode.TreeDataProvider<Node>, vscode.TreeDragAndDropController<Node> {
  readonly dragMimeTypes = [MIME];
  readonly dropMimeTypes = [MIME];

  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  private sessions: AgentSession[] = [];
  private checkouts = new Map<string, Checkout>();
  private state: State = { added: [], pinned: [], projects: [], showAutomated: false };
  private loading?: Promise<void>;
  private loaded = false;
  private query = '';

  constructor(
    private readonly adapters: AgentAdapter[],
    private readonly store: Store,
    private readonly signals: Signals,
  ) {
    signals.onDidChange(() => this.changed.fire());
  }

  /** Reads all histories again. Calls made while it is reading share the same read. */
  refresh(): Promise<void> {
    this.loading ??= this.load().finally(() => (this.loading = undefined));
    return this.loading;
  }

  private async load(): Promise<void> {
    const results = await Promise.allSettled(this.adapters.map((a) => a.listSessions()));
    this.sessions = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
    this.checkouts = await resolveFolders(this.sessions);
    this.loaded = true;
    await this.reloadState();
    results.forEach((r, i) => {
      if (r.status === 'rejected') {
        void vscode.window.showErrorMessage(t('Could not read the history of {0}: {1}', this.adapters[i].label, String(r.reason)));
      }
    });
  }

  /** Changes the user's choices and shows the result. */
  async change(update: (state: State) => void): Promise<void> {
    await this.store.update(update);
    await this.reloadState();
  }

  /** After a change in pins, projects or options. */
  async reloadState(): Promise<void> {
    const state = await this.store.read();
    for (const { path: repo } of state.added) {
      if (!this.checkouts.has(repo)) this.checkouts.set(repo, await resolveCheckout(repo));
    }
    this.state = state;
    void vscode.commands.executeCommand('setContext', 'agentMgr.automatedVisible', this.state.showAutomated);
    this.changed.fire();
  }

  get accounts(): Account[] {
    const byId = new Map(this.sessions.map((s) => [s.account.id, s.account]));
    return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label));
  }

  /** The only account being shown, if one was chosen. */
  get account(): Account | undefined {
    return this.accounts.find((a) => a.id === this.state.account);
  }

  /** The same, but also known before the history is read. */
  get accountId(): string | undefined {
    return this.loaded ? this.account?.id : this.state.account;
  }

  search(query: string): void {
    this.query = query.trim();
    this.changed.fire();
  }

  /** Every repo that can be listed, whatever is being searched or shown. */
  get repos(): Repo[] {
    return buildRepos(this.sessions, this.checkouts, { ...this.state, account: undefined });
  }

  /** Without reading the history again. */
  knownSession(id: string): AgentSession | undefined {
    return this.sessions.find((s) => s.id === id);
  }

  async findSession(id: string): Promise<AgentSession | undefined> {
    if (!this.knownSession(id)) await this.refresh();
    return this.knownSession(id);
  }

  async getChildren(node?: Node): Promise<Node[]> {
    if (!node) {
      if (!this.loaded) await this.refresh();
      // An account that no longer exists must not hide everything.
      const state = { ...this.state, account: this.account?.id };
      const repos = buildRepos(this.sessions, this.checkouts, state, this.query);
      const groups = groupRepos(repos, state, !!this.query);
      // Without pins or projects a single "no project" group would only add a level.
      if (groups.length === 1 && groups[0].kind === 'unassigned') return groups[0].repos.map(repoNode);
      return groups.map((group) => ({ kind: 'group', group }));
    }
    switch (node.kind) {
      case 'group':
        return node.group.repos.map(repoNode);
      case 'repo':
        return [
          ...node.repo.main.map((entry): Node => ({ kind: 'session', entry, parent: node.repo.path })),
          ...node.repo.worktrees.map((worktree): Node => ({ kind: 'worktree', repo: node.repo, worktree })),
        ];
      case 'worktree':
        return node.worktree.sessions.map((entry) => ({ kind: 'session', entry, parent: node.worktree.folder }));
      case 'session':
        return [];
    }
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const item = this.createItem(node);
    // A different id while searching makes VS Code open the matches instead of
    // remembering that the user had them closed.
    if (this.query) item.id = `search:${item.id}`;
    return item;
  }

  private createItem(node: Node): vscode.TreeItem {
    const { Collapsed, Expanded, None } = vscode.TreeItemCollapsibleState;
    const closed = this.query ? Expanded : Collapsed;

    if (node.kind === 'group') {
      const item = new vscode.TreeItem(node.group.label, node.group.repos.length ? Expanded : None);
      item.id = `group:${node.group.id}`;
      item.contextValue = node.group.kind;
      item.iconPath = new vscode.ThemeIcon(node.group.kind === 'pinned' ? 'pinned' : 'folder-library');
      item.description = node.group.repos.length ? undefined : t('drag repos here');
      return item;
    }

    if (node.kind === 'repo') {
      const { repo } = node;
      const pinned = this.state.pinned.includes(repo.path);
      const entries = [...repo.main, ...repo.worktrees.flatMap((w) => w.sessions)];
      const open = this.canOpen(repo.path);
      const item = new vscode.TreeItem(repo.name, entries.length ? closed : None);
      item.id = `repo:${repo.path}`;
      item.contextValue = `repo${pinned ? ';pinned' : ';unpinned'}${open ? ';open' : ''}${entries.length ? '' : ';empty'}`;
      item.iconPath = this.alertIcon(entries) ?? new vscode.ThemeIcon('repo');
      const project = pinned ? projectOf(this.state, repo.path)?.name : undefined;
      const accounts = this.accounts.length > 1 && !this.account ? accountsOf(repo).map((a) => a.label) : [];
      item.description = [accounts.join(' + '), project, entries.length ? ago(repo.updatedAt) : open ? t('no sessions') : t('the folder no longer exists')].filter(Boolean).join(' · ');
      item.tooltip = repo.path;
      return item;
    }

    if (node.kind === 'worktree') {
      const { folder, sessions } = node.worktree;
      const item = new vscode.TreeItem(path.basename(folder), closed);
      item.id = `worktree:${folder}`;
      item.contextValue = `worktree${sessions[0].exists ? ';open' : ''}`;
      item.iconPath = this.alertIcon(sessions) ?? new vscode.ThemeIcon('git-branch');
      item.description = sessions[0].exists ? 'worktree' : t('deleted worktree');
      item.tooltip = folder;
      return item;
    }

    const { session, exists } = node.entry;
    const alert = this.signals.alertFor(session.id);
    const item = new vscode.TreeItem(session.title, None);
    item.id = `session:${session.key}`;
    item.contextValue = `session${exists ? ';open' : ''}`;
    item.description = [ago(session.updatedAt), session.branch, session.agentLabel].filter(Boolean).join(' · ');
    item.iconPath =
      this.alertIcon([node.entry]) ??
      new vscode.ThemeIcon(!exists ? 'circle-slash' : session.automated ? 'robot' : 'comment-discussion');
    item.tooltip = [
      session.title,
      session.cwd,
      t('Account: {0}', session.account.label),
      new Date(session.updatedAt).toLocaleString(locale()),
      !exists && t('The folder no longer exists, so it cannot be resumed.'),
      alert && (alert.kind === 'done' ? t('It has finished.') : alert.message ?? t('It needs your attention.')),
    ].filter(Boolean).join('\n');
    if (exists) item.command = { command: 'agentMgr.resume', title: t('Resume session'), arguments: [node] };
    return item;
  }

  /** Attention wins over finished. */
  private alertIcon(entries: SessionEntry[]): vscode.ThemeIcon | undefined {
    const kinds = entries.map((e) => this.signals.alertFor(e.session.id)?.kind);
    if (kinds.includes('attention')) return new vscode.ThemeIcon('bell-dot', new vscode.ThemeColor('charts.yellow'));
    if (kinds.includes('done')) return new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('charts.green'));
    return undefined;
  }

  /** Any existing checkout proves the main repo is there, since worktrees need it. */
  private canOpen(repo: string): boolean {
    return [...this.checkouts.values()].some((c) => c.repo === repo && c.exists);
  }

  handleDrag(nodes: readonly Node[], data: vscode.DataTransfer): void {
    const repos = nodes.flatMap((n) => (n.kind === 'repo' ? [n.repo.path] : []));
    if (repos.length) data.set(MIME, new vscode.DataTransferItem(repos));
  }

  async handleDrop(target: Node | undefined, data: vscode.DataTransfer): Promise<void> {
    const repos = data.get(MIME)?.value as string[] | undefined;
    if (!repos || !target) return;
    let project: string | undefined;
    if (target.kind === 'group') {
      if (target.group.kind === 'pinned') {
        return this.change((s) => pin(s, repos));
      }
      project = target.group.kind === 'project' ? target.group.id : undefined;
    } else if (target.kind === 'repo') {
      project = projectOf(this.state, target.repo.path)?.id;
    } else {
      return;
    }
    await this.change((s) => moveToProject(s, repos, project));
  }
}

function repoNode(repo: Repo): Node {
  return { kind: 'repo', repo };
}
