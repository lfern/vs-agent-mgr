import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { ClaudeAdapter } from '../src/agents/claude/adapter';
import { launchSettings } from '../src/agents/claude/launchSettings';
import { accountsToOffer, buildRepos, groupRepos, resolveFolders } from '../src/catalog';
import { resolveCheckout } from '../src/git';
import type { AgentSession } from '../src/model';
import { addReading, addUsage, budgetOf, extendToday, takeWarnings, type AccountQuota } from '../src/quota';
import { parseUsageText } from '../src/agents/claude/usage';
import { titleSequence } from '../src/tabTitle';
import { withoutShell } from '../src/shell';
import { addRepo, moveToProject, openStore, removeRepos, type State } from '../src/store';

let home: string;
beforeEach(() => (home = realpathSync(mkdtempSync(path.join(tmpdir(), 'agent-sessions-')))));
afterEach(() => rmSync(home, { recursive: true, force: true }));

const EMPTY: State = { added: [], pinned: [], projects: [], showAutomated: false };

function transcript(profile: string, id: string, lines: object[], cwd = '/repo'): string {
  const dir = path.join(home, profile, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return file;
}

const user = (text: string, extra: object = {}) => ({
  type: 'user', cwd: '/repo', gitBranch: 'main', entrypoint: 'cli', timestamp: '2026-12-01T10:00:00.000Z',
  message: { role: 'user', content: text }, ...extra,
});

function session(extra: Partial<AgentSession>): AgentSession {
  return {
    key: `k${Math.random()}`, id: 'id', agentId: 'claude', agentLabel: 'Claude', account: { id: 'claude:/p', label: 'p' }, title: 'T', cwd: '/repo',
    updatedAt: 1, automated: false, ...extra,
  };
}

test('finds every profile and resumes with the profile of the session', async () => {
  transcript('.claude', 'a', [user('uno')]);
  transcript('.claude-work', 'b', [user('dos')]);
  mkdirSync(path.join(home, '.claude-empty'));
  const adapter = new ClaudeAdapter(path.join(home, 'settings'), home, { CLAUDE_CONFIG_DIR: path.join(home, '.claude-work') });
  const sessions = (await adapter.listSessions()).sort((x, y) => x.id.localeCompare(y.id));
  assert.deepEqual(sessions.map((s) => [s.title, s.account.label]), [['uno', 'principal'], ['dos', 'work']]);
  const [a, b] = await Promise.all(sessions.map((s) => adapter.resumeCommand(s)));
  assert.match(a, /^env -u CLAUDE_CONFIG_DIR claude --settings '.+\/settings\/claude-\w+\.json' --resume 'a'$/);
  assert.ok(b.startsWith(`env CLAUDE_CONFIG_DIR='${home}/.claude-work' claude --settings `));
});

test('reads title, branch, date and first folder', async () => {
  transcript('.claude', 'a', [
    user('primer mensaje'),
    { type: 'ai-title', aiTitle: 'Viejo' },
    user('x', { cwd: '/otro', gitBranch: 'feat', timestamp: '2026-12-02T10:00:00.000Z' }),
    { type: 'ai-title', aiTitle: 'Nuevo' },
  ]);
  transcript('.claude', 'b', [user('x', { entrypoint: 'sdk-cli' }), { type: 'last-prompt', lastPrompt: 'línea 1\nlínea 2' }]);
  const sessions = await new ClaudeAdapter('', home, {}).listSessions();
  const a = sessions.find((s) => s.id === 'a')!;
  assert.deepEqual([a.title, a.branch, a.cwd, a.updatedAt, a.automated], ['Nuevo', 'feat', '/repo', Date.parse('2026-12-02T10:00:00Z'), false]);
  const b = sessions.find((s) => s.id === 'b')!;
  assert.deepEqual([b.title, b.automated], ['línea 1 línea 2', true]);
});

test('reads long transcripts, even when a huge line hides the ends', async () => {
  const filler = { type: 'assistant', text: 'ñ'.repeat(200_000) };
  transcript('.claude', 'a', [filler, user('hola'), filler, filler, { type: 'ai-title', aiTitle: 'Final' }, filler]);
  const [a] = await new ClaudeAdapter('', home, {}).listSessions();
  assert.deepEqual([a.title, a.cwd], ['Final', '/repo']);
});

test('skips damaged files and lines, and never changes the history', async () => {
  const file = transcript('.claude', 'a', [user('ok')]);
  writeFileSync(file, `{"broken\n${readFileSync(file, 'utf8')}{"half":`);
  writeFileSync(path.join(path.dirname(file), 'bad.jsonl'), 'not json');
  const before = [readFileSync(file, 'utf8'), statSync(file).mtimeMs];
  const sessions = await new ClaudeAdapter('', home, {}).listSessions();
  assert.deepEqual(sessions.map((s) => s.title), ['ok']);
  assert.deepEqual([readFileSync(file, 'utf8'), statSync(file).mtimeMs], before);
});

test('the launch settings save events and usage, and keep the status line of the user', () => {
  const adapter = new ClaudeAdapter('', home, {});
  const [signal, usage] = [path.join(home, 'with space.json'), path.join(home, 'usage.json')];
  const env = { ...process.env, AGENT_MGR_SIGNAL: signal, AGENT_MGR_USAGE: usage };
  const settings = launchSettings({ type: 'command', command: 'read x; echo "mine: ${#x}" # comment', padding: 2 }) as {
    hooks: { Stop: { hooks: { command: string }[] }[] };
    statusLine: { command: string; padding: number };
  };

  const event = { hook_event_name: 'Stop', session_id: 's1', cwd: '/repo' };
  execFileSync('sh', ['-c', settings.hooks.Stop[0].hooks[0].command], { input: JSON.stringify(event), env });
  assert.deepEqual(adapter.parseSignal(readFileSync(signal, 'utf8')), { kind: 'done', sessionId: 's1', cwd: '/repo', message: undefined });
  for (const bad of ['{"hook_event_name":"Other"}', 'null', '{']) assert.equal(adapter.parseSignal(bad), undefined);

  const status = JSON.stringify({
    session_id: 's1', transcript_path: `${home}/.claude.personal/projects/-repo/s1.jsonl`, cost: { total_api_duration_ms: 7 },
    rate_limits: { seven_day: { used_percentage: 8, resets_at: 1000 }, five_hour: { used_percentage: 3, resets_at: 2000 } }, note: "it's 100% \\n",
  });
  const output = execFileSync('sh', ['-c', settings.statusLine.command], { input: status + '\n', env, encoding: 'utf8' });
  assert.equal(settings.statusLine.padding, 2);
  assert.match(output, /^mine: \d+\n$/);
  assert.equal(readFileSync(usage, 'utf8'), status);
  assert.deepEqual(adapter.parseUsage(status), {
    account: { id: `claude:${home}/.claude.personal`, label: 'personal' },
    sessionId: 's1', activity: 7, weekPercent: 8, weekResetsAt: 1_000_000, fiveHourPercent: 3, fiveHourResetsAt: 2_000_000,
  });
  for (const bad of ['null', '{', '{"session_id":"s","transcript_path":"/x"}']) assert.equal(adapter.parseUsage(bad), undefined);
});

const LIMITS = { warn: 0.8, limit: 1, excess: 1.2, repeatMinutes: 15 };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

test('calculates the budget of the day and warns once per limit', () => {
  const start = new Date(2026, 11, 28, 9).getTime();
  const weekResetsAt = start + 4 * DAY;
  const quota: AccountQuota = { label: 'p', sessions: {} };
  const at = (weekPercent: number, m: number) => {
    addUsage(quota, { weekPercent, weekResetsAt }, start + m * MINUTE);
    const today = takeWarnings(quota, LIMITS, start + m * MINUTE).find((w) => w.kind === 'today');
    return today?.kind === 'today' ? today.budget.level : undefined;
  };
  assert.equal(at(20, 0), undefined);
  assert.deepEqual(budgetOf(quota, LIMITS, start), { spent: 0, total: 20, ratio: 0, level: 0, since: start });
  assert.equal(at(30, 10), undefined);
  assert.equal(at(37, 11), 1);
  assert.equal(at(38, 12), undefined);
  assert.equal(at(41, 13), 2);
  assert.equal(at(45, 14), 3);
  assert.equal(at(46, 20), undefined);
  assert.equal(at(47, 30), 3, 'over the last limit it repeats');
  extendToday(quota, 30, start + 31 * MINUTE);
  assert.equal(at(47, 31), undefined);
  quota.snoozedUntil = start + 60 * MINUTE;
  assert.equal(at(74, 40), undefined);
  assert.equal(at(75, 61), 2, 'a silenced limit is announced later');
  assert.equal(budgetOf(quota, LIMITS, start + 80 * MINUTE), undefined, 'old data gives no budget');
  assert.deepEqual(takeWarnings(quota, LIMITS, start + 80 * MINUTE), []);
});

test('the day starts at the last reading of yesterday, or at the start of the week', () => {
  const morning = new Date(2026, 11, 8, 10).getTime();
  const budget = (weekResetsAt: number, readings: [number, number][]) => {
    const quota: AccountQuota = { label: 'p', sessions: {} };
    for (const [weekPercent, now] of readings) addUsage(quota, { weekPercent, weekResetsAt }, now);
    const { spent, since } = budgetOf(quota, LIMITS, readings.at(-1)![1])!;
    return [spent, since];
  };
  const reset = morning + 3 * DAY;
  assert.deepEqual(budget(reset, [[12, morning - 13 * HOUR], [20, morning]]), [8, undefined]);
  assert.deepEqual(budget(reset, [[12, morning - 3 * DAY], [20, morning], [25, morning + HOUR]]), [5, morning], 'too old');
  assert.deepEqual(budget(morning - 4 * HOUR + 7 * DAY, [[90, morning - 13 * HOUR], [6, morning]]), [6, undefined], 'new week');
  assert.deepEqual(budget(reset, [[12, morning - 13 * HOUR], [22, morning], [0, morning + HOUR], [3, morning + 2 * HOUR]]), [3, undefined], 'early reset');
});

test('warns about the 5-hour window, the week and the pace', () => {
  const now = new Date(2026, 11, 8, 10).getTime();
  const quota: AccountQuota = { label: 'p', sessions: {} };
  const kinds = (weekPercent: number, fiveHourPercent: number, m: number, reset = 2 * HOUR, daysLeft = 3.5) => {
    const usage = { weekPercent, weekResetsAt: now + daysLeft * DAY, fiveHourPercent, fiveHourResetsAt: now + reset };
    addUsage(quota, usage, now + m * MINUTE);
    return takeWarnings(quota, { ...LIMITS, warn: 99, limit: 99, excess: 99 }, now + m * MINUTE).map((w) => w.kind);
  };
  assert.deepEqual(kinds(40, 79, 0), []);
  assert.deepEqual(kinds(40, 81, 5), ['fiveHour']);
  assert.deepEqual(kinds(40, 90, 10), []);
  quota.snoozedUntil = now + DAY;
  assert.deepEqual(kinds(40, 96, 15), ['fiveHour'], 'cannot be silenced');
  quota.snoozedUntil = 0;
  assert.deepEqual(kinds(40, 85, 20, 7 * HOUR), ['fiveHour'], 'a new window warns again');
  assert.deepEqual(kinds(55, 85, 25, 7 * HOUR), ['pace']);
  assert.deepEqual(kinds(56, 85, 30, 7 * HOUR), [], 'once a day');
  assert.deepEqual(kinds(80, 85, 35, 7 * HOUR), ['week']);
  const fresh: AccountQuota = { label: 'p', sessions: {} };
  addUsage(fresh, { weekPercent: 10, weekResetsAt: now + 6.5 * DAY }, now);
  assert.deepEqual(takeWarnings(fresh, { ...LIMITS, warn: 99, limit: 99, excess: 99 }, now), [], 'no pace on the first day');
});

test('sessions only count when the agent does not answer', () => {
  const now = new Date(2026, 11, 8, 10).getTime();
  const weekResetsAt = now + 3 * DAY;
  const quota: AccountQuota = { label: 'p', sessions: {} };
  let activity = 0;
  const read = (weekPercent: number, m: number, sessionId = 's') =>
    addReading(quota, { account: { id: 'p', label: 'p' }, sessionId, activity: ++activity, weekPercent, weekResetsAt }, now + m * MINUTE);
  read(20, 0);
  assert.equal(quota.weekPercent, undefined, 'the first reading of a session is only noted');
  read(20, 1);
  read(12, 2, 'idle');
  read(12, 3, 'idle');
  assert.equal(quota.weekPercent, 20, 'an idle session must not bring usage down');
  addUsage(quota, { weekPercent: 18, weekResetsAt }, now + 4 * MINUTE);
  read(25, 5);
  assert.equal(quota.weekPercent, 18);
  read(26, 20);
  assert.equal(quota.weekPercent, 26, 'the agent has been silent for too long');
});

test('understands the answer of /usage', () => {
  const now = Date.UTC(2026, 11, 28, 21, 30);
  const text = (session: string, week: string) => `You are\n\nCurrent session: ${session}\nCurrent week (all models): ${week}\n\nWhat's`;
  assert.deepEqual(parseUsageText(text('64% used · 2h 18m of 5h · resets Dec 29, 12am (UTC)', '22% used · day 6 of 7 · resets Jan 2, 5:30pm (UTC)'), now), {
    fiveHourPercent: 64, fiveHourResetsAt: Date.UTC(2026, 11, 29), weekPercent: 22, weekResetsAt: Date.UTC(2027, 0, 2, 17, 30),
  });
  assert.equal(parseUsageText(text('3% used · resets 11pm (UTC)', '1% used · resets Dec 30, 12pm (UTC)'), now)!.fiveHourResetsAt, Date.UTC(2026, 11, 28, 23));
  assert.equal(parseUsageText('Estimated cost: $0', now), undefined, 'an account without quota');
  assert.throws(() => parseUsageText(text('new', 'format'), now));
});

test('groups worktrees under their repo, also when they were deleted', async () => {
  const repo = path.join(home, 'repo');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, stdio: 'pipe' });
  mkdirSync(path.join(repo, 'sub'), { recursive: true });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'x');
  git('worktree', 'add', '-q', '../sibling');
  const sibling = path.join(home, 'sibling');
  assert.deepEqual(await resolveCheckout(path.join(repo, 'sub')), { repo, folder: repo, exists: true });
  assert.deepEqual(await resolveCheckout(sibling), { repo, folder: sibling, exists: true });
  for (const dir of ['.claude/worktrees', '.worktrees']) {
    const folder = path.join(repo, dir, 'gone');
    assert.deepEqual(await resolveCheckout(path.join(folder, 'deep')), { repo, folder, exists: false });
  }
  assert.deepEqual(await resolveCheckout('/nope'), { repo: '/nope', folder: '/nope', exists: false });
});

