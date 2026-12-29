import * as path from 'node:path';
import * as vscode from 'vscode';
import { Inbox } from './inbox';
import { locale, t } from './l10n';
import { UnsupportedError, type Account, type AgentAdapter } from './model';
import {
  addReading, addUsage, budgetOf, elapsedOf, extendToday, fiveHourOf, highLevel, isFresh, isOverPace, takeWarnings,
  type AccountQuota, type Budget, type Limits, type Warning,
} from './quota';
import { JsonFile } from './store';
import { ago } from './time';

type Quotas = Record<string, AccountQuota>;
const HOUR = 3_600_000;
const ASK_EVERY = 5 * 60_000;

/** Asks the agents for their quota, shows it in the status bar and warns. */
export class QuotaMonitor implements vscode.Disposable {
  readonly inbox: Inbox;
  private readonly file: JsonFile<Quotas>;
  private readonly items = new Map<string, vscode.StatusBarItem>();
  private readonly timer: NodeJS.Timeout;
  private onlyAccount?: string;
  private onlyLabel?: string;
  private readonly errors = new Map<string, string>();
  /** Agents that cannot be asked: only their sessions tell. */
  private readonly unsupported = new Set<string>();
  private asking = false;

  constructor(storage: string, private readonly adapters: AgentAdapter[]) {
    this.inbox = new Inbox(path.join(storage, 'usage'), 24 * HOUR);
    this.file = new JsonFile<Quotas>(path.join(storage, 'quota.json'), () => ({}));
    // Data also gets old, and repeated warnings fall due, without any new reading.
    this.timer = setInterval(() => void this.ask().then(() => this.refresh()), 30_000);
  }

  async start(): Promise<void> {
    await this.inbox.start(() => void this.refresh());
    await this.refresh();
    // It takes some seconds, and nothing else has to wait for it.
    void this.ask();
  }

  /** Shows one account, or all of them. */
  async showOnly(id: string | undefined, account: Account | undefined): Promise<void> {
    if (this.onlyAccount === id && this.onlyLabel === account?.label) return;
    this.onlyAccount = id;
    this.onlyLabel = account?.label;
    this.render(await this.file.read());
  }

  async extend(account: string, points: number): Promise<void> {
    await this.change(account, (quota) => extendToday(quota, points, Date.now()));
  }

  async snooze(account: string, hours: number): Promise<void> {
    await this.change(account, (quota) => void (quota.snoozedUntil = Date.now() + hours * HOUR));
  }

  dispose(): void {
    clearInterval(this.timer);
    this.inbox.dispose();
    this.items.forEach((item) => item.dispose());
  }

  private async change(account: string, update: (quota: AccountQuota) => void): Promise<void> {
    await this.file.update((quotas) => {
      if (quotas[account]) update(quotas[account]);
    });
    this.render(await this.file.read());
  }

  /** Asks for each account when it is due. Of all windows, only one does. */
  private async ask(): Promise<void> {
    if (this.asking) return;
    this.asking = true;
    try {
      for (const adapter of this.adapters) {
        if (this.unsupported.has(adapter.id)) continue;
        for (const account of await adapter.listAccounts()) await this.askAccount(adapter, account);
      }
    } finally {
      this.asking = false;
    }
  }

  private async askAccount(adapter: AgentAdapter, { id, label }: Account): Promise<void> {
    if (this.unsupported.has(adapter.id)) return;
    let isDue = false;
    await this.file.update((quotas) => {
      const quota = (quotas[id] ??= { label, sessions: {} });
      quota.label = label; // It depends on the language.
      isDue = Date.now() - (quota.askedAt ?? 0) >= ASK_EVERY;
      if (isDue) quota.askedAt = Date.now();
    });
    if (!isDue) return;
    try {
      const usage = await adapter.queryUsage(id);
      this.errors.delete(id);
      if (usage) await this.file.update((quotas) => addUsage((quotas[id] ??= { label, sessions: {} }), usage, Date.now()));
    } catch (error) {
      if (error instanceof UnsupportedError) this.unsupported.add(adapter.id);
      this.errors.set(id, error instanceof Error ? error.message.split('\n')[0] : String(error));
    }
    await this.refresh();
  }

  private async refresh(): Promise<void> {
    const messages = await this.inbox.read();
    const warnings: { id: string; label: string; warning: Warning }[] = [];
    let latest: Quotas = {};
    await this.file.update((quotas) => {
      const now = Date.now();
      for (const { file, raw, mtimeMs } of messages) {
        const adapter = this.adapters.find((a) => path.basename(file).startsWith(`${a.id}-`));
        const reading = adapter?.parseUsage(raw);
        if (!reading) continue;
        const { id, label } = reading.account;
        quotas[id] ??= { label, sessions: {} };
        addReading(quotas[id], reading, mtimeMs);
      }
      // Only the window in use warns, so each warning is seen once.
      if (vscode.window.state.focused && config().get('alerts', true)) {
        for (const [id, quota] of Object.entries(quotas)) {
          for (const warning of takeWarnings(quota, limits(), now)) warnings.push({ id, label: quota.label, warning });
        }
      }
      latest = quotas;
    });
    this.render(latest);
    for (const { id, label, warning } of warnings) void this.warn(id, label, warning);
  }

  private async warn(id: string, label: string, warning: Warning): Promise<void> {
    const extend = t('+5 points today');
    const snooze = t('Mute for 1 h');
    const actions = warning.kind === 'today' ? [extend, snooze] : warning.kind === 'pace' ? [snooze] : [];
    const choice = await vscode.window.showWarningMessage(t('Quota of {0}: {1}', label, warningText(warning)), ...actions);
    if (choice === extend) await this.extend(id, 5);
    if (choice === snooze) await this.snooze(id, 1);
  }

