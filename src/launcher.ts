import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { Inbox } from './inbox';
import { t } from './l10n';
import { exists, isNewShell, isRunning, lostSessions, processesOf, type Launch } from './launches';
import { SIGNAL_ENV, USAGE_ENV, type AgentSignal } from './model';
import { OneAtATime } from './oneAtATime';
import { withoutShell } from './shell';
import type { SessionState } from './signals';
import { writeJson } from './store';
import { terminalOfTab } from './tabTerminal';
import { setTabTitle } from './tabTitle';

const MINUTE = 60_000;
const MARKS: Partial<Record<SessionState, string>> = { done: '⭐ ', attention: '🔔 ' };
/** Hooks of the user may also change the title, for some seconds: ours has to come last. */
const TITLE_REPEATS = 8;

/** Something to run in a terminal tab. */
export interface RunRequest {
  kind: 'run';
  /** Folder to open when it goes to a window of its own. */
  folder: string;
  cwd: string;
  title: string;
  command: string;
  agentId: string;
  sessionId?: string;
}

/** Bring to the front a terminal that is already running. */
interface ShowRequest {
  kind: 'show';
  /** The window that has it: see `currentWindow`. */
  folder: string;
  signalFile: string;
}

/** A session running now. */
export interface OpenSession {
  signalFile: string;
  sessionId?: string;
  title?: string;
  cwd?: string;
  agentFolder?: string;
  /** In this window. */
  here: boolean;
}

interface OpenTerminal extends Launch {
  terminal: vscode.Terminal;
  state?: SessionState;
  titleTimer?: NodeJS.Timeout;
}

/** Runs agents in editor tabs, in this window or in the one of their repo. */
export class Launcher implements vscode.Disposable {
  private readonly requests: Inbox;
  private readonly launches: Inbox;
  private readonly ticketDir: string;
  private open: OpenTerminal[] = [];
  private readonly closing = new Set<vscode.Terminal>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private inFront?: string;
  private readonly activeChanged = new vscode.EventEmitter<void>();
  /** The tab in front has another session, or none. */
  readonly onDidChangeActive = this.activeChanged.event;
  private readonly starting = new OneAtATime();
  private askedForTrust = false;
  /** Clicked in this window before it was trusted. */
  private waiting?: RunRequest;
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(
    storage: string,
    private readonly signalDir: string,
    private readonly usageDir: string,
    private readonly onForget: (signalFile: string) => void,
    private readonly onClosedByUser: (sessionId: string) => void,
  ) {
    this.requests = new Inbox(path.join(storage, 'requests'), 10 * MINUTE);
    this.ticketDir = path.join(storage, 'tickets');
    this.launches = new Inbox(path.join(storage, 'launches'), 7 * 24 * 60 * MINUTE);
  }