test('sorts by activity, hides automated sessions and searches', async () => {
  const sessions = [
    session({ cwd: '/x/old', title: 'Migración', updatedAt: 1 }),
    session({ cwd: '/x/new', title: 'Otra', updatedAt: 5 }),
    session({ cwd: '/x/bot', updatedAt: 9, automated: true }),
  ];
  const folders = await resolveFolders(sessions);
  const names = (state: State, query = '') => buildRepos(sessions, folders, state, query).map((r) => r.name);
  assert.deepEqual(names(EMPTY), ['new', 'old']);
  assert.deepEqual(names({ ...EMPTY, showAutomated: true }), ['bot', 'new', 'old']);
  assert.deepEqual(names(EMPTY, 'MIGRACION'), ['old']);
  assert.deepEqual(names(EMPTY, 'old migra'), ['old']);
  const state = { ...EMPTY, projects: [{ id: 'p', name: 'Tienda', repos: ['/x/new'] }] };
  assert.deepEqual(names(state, 'tiend'), ['new']);
});

test('shows only the chosen account', async () => {
  const other = { id: 'claude:/o', label: 'o' };
  const sessions = [session({ cwd: '/x/a' }), session({ cwd: '/x/b', account: other })];
  const state = { ...EMPTY, account: other.id, projects: [{ id: '1', name: 'A', repos: ['/x/a'] }, { id: '2', name: 'New', repos: [] }] };
  const repos = buildRepos(sessions, await resolveFolders(sessions), state);
  assert.deepEqual(groupRepos(repos, state, false).map((g) => [g.label, g.repos.map((r) => r.name)]), [['New', []], ['Sin proyecto', ['b']]]);
});

