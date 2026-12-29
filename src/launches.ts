import { execFile } from 'node:child_process';
import * as path from 'node:path';

/** Saved for each terminal we start, so a reloaded window can find its terminals again. */
export interface Launch {
  /** The window that has it, if it can be found again: its folder or workspace file. */
  window?: string;
  signalFile: string;
  command: string;
  pid?: number;
  sessionId?: string;
  title?: string;
  cwd?: string;
  /** Where the agent was at its last event: it can move to a worktree or another folder. */
  agentFolder?: string;
}

export interface Process {
  /** In seconds. */
  age: number;
  /** Nothing if it could not be read: only that the process exists is known. */
  command?: string;
}

export type Processes = Map<number, Process>;

/** VS Code brings back the terminals some seconds before or after it starts the extensions. */
const START_MARGIN = 60;

export async function processesOf(pids: (number | undefined)[], ps = 'ps'): Promise<Processes> {
  const known = pids.filter((pid): pid is number => !!pid);
  if (!known.length) return new Map();
  const args = ['-ww', '-o', 'pid=,etime=,args=', '-p', known.join(',')];
  return new Promise((resolve) => {
    execFile(ps, args, (error, stdout, stderr) => {
      // It ends with 1, in silence, when none of them exists. Anything else is a failure: it is not
      // installed or, as in Alpine, it does not know these options.
      const works = !error || (error.code === 1 && !stderr.trim());
      resolve(works ? parseProcesses(stdout) : existing(known));
    });
  });
}

function existing(pids: number[]): Processes {
  return new Map(pids.filter(exists).map((pid) => [pid, { age: Infinity }]));
}

export function exists(pid: number | undefined): boolean {
  if (!pid) return false; // 0 would ask about our own group.
  try {
    process.kill(pid, 0); // Signal 0 only asks if the process exists.
    return true;
  } catch {
    return false;
  }
}

/** Reads the output of `ps`, where the age is `[[days-]hours:]minutes:seconds`. */
export function parseProcesses(text: string): Processes {
  const processes: Processes = new Map();
  for (const line of text.split('\n')) {
    const [, pid, days, hours, minutes, seconds, command] =
      /^\s*(\d+)\s+(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)\s+(.*)$/.exec(line) ?? [];
    if (!pid) continue;
    const age = ((Number(days ?? 0) * 24 + Number(hours ?? 0)) * 60 + Number(minutes)) * 60 + Number(seconds);
    processes.set(Number(pid), { age, command });
  }
  return processes;
}

/** The number is not enough: after a restart of the system, another process may have it. */
export function isRunning(launch: Launch, processes: Processes): boolean {
  const found = processes.get(launch.pid ?? 0);
  if (!found) return false;
  // The command has the path of its ticket, which is named like the signal file. If it is not known, better
  // to think that it runs: starting a second agent would damage the conversation.
  return found.command === undefined || found.command.includes(path.basename(launch.signalFile));
}

/** Sessions of a window that were running when it closed, and did not survive. */
export function lostSessions(launches: Launch[], processes: Processes, window: string | undefined): Launch[] {
  const seen = new Set(launches.filter((l) => isRunning(l, processes)).map((l) => l.sessionId));
  return launches.filter((l) => {
    if (l.window !== window || !l.sessionId || seen.has(l.sessionId)) return false;
    seen.add(l.sessionId);
    return true;
  });
}

/** Whether a shell was started by VS Code with the window, so there is nothing in it to lose. */
export function isNewShell(shell: Process | undefined, windowAge: number): boolean {
  return !!shell && shell.age <= windowAge + START_MARGIN;
}
