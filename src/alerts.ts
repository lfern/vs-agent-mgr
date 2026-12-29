import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from './l10n';
import type { Launcher } from './launcher';
import type { Alert, Signals } from './signals';
import { playSound } from './sound';
import type { Node, RepoTree } from './tree';

/** Tells the user about the sessions that finished or need them, until they look at them. */
export class Alerts implements vscode.Disposable {
  private readonly bar = vscode.window.createStatusBarItem('agentMgr.alerts', vscode.StatusBarAlignment.Left, 0);
  private readonly subscriptions: vscode.Disposable[];

  constructor(
    private readonly storage: string,
    private readonly launcher: Launcher,
    private readonly signals: Signals,
    private readonly tree: RepoTree,
    private readonly view: vscode.TreeView<Node>,
  ) {
    this.bar.name = t('Agent alerts');
    this.bar.command = 'agentMgr.showAlerts';
    const clearSeen = () => this.clearSeen();
    this.subscriptions = [
      vscode.commands.registerCommand('agentMgr.showAlerts', () => this.choose()),
      signals.onDidChange(() => this.showCount()),
      signals.onDidChange(() => this.markTabs()),
      vscode.window.onDidChangeWindowState((e) => e.focused && this.clearSeen()),
      vscode.window.onDidChangeActiveTerminal(clearSeen),
      vscode.window.tabGroups.onDidChangeTabs(clearSeen),
      vscode.window.tabGroups.onDidChangeTabGroups(clearSeen),
    ];
  }

  async announce(alert: Alert): Promise<void> {
    const own = this.launcher.owns(alert.file);
    // Only the window that runs the session makes a sound, so it is heard once.
    if (own && vscode.workspace.getConfiguration('agentMgr').get('sound')) {
      void playSound(alert.kind, this.storage).catch(() => undefined);
    }
    if (this.launcher.isLookingAt(alert.file)) return this.signals.clear([alert.file]);
    if (!own && !vscode.window.state.focused) return;

    const { title, repo } = await this.describe(alert);
    const go = t('Go to session');
    const choice =
      alert.kind === 'done'
        ? await vscode.window.showInformationMessage(t('{0} has finished in {1}: {2}', alert.agentLabel, repo, title), go)
        : await vscode.window.showWarningMessage(t('{0} needs you in {1}: {2}', alert.agentLabel, repo, title), go);
    if (choice === go) await this.goTo(alert.file);
  }

  async goTo(signalFile: string): Promise<void> {
    await this.launcher.show(signalFile);
    await this.signals.clear(this.signals.alerts.map((a) => a.file).filter((file) => file === signalFile));
  }

  dispose(): void {
    vscode.Disposable.from(...this.subscriptions, this.bar).dispose();
  }

  private async choose(): Promise<void> {
    const items = await Promise.all(
      this.signals.alerts.map(async (alert) => {
        const { title, repo } = await this.describe(alert);
        return { label: title, description: repo, detail: alert.kind === 'done' ? t('Finished') : t('Needs you'), alert };
      }),
    );
    const choice = await vscode.window.showQuickPick(items, { title: t('Sessions waiting for you') });
    if (choice) await this.goTo(choice.alert.file);
  }

  private async describe(alert: Alert): Promise<{ title: string; repo: string }> {
    const session = await this.tree.findSession(alert.sessionId);
    return { title: session?.title ?? t('New session'), repo: path.basename(alert.cwd) };
  }

  private showCount(): void {
    const count = this.signals.alerts.length;
    const text = count === 1 ? t('1 session is waiting for you') : t('{0} sessions are waiting for you', count);
    this.view.badge = count ? { value: count, tooltip: text } : undefined;
    this.bar.text = `$(bell-dot) ${count}`;
    this.bar.tooltip = text;
    if (count) this.bar.show();
    else this.bar.hide();
  }

  private markTabs(): void {
    this.launcher.markTabs(
      (file) => this.signals.stateOf(file),
      ({ sessionId, title, cwd }) => {
        const known = sessionId ? this.tree.knownSession(sessionId) : undefined;
        return known ? `${path.basename(cwd ?? known.cwd)}: ${known.title}` : title ?? t('Session');
      },
    );
  }

  private clearSeen(): void {
    void this.signals.clear(this.signals.alerts.map((a) => a.file).filter((file) => this.launcher.isLookingAt(file)));
  }
}