test('puts pins first, then projects, then the rest', async () => {
  const sessions = ['a', 'b', 'c'].map((n, i) => session({ cwd: `/x/${n}`, updatedAt: i }));
  const state: State = {
    ...EMPTY,
    pinned: ['/x/a'],
    projects: [{ id: 'e', name: 'Empty', repos: [] }, { id: 'p', name: 'P', repos: ['/x/a', '/x/b'] }],
  };
  const repos = buildRepos(sessions, await resolveFolders(sessions), state);
  const groups = (searching: boolean) => groupRepos(repos, state, searching).map((g) => [g.label, g.repos.map((r) => r.name)]);
  assert.deepEqual(groups(false), [['Fijados', ['a']], ['P', ['b']], ['Empty', []], ['Sin proyecto', ['c']]]);
  assert.equal(groups(true).length, 3);
});

test('two windows can save without losing changes, and a repo has one project', async () => {
  const file = path.join(home, 'state.json');
  const [one, two] = [openStore(file), openStore(file)];
  await one.update((s) => void s.projects.push({ id: '1', name: 'A', repos: ['/r'] }, { id: '2', name: 'B', repos: [] }));
  await two.update((s) => void s.pinned.push('/r'));
  await one.update((s) => moveToProject(s, ['/r'], '2'));
  const state = await two.read();
  assert.deepEqual([state.pinned, state.projects.map((p) => p.repos)], [['/r'], [[], ['/r']]]);
  writeFileSync(file, '{broken');
  await assert.rejects(one.update((s) => void s.pinned.push('/x')));
  assert.equal(readFileSync(file, 'utf8'), '{broken');
});

