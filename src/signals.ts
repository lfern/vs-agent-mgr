import * as path from 'node:path';
import * as vscode from 'vscode';
import { Inbox } from './inbox';
import type { AgentAdapter, AgentSignal } from './model';

export interface Alert extends AgentSignal {
  file: string;
  agentLabel: string;
  kind: 'done' | 'attention';
}

export type SessionState = Alert['kind'] | 'working' | 'idle';

/** Sessions that finished or need the user, until the user looks at them. */
export class Signals implements vscode.Disposable {
  readonly inbox: Inbox;
  alerts: Alert[] = [];

  private known = new Map<string, number>();
  private working = new Set<string>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(
    storage: string,
    private readonly adapters: AgentAdapter[],
    private readonly onSignal: (file: string, signal: AgentSignal) => void,
    private readonly onNewAlert: (alert: Alert) => void,
  ) {
    this.inbox = new Inbox(path.join(storage, 'signals'), 24 * 60 * 60_000);
  }

  async start(): Promise<void> {
    await this.inbox.start(() => void this.load(true));
    // What was already there when the window opened is shown, but not announced again.
    await this.load(false);
  }

  private async load(announce: boolean): Promise<void> {
    const alerts: Alert[] = [];
    const known = new Map<string, number>();
    const fresh: Alert[] = [];
    const working = new Set<string>();
    for (const { file, raw, mtimeMs } of await this.inbox.read()) {
      const adapter = this.adapters.find((a) => path.basename(file).startsWith(`${a.id}-`));
      const signal = adapter?.parseSignal(raw);
      if (!adapter || !signal) continue;
      known.set(file, mtimeMs);
      this.onSignal(file, signal);
      if (signal.kind === 'working') {
        working.add(file);
        continue;
      }
      const alert: Alert = { ...signal, kind: signal.kind, file, agentLabel: adapter.label };
      alerts.push(alert);
      if (announce && this.known.get(file) !== mtimeMs) fresh.push(alert);
    }
    this.known = known;
    this.working = working;
    this.alerts = alerts;
    this.changed.fire();
    fresh.forEach(this.onNewAlert);
  }

  alertFor(sessionId: string): Alert | undefined {
    return this.alerts.find((a) => a.sessionId === sessionId);
  }

  stateOf(file: string): SessionState {
    return this.alerts.find((a) => a.file === file)?.kind ?? (this.working.has(file) ? 'working' : 'idle');
  }

  async clear(files: string[]): Promise<void> {
    if (!files.length) return;
    this.alerts = this.alerts.filter((a) => !files.includes(a.file));
    this.changed.fire();
    await Promise.all(files.map((file) => this.inbox.take(file)));
  }

  dispose(): void {
    this.inbox.dispose();
    this.changed.dispose();
  }
}
