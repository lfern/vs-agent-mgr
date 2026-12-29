import { spawn } from 'node:child_process';

const TIMEOUT = 10_000;

export interface DetectedProfile {
  /** CLAUDE_CONFIG_DIR, if it is set. */
  profile?: string;
  /** Set by the folder itself, by the user's shell, or unknown because something failed. */
  source: 'folder' | 'default' | 'unknown';
}

type Env = NodeJS.ProcessEnv;

/** Finds out which profile Claude would use in a folder. */
export class ProfileDetector {
  private shell?: Promise<Env | undefined>;
  private reading = false;

  constructor(private readonly env: Env) {}

  /**
   * direnv is asked apart from the shell because its hook only runs when a prompt is shown. It never
   * loads an `.envrc` that the user has not allowed.
   */
  async detect(folder: string): Promise<DetectedProfile> {
    const isOld = this.shell && !this.reading;
    const shell = await this.prepare();
    // The user may have changed it since: the next time will know.
    if (isOld) this.refresh();
    if (!shell) return { source: 'unknown' };

    const output = await run('sh', ['-c', ASK_DIRENV], withoutProfile(shell), folder).catch(() => FAILED);
    if (output.endsWith(FAILED)) return { source: 'unknown' };
    const own = /@@(.+)@@/.exec(output)?.[1];
    if (own) return { profile: own, source: 'folder' };
    return { profile: shell.CLAUDE_CONFIG_DIR || undefined, source: 'default' };
  }

  /** Starting the shell of the user is slow, and it is the same for every folder: it is only awaited once. */
  prepare(): Promise<Env | undefined> {
    this.shell ??= this.readShell().then((env) => {
      if (!env) this.shell = undefined;
      return env;
    });
    return this.shell;
  }

  private refresh(): void {
    if (this.reading) return;
    void this.readShell().then((env) => {
      if (env) this.shell = Promise.resolve(env);
    });
  }

  /** What the user has in a new terminal. Nothing if it fails. */
  private async readShell(): Promise<Env | undefined> {
    this.reading = true;
    // What this window inherited must not pass for the user's default.
    const output = await run(this.env.SHELL || 'bash', ['-ic', `exec sh -c 'printf "${MARK}"; env -0'`], withoutProfile(this.env))
      .catch(() => '')
      .finally(() => (this.reading = false));
    const start = output.lastIndexOf(MARK);
    if (start < 0) return undefined;
    const variables = output.slice(start + MARK.length).split('\0').filter(Boolean);
    return Object.fromEntries(variables.map((v) => [v.slice(0, v.indexOf('=')), v.slice(v.indexOf('=') + 1)]));
  }
}

/** The start-up files of the user may print something before. */
const MARK = '@@environment@@';
const FAILED = 'direnv-failed';
const ASK_DIRENV = `command -v direnv >/dev/null || exit 0
direnv exec . sh -c 'printf "@@%s@@" "$CLAUDE_CONFIG_DIR"' || printf "\\n${FAILED}"`;

function withoutProfile(env: Env): Env {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => name !== 'CLAUDE_CONFIG_DIR' && !name.startsWith('DIRENV_')),
  );
}

function run(command: string, args: string[], env: Env, cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    // Detached: an interactive shell would otherwise try to take over our terminal.
    const child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const timer = setTimeout(() => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // It has just ended.
      }
      reject(new Error('timeout'));
    }, TIMEOUT);
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (text) => (output += text));
    child.on('error', (error) => (clearTimeout(timer), reject(error)));
    child.on('close', () => (clearTimeout(timer), resolve(output)));
  });
}
