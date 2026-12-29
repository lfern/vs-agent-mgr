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
  command: string;
}

export type Processes = Map<number, Process>;

/** VS Code brings back the terminals some seconds before or after it starts the extensions. */
const START_MARGIN = 60;

export async function processesOf(pids: (number | undefined)[]): Promise<Processes> {
  const known = pids.filter((pid) => !!pid);
  if (!known.length) return new Map();
  const args = ['-ww', '-o', 'pid=,etime=,args=', '-p', known.join(',')];
  // It also fails when none of them exists, with nothing to read.
  return new Promise((resolve) => execFile('ps', args, (_error, stdout) => resolve(parseProcesses(stdout))));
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
  // The command has the path of its ticket, which is named like the signal file.
  return !!launch.pid && !!processes.get(launch.pid)?.command.includes(path.basename(launch.signalFile));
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
