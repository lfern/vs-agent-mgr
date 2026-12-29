import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

export interface Project {
  id: string;
  name: string;
  repos: string[];
}

export interface State {
  /** Repos added by hand, listed even without sessions. */
  added: { path: string; at: number }[];
  pinned: string[];
  projects: Project[];
  showAutomated: boolean;
  /** Id of the only account to show; all of them if missing. */
  account?: string;
}

/**
 * Data of ours shared by all windows. A file rather than VS Code's globalState because each
 * window keeps its own copy of globalState and would overwrite the others' changes.
 */
export class JsonFile<T extends object> {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string, private readonly defaults: () => T) {}

  async read(): Promise<T> {
    let raw: string;
    try {
      raw = await readFile(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return this.defaults();
    }
    // A damaged file throws here, so an update can never replace it with an empty one.
    return { ...this.defaults(), ...(JSON.parse(raw) as Partial<T>) };
  }

  /** Reads the latest data, changes it and saves it if it is different. */
  update(change: (data: T) => void): Promise<void> {
    const run = this.queue.then(async () => {
      const data = await this.read();
      const before = JSON.stringify(data);
      change(data);
      if (JSON.stringify(data) !== before) await writeJson(this.file, data);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}

/** The user's choices. */
export type Store = JsonFile<State>;

export function openStore(file: string): Store {
  return new JsonFile<State>(file, () => ({ added: [], pinned: [], projects: [], showAutomated: false }));
}

export function moveToProject(state: State, repos: string[], projectId: string | undefined): void {
  for (const project of state.projects) project.repos = project.repos.filter((r) => !repos.includes(r));
  state.projects.find((p) => p.id === projectId)?.repos.push(...repos);
}

export function pin(state: State, repos: string[]): void {
  state.pinned = [...new Set([...state.pinned, ...repos])];
}

export function unpin(state: State, repos: string[]): void {
  state.pinned = state.pinned.filter((r) => !repos.includes(r));
}

export function createProject(state: State, name: string, repos: string[] = []): void {
  const id = randomUUID();
  state.projects.push({ id, name: name.trim(), repos: [] });
  moveToProject(state, repos, id);
}

export function renameProject(state: State, id: string, name: string): void {
  const project = state.projects.find((p) => p.id === id);
  if (project) project.name = name.trim();
}

export function deleteProject(state: State, id: string): void {
  state.projects = state.projects.filter((p) => p.id !== id);
}

export function addRepo(state: State, repo: string, at = Date.now()): void {
  if (!state.added.some((a) => a.path === repo)) state.added.push({ path: repo, at });
}

/** Forgets repos added by hand, with their pin and project. */
export function removeRepos(state: State, repos: string[]): void {
  state.added = state.added.filter((a) => !repos.includes(a.path));
  state.pinned = state.pinned.filter((r) => !repos.includes(r));
  moveToProject(state, repos, undefined);
}

/** Written whole, then renamed, so nobody reads half a file. */
export async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 2));
  await rename(temp, file);
}
