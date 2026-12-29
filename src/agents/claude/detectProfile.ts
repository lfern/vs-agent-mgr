import { spawn } from 'node:child_process';
import { quote } from '../../shell';

const TIMEOUT = 10_000;

export interface DetectedProfile {
  /** CLAUDE_CONFIG_DIR, if it is set. */
  profile?: string;
  /** Set by the folder itself, by the user's shell, or unknown because something failed. */
  source: 'folder' | 'default' | 'unknown';
}

/**
 * Which profile Claude would use in a folder. The user's shell knows the default one. direnv is
 * asked apart because its hook only runs when a prompt is shown. It never loads an `.envrc`
 * that the user has not allowed.
 */
export async function detectProfile(folder: string, env: NodeJS.ProcessEnv): Promise<DetectedProfile> {
  const print = (name: string) => `printf "@@${name}=%s@@" "$CLAUDE_CONFIG_DIR"`;
  const script = [
    `cd ${quote(folder)} || exit 1`,
    print('default'),
    'command -v direnv >/dev/null || exit 0',
    'unset CLAUDE_CONFIG_DIR',
    `direnv exec . sh -c ${quote(print('folder'))} || printf "@@failed=@@"`,
  ].join('\n');

  const output = await runInUserShell(`exec sh -c ${quote(script)}`, env).catch(() => '');
  const read = (name: string) => new RegExp(`@@${name}=([^@]*(?:@[^@]+)*)@@`).exec(output)?.[1];

  const own = read('folder');
  if (own) return { profile: own, source: 'folder' };
  const usual = read('default');
  if (usual === undefined || read('failed') !== undefined) return { source: 'unknown' };
  return { profile: usual || undefined, source: 'default' };
}

function runInUserShell(command: string, env: NodeJS.ProcessEnv): Promise<string> {
  // What this window inherited must not pass for the user's default.
  const clean = Object.fromEntries(
    Object.entries(env).filter(([name]) => name !== 'CLAUDE_CONFIG_DIR' && !name.startsWith('DIRENV_')),
  );
  return new Promise((resolve, reject) => {
    // Detached: an interactive shell would otherwise try to take over our terminal.
    const child = spawn(env.SHELL || 'bash', ['-ic', command], {
      env: clean,
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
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
