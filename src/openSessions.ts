import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from './l10n';
import type { Launcher, OpenSession } from './launcher';
import type { SessionState, Signals } from './signals';
import type { RepoTree } from './tree';

const STATES: Record<SessionState, { text: () => string; icon: string; color?: string; order: number }> = {
  attention: { text: () => t('needs you'), icon: 'bell-dot', color: 'charts.yellow', order: 0 },
  done: { text: () => t('finished'), icon: 'pass-filled', color: 'charts.green', order: 1 },
  working: { text: () => t('working'), icon: 'loading~spin', order: 2 },
  idle: { text: () => '', icon: 'comment-discussion', order: 2 },
};

/** Sessions running now, in any window, like the "Open Editors" of the explorer. */
export class OpenSessionsView implements vscode.TreeDataProvider<OpenSession>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<OpenSession>;
  private readonly subscriptions: vscode.Disposable[];
  /** Sessions already looked for in the history, to not read it again and again. */
  private readonly searched = new Set<string>();

  constructor(
    private readonly launcher: Launcher,
    private readonly signals: Signals,
    private readonly tree: RepoTree,
  ) {
    const refresh = () => this.changed.fire();
    this.view = vscode.window.createTreeView('agentMgr.open', { treeDataProvider: this });
    this.subscriptions = [
      this.view,
      launcher.onDidChange(refresh),
      signals.onDidChange(refresh),
      tree.onDidChangeTreeData(refresh),
      launcher.onDidChangeActive(() => this.selectActive()),
      this.view.onDidChangeVisibility(() => this.selectActive()),
      // Going to a session of another window leaves that one selected here.
      vscode.window.onDidChangeWindowState(({ focused }) => focused && this.selectActive()),
    ];
  }

  /** Selects the session of the tab in front, to know which one it is. */
  selectActive(): void {
    const session = this.launcher.activeSession();
    // Selecting in a hidden view would open the side bar.
    if (!session || !this.view.visible) return;
    // It fails if the session closes meanwhile: then there is nothing to select.
    this.view.reveal(session, { select: true, focus: false }).then(undefined, () => undefined);
  }

  /** VS Code needs it to select a session. */
  getParent(): undefined {
    return undefined;
  }

  async getChildren(parent?: OpenSession): Promise<OpenSession[]> {
    if (parent) return [];
    const order = (s: OpenSession) => STATES[this.signals.stateOf(s.signalFile)].order;
    return (await this.launcher.sessions()).sort((a, b) => order(a) - order(b) || this.title(a).localeCompare(this.title(b)));
  }

  getTreeItem(session: OpenSession): vscode.TreeItem {
    const state = this.signals.stateOf(session.signalFile);
    const { text, icon, color } = STATES[state];
    const item = new vscode.TreeItem(this.title(session));
    item.id = session.signalFile;
    item.iconPath = new vscode.ThemeIcon(icon, color ? new vscode.ThemeColor(color) : undefined);
    item.description = [text(), session.cwd && path.basename(session.cwd), !session.here && t('another window')].filter(Boolean).join(' · ');
    item.tooltip = [this.title(session), session.cwd].filter(Boolean).join('\n');
    item.contextValue = session.here ? 'open;here' : 'open';
    item.command = { command: 'agentMgr.goToOpen', title: t('Go to session'), arguments: [session] };
    return item;
  }

  private title({ sessionId, title }: OpenSession): string {
    const known = sessionId ? this.tree.knownSession(sessionId) : undefined;
    if (sessionId && !known && !this.searched.has(sessionId)) {
      this.searched.add(sessionId);
      void this.tree.refresh();
    }
    return known?.title ?? title ?? t('Session');
  }

  dispose(): void {
    vscode.Disposable.from(...this.subscriptions, this.changed).dispose();
  }
}