  private render(saved: Quotas): void {
    const quotas = { ...saved };
    // The chosen account is always shown, even before its first reading.
    if (this.onlyAccount && this.onlyLabel) quotas[this.onlyAccount] ??= { label: this.onlyLabel, sessions: {} };
    for (const [id, quota] of Object.entries(quotas)) {
      let item = this.items.get(id);
      if (!item) {
        item = vscode.window.createStatusBarItem(`agentMgr.quota.${id}`, vscode.StatusBarAlignment.Right, 50);
        item.name = t('Quota ({0})', quota.label);
        item.command = 'agentMgr.selectAccount';
        this.items.set(id, item);
      }
      // An account without quota only shows up if the user chose it.
      const hidden = this.onlyAccount ? this.onlyAccount !== id : quota.weekPercent === undefined;
      if (hidden) item.hide();
      else {
        renderItem(item, id, quota, this.errors.get(id));
        item.show();
      }
    }
  }
}

function renderItem(item: vscode.StatusBarItem, id: string, quota: AccountQuota, error?: string): void {
  const now = Date.now();
  const { weekPercent } = quota;
  const budget = budgetOf(quota, limits(), now);
  const fiveHour = fiveHourOf(quota, now);
  const fresh = isFresh(quota, now);
  const parts = [
    fiveHour !== undefined && `5h ${percent(fiveHour)}`,
    weekPercent === undefined ? t('no data') : `7d ${percent(weekPercent)}${fresh ? '' : ' $(history)'}`,
    budget && t('today {0}', budgetText(budget)),
  ].filter(Boolean);
  item.text = `$(dashboard) ${quota.label} ${parts.join(' · ')}`;

  const high = Math.max(highLevel(fiveHour), fresh ? highLevel(weekPercent) : 0);
  const isError = high === 2 || budget?.level === 3;
  const isWarning = high === 1 || !!budget?.level || isOverPace(quota, now);
  const color = isError ? 'errorBackground' : isWarning ? 'warningBackground' : undefined;
  item.backgroundColor = color && new vscode.ThemeColor(`statusBarItem.${color}`);

  const tooltip = new vscode.MarkdownString(undefined, true);
  tooltip.isTrusted = { enabledCommands: ['agentMgr.extendQuota', 'agentMgr.snoozeQuota'] };
  const link = (text: string, command: string) =>
    `[${text}](command:${command}?${encodeURIComponent(JSON.stringify([id]))})`;
  const lines = [`**${t('Account {0}', quota.label)}**`];
  if (fiveHour !== undefined) {
    lines.push(
      quota.fiveHourResetsAt
        ? t('5-hour window: {0}, resets at {1}', percent(fiveHour), clock(quota.fiveHourResetsAt))
        : t('5-hour window: {0}', percent(fiveHour)),
    );
  }
  if (weekPercent !== undefined) {
    lines.push(t('Week: {0}, resets on {1}', percent(weekPercent), new Date(quota.weekResetsAt!).toLocaleString(locale())));
    if (fresh) lines.push(t('{0} of the week has passed', percent(elapsedOf(quota, now))));
  }
  if (budget) lines.push(t('Today: {0} points of the weekly quota', budgetText(budget)));
  lines.push(quota.readAt ? t('Last reading: {0}', ago(quota.readAt, now)) : t('There is no data for this account yet.'));
  const failed = t('Could not ask Claude Code:');
  if (error) lines.push(failed);
  if ((quota.snoozedUntil ?? 0) > now) lines.push(t('Today and pace warnings muted until {0}', clock(quota.snoozedUntil!)));
  if (budget) lines.push(`${link(t('+5 points today'), 'agentMgr.extendQuota')} · ${link(t('Mute for 1 h'), 'agentMgr.snoozeQuota')}`);
  for (const line of lines) {
    tooltip.appendMarkdown(`${line}\n\n`);
    if (error && line === failed) tooltip.appendText(`${error}\n\n`);
  }
  item.tooltip = tooltip;
}

function warningText(warning: Warning): string {
  switch (warning.kind) {
    case 'fiveHour':
      return t('you have used {0} of the 5-hour window. It resets at {1}.', percent(warning.percent), clock(warning.resetsAt));
    case 'week':
      return t('you have used {0} of the week. It resets on {1}.', percent(warning.percent), new Date(warning.resetsAt).toLocaleString(locale()));
    case 'pace':
      return t('you are going too fast: you have used {0} and {1} of the week has passed.', percent(warning.percent), percent(warning.elapsed));
    case 'today':
      return t('you have used {0} of today\'s budget ({1}).', percent(warning.budget.ratio * 100), budgetText(warning.budget));
  }
}

const percent = (n: number) => `${Math.round(n)}%`;
const clock = (time: number) => new Date(time).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
const budgetText = (b: Budget) => {
  const points = `${Math.round(b.spent)}/${Math.round(b.total)}`;
  return b.since ? t('{0} since {1}', points, clock(b.since)) : points;
};
const config = () => vscode.workspace.getConfiguration('agentMgr.quota');

function limits(): Limits {
  const c = config();
  return {
    warn: c.get('warn', 0.8),
    limit: c.get('limit', 1),
    excess: c.get('excess', 1.2),
    repeatMinutes: c.get('repeatMinutes', 15),
  };
}