test('the terminal ends with the agent and never goes back to a shell', () => {
  const run = (command: string) =>
    spawnSync('bash', ['-c', `${withoutShell(command)}\necho SHELL`], { input: '\n', encoding: 'utf8' }).stdout;
  assert.equal(run("echo 'it works'"), 'it works\n');
  const failed = run("sh -c 'echo BOOM; exit 3'");
  assert.match(failed, /^BOOM\n[^]*código 3/);
  assert.doesNotMatch(failed, /SHELL/);
});

test('a tab title cannot carry other terminal commands', () => {
  assert.equal(titleSequence('⭐ a\u0007\u001b]52;c;x\u009cb'), '\u001b]0;⭐ a ]52;c;x b\u0007');
  assert.equal([...titleSequence('x'.repeat(90))].length, 55);
});

test('lists repos added by hand until they are removed', async () => {
  const checkouts = await resolveFolders([session({}), session({ cwd: '/other' })]);
  const state: State = { ...EMPTY, added: [], pinned: ['/new'], projects: [{ id: 'p', name: 'P', repos: ['/new'] }] };
  addRepo(state, '/new', 5);
  addRepo(state, '/new', 9);
  addRepo(state, '/repo', 9);
  const sessions = [session({ updatedAt: 7 }), session({ cwd: '/other', updatedAt: 3 })];
  const names = (extra: Partial<State> = {}, query = '') =>
    buildRepos(sessions, checkouts, { ...state, ...extra }, query).map((r) => [r.name, r.updatedAt, r.main.length]);
  assert.deepEqual(names(), [['repo', 7, 1], ['new', 5, 0], ['other', 3, 1]]);
  assert.deepEqual(names({}, 'new'), [['new', 5, 0]]);
  assert.deepEqual(names({ account: 'claude:/x' }), [['new', 5, 0]], 'a repo of another account is not an empty one');
  removeRepos(state, ['/new']);
  assert.deepEqual([state.added.map((a) => a.path), state.pinned, state.projects[0].repos], [['/repo'], [], []]);
});

