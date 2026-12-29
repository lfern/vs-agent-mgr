import * as vscode from 'vscode';
import { t } from './l10n';
import { createProject, deleteProject, moveToProject, pin, removeRepos, renameProject, unpin, type Store } from './store';
import type { Node, RepoTree } from './tree';

/** Commands get the clicked node and, with several selected, all of them. */
type Command = (node: Node, selected?: Node[]) => unknown;

/** What the user can do with the list: search, choose what to show, pin and group. */
export function registerListCommands(tree: RepoTree, view: vscode.TreeView<Node>, store: Store): vscode.Disposable {
  const commands: Record<string, Command> = {
    ...searchCommands(tree, view),
    refresh: () => tree.refresh(),
    showAutomated: () => tree.change((s) => void (s.showAutomated = true)),
    hideAutomated: () => tree.change((s) => void (s.showAutomated = false)),
    selectAccount: () => selectAccount(tree),
    // Only those without sessions: the others would come back from the history.
    removeRepo: (node, selected) => tree.change((s) => removeRepos(s, reposOf(node, selected, isEmpty))),
    pin: (node, selected) => tree.change((s) => pin(s, reposOf(node, selected))),
    unpin: (node, selected) => tree.change((s) => unpin(s, reposOf(node, selected))),
    newProject: () => askAndCreateProject(tree),
    moveToProject: (node, selected) => askProject(tree, store, reposOf(node, selected)),
    renameProject: (node) => askNewName(tree, node),
    deleteProject: (node) => confirmDelete(tree, node),
  };
  const registered = Object.entries(commands).map(([name, run]) => vscode.commands.registerCommand(`agentMgr.${name}`, run));
  return vscode.Disposable.from(...registered);
}

type RepoNode = Extract<Node, { kind: 'repo' }>;

const isEmpty = ({ repo }: RepoNode) => !repo.main.length && !repo.worktrees.length;

function reposOf(node: Node, selected?: Node[], filter: (node: RepoNode) => boolean = () => true): string[] {
  const nodes = selected?.includes(node) ? selected : [node];
  return nodes.flatMap((n) => (n.kind === 'repo' && filter(n) ? [n.repo.path] : []));
}

function searchCommands(tree: RepoTree, view: vscode.TreeView<Node>): Record<string, Command> {
  let query = '';
  const search = (text: string) => {
    query = text;
    tree.search(text);
    view.message = text.trim() ? t('Searching: {0}', text.trim()) : undefined;
    void vscode.commands.executeCommand('setContext', 'agentMgr.filtering', !!text.trim());
  };
  return {
    search: () => {
      const input = vscode.window.createInputBox();
      input.title = t('Search by project, repo or title');
      input.value = query;
      input.onDidChangeValue(search);
      input.onDidAccept(() => input.hide());
      input.onDidHide(() => input.dispose());
      input.show();
    },
    clearSearch: () => search(''),
  };
}

async function selectAccount(tree: RepoTree): Promise<void> {
  if (!tree.accounts.length) await tree.refresh();
  const all = { label: t('All'), id: undefined };
  const items = [all, ...tree.accounts.map((a) => ({ label: a.label, id: a.id }))].map((i) => ({
    ...i,
    description: i.id === tree.account?.id ? t('current') : undefined,
  }));
  const choice = await vscode.window.showQuickPick(items, { title: t('Account to show') });
  if (choice) await tree.change((s) => void (s.account = choice.id));
}

function askProjectName(value = ''): Thenable<string | undefined> {
  return vscode.window.showInputBox({
    title: t('Project name'),
    value,
    validateInput: (text) => (text.trim() ? undefined : t('Enter a name')),
  });
}

async function askAndCreateProject(tree: RepoTree, repos: string[] = []): Promise<void> {
  const name = await askProjectName();
  if (name) await tree.change((s) => createProject(s, name, repos));
}

async function askProject(tree: RepoTree, store: Store, repos: string[]): Promise<void> {
  const { projects } = await store.read();
  const create = { label: `$(new-folder) ${t('New project…')}`, id: undefined };
  const none = { label: `$(close) ${t('No project')}`, id: undefined };
  const choice = await vscode.window.showQuickPick(
    [...projects.map((p) => ({ label: p.name, id: p.id })), create, none],
    { title: t('Move to project') },
  );
  if (!choice) return;
  if (choice === create) await askAndCreateProject(tree, repos);
  else await tree.change((s) => moveToProject(s, repos, choice.id));
}

async function askNewName(tree: RepoTree, node: Node): Promise<void> {
  if (node.kind !== 'group') return;
  const { id, label } = node.group;
  const name = await askProjectName(label);
  if (name) await tree.change((s) => renameProject(s, id, name));
}

async function confirmDelete(tree: RepoTree, node: Node): Promise<void> {
  if (node.kind !== 'group') return;
  const { id, label } = node.group;
  const remove = t('Delete project');
  const choice = await vscode.window.showWarningMessage(
    t('Delete the project "{0}"?', label),
    { modal: true, detail: t('Its repos move to "No project". Nothing is deleted from the disk.') },
    remove,
  );
  if (choice === remove) await tree.change((s) => deleteProject(s, id));
}
