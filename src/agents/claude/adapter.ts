import { readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { t } from '../../l10n';
import type { Account, AgentAdapter, AgentSession, AgentSignal, DetectedAccount, Usage, UsageReading } from '../../model';
import { quote } from '../../shell';
import { ProfileDetector } from './detectProfile';
import { parseHookEvent, parseStatusLine } from './events';
import { writeLaunchSettings } from './launchSettings';
import { queryUsage } from './usage';
import { readTranscript, type TranscriptInfo } from './transcript';

const PARALLEL_READS = 32;

export class ClaudeAdapter implements AgentAdapter {
  readonly id = 'claude';
  readonly label = 'Claude';

  private readonly detector: ProfileDetector;
  private cache = new Map<string, { size: number; mtimeMs: number; info: TranscriptInfo | undefined }>();

  /** @param settingsDir where to write the settings passed to the sessions we start. */
  constructor(
    private readonly settingsDir: string,
    private readonly home = homedir(),
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {
    this.detector = new ProfileDetector(env);
  }

  async prepare(): Promise<void> {
    await this.detector.prepare();
  }

  async listSessions(): Promise<AgentSession[]> {
    const files: { account: Account; file: string }[] = [];
    for (const profile of await this.findProfiles()) {
      const account = this.account(profile);
      const projects = path.join(profile, 'projects');
      for (const dir of await list(projects)) {
        for (const name of await list(path.join(projects, dir))) {
          if (name.endsWith('.jsonl')) files.push({ account, file: path.join(projects, dir, name) });
        }
      }
    }

    const sessions: AgentSession[] = [];
    const seen = new Set(files.map((f) => f.file));
    for (const file of this.cache.keys()) if (!seen.has(file)) this.cache.delete(file);

    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const { account, file } = files[next++];
        const session = await this.readSession(account, file).catch(() => undefined);
        if (session) sessions.push(session);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_READS }, worker));
    return sessions;
  }

  async resumeCommand(session: AgentSession): Promise<string> {
    return `${await this.newSessionCommand(session.account.id, session.cwd)} --resume ${quote(session.id)}`;
  }

  async newSessionCommand(accountId: string, cwd: string): Promise<string> {
    const profile = accountId.slice(this.id.length + 1);
    // The profile goes in the command itself, so no shell start-up file can change it.
    // The default profile must be left unset: setting it makes Claude look for other files.
    const isDefault = profile === path.join(this.home, '.claude');
    const env = isDefault ? 'env -u CLAUDE_CONFIG_DIR' : `env CLAUDE_CONFIG_DIR=${quote(profile)}`;
    const settings = await writeLaunchSettings(this.settingsDir, profile, cwd);
    return `${env} claude --settings ${quote(settings)}`;
  }

  parseSignal(raw: string): AgentSignal | undefined {
    return parseHookEvent(raw);
  }

  parseUsage(raw: string): UsageReading | undefined {
    const status = parseStatusLine(raw);
    if (!status) return undefined;
    // <profile>/projects/<folder>/<id>.jsonl
    const { transcript, ...reading } = status;
    return { ...reading, account: this.account(path.resolve(transcript, '../../..')) };
  }

  async listAccounts(): Promise<Account[]> {
    return (await this.findProfiles()).map((profile) => this.account(profile));
  }

  async detectAccount(folder: string): Promise<DetectedAccount> {
    const { profile, source } = await this.detector.detect(folder);
    if (source === 'unknown') return { source };
    const dir = path.resolve(folder, profile ?? path.join(this.home, '.claude'));
    // The same profile may be known by another path.
    const real = (p: string) => realpath(p).catch(() => p);
    const target = await real(dir);
    for (const known of await this.findProfiles()) {
      if ((await real(known)) === target) return { account: this.account(known), source };
    }
    return { account: this.account(dir), source };
  }

  queryUsage(accountId: string): Promise<Usage | undefined> {
    const profile = accountId.slice(this.id.length + 1);
    const isDefault = profile === path.join(this.home, '.claude');
    return queryUsage(isDefault ? undefined : profile, this.settingsDir);
  }

  /** Every ~/.claude* folder with history, plus the one in CLAUDE_CONFIG_DIR. */
  private async findProfiles(): Promise<string[]> {
    const candidates = (await list(this.home))
      .filter((name) => name.startsWith('.claude'))
      .map((name) => path.join(this.home, name));
    if (this.env.CLAUDE_CONFIG_DIR) candidates.push(path.resolve(this.env.CLAUDE_CONFIG_DIR));

    const profiles = new Map<string, string>();
    for (const dir of candidates) {
      try {
        const real = await realpath(path.join(dir, 'projects'));
        if (!profiles.has(real)) profiles.set(real, dir);
      } catch {
        // No history in this folder.
      }
    }
    return [...profiles.values()];
  }

  private account(profile: string): Account {
    const label = path.basename(profile).replace(/^\.claude[.-]?/, '') || t('main');
    return { id: `${this.id}:${profile}`, label };
  }

  private async readSession(account: Account, file: string): Promise<AgentSession | undefined> {
    const { size, mtimeMs } = await stat(file);
    let cached = this.cache.get(file);
    if (!cached || cached.size !== size || cached.mtimeMs !== mtimeMs) {
      cached = { size, mtimeMs, info: await readTranscript(file, size) };
      this.cache.set(file, cached);
    }
    const info = cached.info;
    if (!info) return undefined;

    const id = path.basename(file, '.jsonl');
    return {
      key: `${this.id}:${file}`,
      id,
      agentId: this.id,
      agentLabel: this.label,
      account,
      title: info.title ?? id,
      cwd: info.cwd,
      branch: info.branch,
      updatedAt: info.updatedAt ?? mtimeMs,
      automated: info.automated,
    };
  }
}

async function list(dir: string): Promise<string[]> {
  return readdir(dir).catch(() => []);
}