  async start(): Promise<void> {
    this.subscriptions.push(
      vscode.window.onDidCloseTerminal((terminal) => {
        // The window is closing or reloading: what it had open is needed to bring it back.
        if (terminal.exitStatus?.reason === vscode.TerminalExitReason.Shutdown) return;
        const own = this.open.find((o) => o.terminal === terminal);
        this.forget(terminal);
        const byUser = this.closing.delete(terminal) || terminal.exitStatus?.reason === vscode.TerminalExitReason.User;
        if (byUser && own?.sessionId) this.onClosedByUser(own.sessionId);
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(async () => {
        if (this.waiting) await this.handle(this.waiting);
        this.waiting = undefined;
        await this.handleRequests();
      }),
      // All of them: each one can change without the others.
      vscode.window.onDidChangeActiveTerminal(() => this.checkActive()),
      vscode.window.tabGroups.onDidChangeTabs(() => this.checkActive()),
      vscode.window.tabGroups.onDidChangeTabGroups(() => this.checkActive()),
    );
    await this.findOwnTerminals();
    await this.launches.start(() => this.changed.fire());
    await this.requests.start(() => void this.handleRequests());
    await this.handleRequests();
    // Its tabs were there before their sessions were known.
    this.checkActive();
  }

  /** Runs it in this window or, if asked, in the one of its repo. */
  async run(request: RunRequest, ownWindow: boolean): Promise<void> {
    if (ownWindow && request.folder === currentWindow()) {
      // VS Code never opens the same folder in two windows.
      void vscode.window.showInformationMessage(
        t('{0} is already open in this window, and VS Code does not open the same folder in two. The session opens here.', path.basename(request.folder)),
      );
      ownWindow = false;
    }
    const own = request.sessionId ? this.open.find((o) => o.sessionId === request.sessionId) : undefined;
    if (ownWindow && own) {
      if (!(await this.closeToMove(own, request.folder))) return;
    } else if (request.sessionId && (await this.showRunning(request.sessionId))) return;

    if (ownWindow) await this.send(request);
    else if (vscode.workspace.isTrusted) await this.handle(request);
    else {
      this.waiting = request;
      await askForTrust();
    }
  }

  /** Goes to the terminal that sent a signal, in whatever window it is. */
  async show(signalFile: string): Promise<boolean> {
    const own = this.open.find((o) => o.signalFile === signalFile);
    if (own) {
      own.terminal.show();
      return true;
    }
    const launch = await this.readLaunch(signalFile);
    if (!launch) return false;
    if (launch.window) await this.send({ kind: 'show', folder: launch.window, signalFile });
    else void vscode.window.showInformationMessage(t('That session is in another VS Code window, with no folder open.'));
    return true;
  }

  /** Every session running, in this window or in another. */
  async sessions(): Promise<OpenSession[]> {
    const others = (await this.readRunning()).filter((l) => !this.owns(l.signalFile));
    return [...this.open.map((o) => toSession(o, true)), ...others.map((l) => toSession(l, false))];
  }

  /** The session of the tab in front, if it has one. */
  activeSession(): OpenSession | undefined {
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (!(tab?.input instanceof vscode.TabInputTerminal)) return undefined;
    const { activeTerminal, terminals } = vscode.window;
    const terminal = terminalOfTab(tab.label, activeTerminal, this.open.map((o) => o.terminal), terminals);
    const own = this.open.find((o) => o.terminal === terminal);
    return own && toSession(own, true);
  }

  /** Closes a session of this window. */
  close(signalFile: string): void {
    const own = this.open.find((o) => o.signalFile === signalFile);
    if (!own) return;
    this.closing.add(own.terminal);
    own.terminal.dispose();
  }

  /** Shows in the tabs of this window how their sessions are. */
  markTabs(stateOf: (signalFile: string) => SessionState, titleOf: (session: Launch) => string): void {
    for (const own of this.open) {
      const state = stateOf(own.signalFile);
      if (state === (own.state ?? 'idle')) continue;
      const wasMarked = !!MARKS[own.state ?? 'idle'];
      own.state = state;
      clearInterval(own.titleTimer);
      if (!MARKS[state] && !wasMarked) continue;
      const write = () => {
        if (own.pid) void setTabTitle(own.pid, `${MARKS[state] ?? ''}${titleOf(own)}`).catch(() => undefined);
      };
      write();
      // While it works, the agent sets its own title.
      if (state === 'working') continue;
      let left = TITLE_REPEATS;
      own.titleTimer = setInterval(() => (left-- > 0 ? write() : clearInterval(own.titleTimer)), 1000);
    }
  }

  /** Sessions that this window had when it closed and are not running any more. */
  async lost(): Promise<Launch[]> {
    const launches = await this.readLaunches();
    return lostSessions(launches, await processesOf(launches.map((l) => l.pid)), currentWindow());
  }

  /** Stops offering the sessions that this window lost. */
  async forgetLost(): Promise<void> {
    const launches = await this.readLaunches();
    const processes = await processesOf(launches.map((l) => l.pid));
    const gone = launches.filter((l) =>
      l.window === currentWindow() && !this.owns(l.signalFile) && !isRunning(l, processes));
    for (const { signalFile } of gone) {
      await this.launches.take(this.launchFile(signalFile));
      this.onForget(signalFile);
    }
  }

  /**
   * When VS Code cannot recover the terminals of lost sessions, it leaves an empty shell in each tab.
   * They look like any other, so they are only closed if there is nothing else they could be.
   */
  async closeEmptyShells(lost: number): Promise<void> {
    const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((tab) => tab.input instanceof vscode.TabInputTerminal);
    if (this.open.length || tabs.length > lost) return;
    const { terminals } = vscode.window;
    const pids = await Promise.all(terminals.map((terminal) => terminal.processId));
    const shells = await processesOf(pids);
    const untouched = terminals.every((terminal, i) =>
      !terminal.state.isInteractedWith && isNewShell(shells.get(pids[i] ?? 0), process.uptime()));
    if (untouched) await vscode.window.tabGroups.close(tabs);
  }

  owns(signalFile: string): boolean {
    return this.open.some((o) => o.signalFile === signalFile);
  }

  /** Whether the user has that terminal in front right now. */
  isLookingAt(signalFile: string): boolean {
    if (!vscode.window.state.focused) return false;
    const own = this.open.find((o) => o.signalFile === signalFile);
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    return !!own && tab?.input instanceof vscode.TabInputTerminal && vscode.window.activeTerminal === own.terminal;
  }

  /** A new session only gets its id once it runs, and its folder may change. */
  learnSession(signalFile: string, signal: AgentSignal): void {
    const own = this.open.find((o) => o.signalFile === signalFile);
    if (!own || (own.sessionId === signal.sessionId && own.agentFolder === signal.cwd)) return;
    own.sessionId = signal.sessionId;
    own.agentFolder = signal.cwd;
    void this.save(own);
  }

  dispose(): void {
    this.requests.dispose();
    this.launches.dispose();
    this.changed.dispose();
    this.activeChanged.dispose();
    this.open.forEach((o) => clearInterval(o.titleTimer));
    vscode.Disposable.from(...this.subscriptions).dispose();
  }

  /** The tabs also change every time an agent writes its title. */
  private checkActive(): void {
    const signalFile = this.activeSession()?.signalFile;
    if (signalFile === this.inFront) return;
    this.inFront = signalFile;
    this.activeChanged.fire();
  }

  /** Resuming a session twice would make two agents write to the same history. */
  private async showRunning(sessionId: string): Promise<boolean> {
    const own = this.open.find((o) => o.sessionId === sessionId);
    if (own) return this.show(own.signalFile);
    const launch = (await this.readRunning()).find((l) => l.sessionId === sessionId);
    return !!launch && this.show(launch.signalFile);
  }

  /** Closes a session of this window so another one can resume it. False if it is still here. */
  private async closeToMove(own: OpenTerminal, folder: string): Promise<boolean> {
    const move = t('Move');
    const choice = await vscode.window.showWarningMessage(
      t('Move the session to the window of {0}?', path.basename(folder)),
      {
        modal: true,
        detail: t('It closes here and resumes there. The conversation is kept, but if the agent is working, it is interrupted.'),
      },
      move,
    );
    if (choice !== move) return false;
    const pid = await own.terminal.processId;
    own.terminal.dispose();
    for (let i = 0; i < 50 && exists(pid); i++) await new Promise((done) => setTimeout(done, 100));
    if (exists(pid)) {
      void vscode.window.showErrorMessage(t('The session did not close, so it was not moved.'));
      return false;
    }
    // The other window must not find it as still running.
    await this.launches.take(this.launchFile(own.signalFile));
    return true;
  }

  private async send(request: RunRequest | ShowRequest): Promise<void> {
    await writeJson(path.join(this.requests.dir, `${randomUUID()}.json`), request);
    // If the folder is already open in a window, VS Code brings that window to the front.
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(request.folder), {
      forceNewWindow: true,
    });
  }

  private async handleRequests(): Promise<void> {
    for (const { file, raw } of await this.requests.read()) {
      let request: RunRequest | ShowRequest;
      try {
        request = JSON.parse(raw) as RunRequest | ShowRequest;
      } catch {
        continue;
      }
      if (request.folder !== currentWindow()) continue;
      // The request stays there: it is handled as soon as the user trusts the folder.
      if (!vscode.workspace.isTrusted) {
        if (!this.askedForTrust) void askForTrust();
        this.askedForTrust = true;
        return;
      }
      if (await this.requests.take(file)) await this.handle(request);
    }
  }

  private async handle(request: RunRequest | ShowRequest): Promise<void> {
    if (request.kind === 'show') {
      this.open.find((o) => o.signalFile === request.signalFile)?.terminal.show();
      return;
    }
    const { sessionId } = request;
    if (!sessionId) return this.launch(request);
    await this.starting.run(sessionId, async () => {
      if (!(await this.showRunning(sessionId))) await this.launch(request);
    });
  }

  private async launch(request: RunRequest): Promise<void> {
    const name = `${request.agentId}-${randomUUID()}.json`;
    const signalFile = path.join(this.signalDir, name);
    const { sessionId, title, cwd } = request;
    const ticket = path.join(this.ticketDir, name);
    await writeJson(ticket, {});
    const command = withoutShell(request.command, ticket);
    const terminal = vscode.window.createTerminal({
      // Run by the shell, not typed in it, so the command is never seen.
      shellPath: process.env.SHELL || 'bash',
      shellArgs: ['-ic', command],
      // Without a name: with one, VS Code ignores the titles that the agent and we set.
      cwd: request.cwd,
      env: { [SIGNAL_ENV]: signalFile, [USAGE_ENV]: path.join(this.usageDir, name) },
      iconPath: new vscode.ThemeIcon('comment-discussion'),
      location: vscode.TerminalLocation.Editor,
    });
    const own: OpenTerminal = { terminal, window: currentWindow(), command, signalFile, sessionId, title, cwd };
    this.open.push(own);
    this.changed.fire();
    terminal.show();

    own.pid = await terminal.processId;
    await this.save(own);
  }

  private async save({ window, command, signalFile, sessionId, pid, title, cwd, agentFolder }: OpenTerminal): Promise<void> {
    const launch: Launch = { window, command, signalFile, sessionId, pid, title, cwd, agentFolder };
    await writeJson(this.launchFile(signalFile), launch);
  }

  private async findOwnTerminals(): Promise<void> {
    const launches = await this.readRunning();
    for (const terminal of vscode.window.terminals) {
      const pid = await terminal.processId;
      const launch = pid && launches.find((l) => l.pid === pid);
      if (launch) this.open.push({ ...launch, terminal });
    }
  }

  private async readLaunches(): Promise<Launch[]> {
    return (await this.launches.read()).flatMap(({ raw }) => {
      try {
        return [JSON.parse(raw) as Launch];
      } catch {
        return [];
      }
    });
  }

  private async readRunning(): Promise<Launch[]> {
    const launches = await this.readLaunches();
    const processes = await processesOf(launches.map((l) => l.pid));
    return launches.filter((l) => isRunning(l, processes));
  }

  private async readLaunch(signalFile: string): Promise<Launch | undefined> {
    return (await this.readLaunches()).find((l) => l.signalFile === signalFile);
  }

  private launchFile(signalFile: string): string {
    return path.join(this.launches.dir, path.basename(signalFile));
  }

  private forget(terminal: vscode.Terminal): void {
    for (const { signalFile, titleTimer } of this.open.filter((o) => o.terminal === terminal)) {
      clearInterval(titleTimer);
      void this.launches.take(this.launchFile(signalFile));
      this.onForget(signalFile);
    }
    this.open = this.open.filter((o) => o.terminal !== terminal);
    this.changed.fire();
  }
}

function toSession({ signalFile, sessionId, title, cwd, agentFolder }: Launch, here: boolean): OpenSession {
  return { signalFile, sessionId, title, cwd, agentFolder, here };
}

/**
 * What this window has open, if `openFolder` can bring it back to the front with it:
 * a saved workspace or a single folder.
 */
function currentWindow(): string | undefined {
  const { workspaceFile, workspaceFolders } = vscode.workspace;
  if (workspaceFile) return workspaceFile.scheme === 'file' ? workspaceFile.fsPath : undefined;
  return workspaceFolders?.length === 1 ? workspaceFolders[0].uri.fsPath : undefined;
}

async function askForTrust(): Promise<void> {
  const manage = t('Manage trust');
  const choice = await vscode.window.showWarningMessage(
    t('This folder is in restricted mode, without Git or agents. If you trust it, mark it as trusted and the session will open.'),
    manage,
  );
  if (choice === manage) await vscode.commands.executeCommand('workbench.trust.manage');
}
