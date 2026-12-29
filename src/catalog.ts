import * as path from 'node:path';
import type { Account, AgentSession, DetectedAccount } from './model';
import { resolveCheckout, type Checkout } from './git';
import { t } from './l10n';
import type { State } from './store';

/** Sessions of one folder: the repo itself or one of its worktrees. */
export interface CheckoutSessions {
  folder: string;
  sessions: SessionEntry[];
}

export interface SessionEntry {
  session: AgentSession;
  /** Folder to open in VS Code. */
  folder: string;
  /** False when the session's folder is gone, so it cannot be resumed. */
  exists: boolean;
}

export interface Repo {
  path: string;
  name: string;
  /** Last activity or, without sessions, when it was added. */
  updatedAt: number;
  main: SessionEntry[];
  worktrees: CheckoutSessions[];
}

export interface RepoGroup {
  id: string;
  label: string;
  kind: 'pinned' | 'project' | 'unassigned';
  repos: Repo[];
}

export async function resolveFolders(sessions: AgentSession[]): Promise<Map<string, Checkout>> {
  const folders = [...new Set(sessions.map((s) => s.cwd))];
  return new Map(await Promise.all(folders.map(async (f) => [f, await resolveCheckout(f)] as const)));
}

/** Groups sessions by repo, most recent first, keeping only those that match the search. */
export function buildRepos(
  sessions: AgentSession[],
  checkouts: Map<string, Checkout>,
  state: State,
  query = '',
): Repo[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const byRepo = new Map<string, Map<string, SessionEntry[]>>();
  const matches = (repo: string, title = '') => {
    const text = normalize(`${path.basename(repo)} ${projectOf(state, repo)?.name ?? ''} ${title}`);
    return words.every((word) => text.includes(word));
  };
  /** Repos with sessions, but only of accounts that are not being shown. */
  const otherAccounts = new Set<string>();

  for (const session of [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (session.automated && !state.showAutomated) continue;
    const checkout = checkouts.get(session.cwd);
    if (!checkout) continue;
    if (state.account && session.account.id !== state.account) {
      otherAccounts.add(checkout.repo);
      continue;
    }
    if (!matches(checkout.repo, session.title)) continue;

    const folders = getOrAdd(byRepo, checkout.repo, () => new Map<string, SessionEntry[]>());
    getOrAdd(folders, checkout.folder, () => []).push({
      session,
      folder: checkout.folder,
      exists: checkout.exists,
    });
  }

  // Maps keep insertion order, so worktrees are already sorted by last activity.
  const used = [...byRepo].map(([repo, folders]) => ({
    path: repo,
    name: path.basename(repo) || repo,
    updatedAt: Math.max(...[...folders.values()].map((entries) => entries[0].session.updatedAt)),
    main: folders.get(repo) ?? [],
    worktrees: [...folders]
      .filter(([folder]) => folder !== repo)
      .map(([folder, entries]) => ({ folder, sessions: entries })),
  }));
  const unused = state.added
    .filter(({ path: repo }) => !byRepo.has(repo) && !otherAccounts.has(repo) && matches(repo))
    .map(({ path: repo, at }): Repo => ({
      path: repo,
      name: path.basename(repo) || repo,
      updatedAt: at,
      main: [],
      worktrees: [],
    }));
  return [...used, ...unused].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Pinned repos first, then the user's projects, then the rest. */
export function groupRepos(repos: Repo[], state: State, searching: boolean): RepoGroup[] {
  const pinned = repos.filter((r) => state.pinned.includes(r.path));
  const rest = repos.filter((r) => !state.pinned.includes(r.path));

  const projects = state.projects
    .map((p): RepoGroup => ({
      id: p.id,
      label: p.name,
      kind: 'project',
      repos: rest.filter((r) => p.repos.includes(r.path)),
    }))
    // An empty project stays visible, so repos can be dropped on it, unless what makes it
    // look empty is the search or the chosen account.
    .filter((g) => g.repos.length > 0 || (!searching && (!state.account || !repoCount(state, g.id))))
    .sort((a, b) => (b.repos[0]?.updatedAt ?? 0) - (a.repos[0]?.updatedAt ?? 0));

  const groups: RepoGroup[] = [];
  if (pinned.length) groups.push({ id: 'pinned', label: t('Pinned'), kind: 'pinned', repos: pinned });
  groups.push(...projects);
  const unassigned = rest.filter((r) => !projectOf(state, r.path));
  if (unassigned.length) {
    groups.push({ id: 'unassigned', label: t('No project'), kind: 'unassigned', repos: unassigned });
  }
  return groups;
}

function repoCount(state: State, projectId: string): number {
  return state.projects.find((p) => p.id === projectId)?.repos.length ?? 0;
}

/** Accounts used in a repo, the most recent first. */
export function accountsOf(repo: Repo): Account[] {
  const sessions = [...repo.main, ...repo.worktrees.flatMap((w) => w.sessions)].map((e) => e.session);
  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return [...new Map(sessions.map((s) => [s.account.id, s.account])).values()];
}

/**
 * Accounts to offer for a new session, the best first. With only one there is nothing to ask.
 * What the folder says wins. The user's default account only counts in a repo without history.
 */
export function accountsToOffer(used: Account[], all: Account[], { account, source }: DetectedAccount): Account[] {
  if (!account) return uniqueAccounts([...used, ...all]);
  if (source === 'folder') return uniqueAccounts([account, ...used]);
  return used.length ? used : uniqueAccounts([account, ...all]);
}

/** Every account, for a repo that is not in the list yet. The best first. */
export function choicesForNewRepo(all: Account[], detected: DetectedAccount): Account[] {
  return uniqueAccounts([...accountsToOffer([], all, detected), ...all]);
}

function uniqueAccounts(accounts: Account[]): Account[] {
  return [...new Map(accounts.map((a) => [a.id, a])).values()];
}

/** The folder that has most of the repos. */
export function usualParent(repos: string[]): string | undefined {
  const count = new Map<string, number>();
  for (const parent of repos.map((r) => path.dirname(r))) count.set(parent, (count.get(parent) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function projectOf(state: State, repo: string) {
  return state.projects.find((p) => p.repos.includes(repo));
}

/** Ignores case and accents. */
function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

function getOrAdd<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) map.set(key, (value = create()));
  return value;
}