test('offers the account of the folder, then the ones used, then the default', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id, label: id }));
  const offer = (...args: Parameters<typeof accountsToOffer>) => accountsToOffer(...args).map((x) => x.id).join('');
  assert.equal(offer([], [a, b], { account: b, source: 'folder' }), 'b');
  assert.equal(offer([a], [a, b], { account: b, source: 'folder' }), 'ba');
  assert.equal(offer([a], [a, b], { account: b, source: 'default' }), 'a');
  assert.equal(offer([], [a, b], { account: c, source: 'default' }), 'cab');
  assert.equal(offer([b], [a, b], { source: 'unknown' }), 'ba');
});

test('detects the account of a folder with the shell of the user and direnv', async () => {
  const [bin, repo] = [path.join(home, 'bin'), path.join(home, "it's a repo")];
  for (const dir of [bin, repo]) mkdirSync(dir);
  transcript('.claude-work', 'a', [user('x')]);
  const script = (name: string, text: string) => {
    writeFileSync(path.join(bin, name), `#!/bin/sh\n${text}\n`);
    chmodSync(path.join(bin, name), 0o755);
  };
  const detect = async () => {
    // The value inherited by the window must be ignored.
    const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home, SHELL: path.join(bin, 'shell'), CLAUDE_CONFIG_DIR: '/inherited' };
    const { account, source } = await new ClaudeAdapter('', home, env).detectAccount(repo);
    return [source, account?.label];
  };
  const shell = (setup: string) => script('shell', `echo noise; ${setup}; shift; exec sh -c "$1"`);

  script('direnv', 'shift 2; exec "$@"');
  shell(':');
  assert.deepEqual(await detect(), ['default', 'principal']);
  shell(`export CLAUDE_CONFIG_DIR='${home}/.claude-work/'`);
  assert.deepEqual(await detect(), ['default', 'work']);
  script('direnv', `shift 2; [ "$PWD" = "${repo}" ] && export CLAUDE_CONFIG_DIR='${home}/.claude-new'; exec "$@"`);
  assert.deepEqual(await detect(), ['folder', 'new']);
  script('direnv', 'echo "error .envrc is blocked" >&2; exit 1');
  assert.deepEqual(await detect(), ['unknown', undefined]);
  shell('exit 3');
  assert.deepEqual(await detect(), ['unknown', undefined]);
});
