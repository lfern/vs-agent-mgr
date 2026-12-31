import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { t } from '../../l10n';
import { UnsupportedError, type Usage } from '../../model';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Asks Claude Code for the quota of a profile. `/usage` is answered by the program itself, so
 * it spends no tokens. It runs in a folder of ours, without the user's hooks or MCP servers.
 */
export async function queryUsage(profile: string | undefined, cwd: string): Promise<Usage | undefined> {
  await mkdir(cwd, { recursive: true });
  // The times come in the zone of the process, so UTC leaves no doubt.
  const env: NodeJS.ProcessEnv = { ...process.env, TZ: 'UTC', CLAUDE_CONFIG_DIR: profile };
  if (!profile) delete env.CLAUDE_CONFIG_DIR;
  env.PATH = `${env.PATH}${path.delimiter}${path.join(homedir(), '.local/bin')}`;
  const args = ['-p', '/usage', '--output-format', 'json', '--no-session-persistence', '--strict-mcp-config'];
  args.push('--settings', '{"disableAllHooks":true}');
  const output = await new Promise<string>((resolve, reject) => {
    const child = execFile('claude', args, { cwd, env, timeout: 30_000 }, (error, stdout) =>
      error ? reject(new Error(error.message, { cause: error })) : resolve(stdout),
    );
    child.stdin?.end();
  });
  const answer = JSON.parse(output) as { local_command?: unknown; result?: unknown };
  // An old version could take it for a question to the model, which does spend.
  if (answer.local_command !== 'usage') throw new UnsupportedError(t('This version of Claude Code does not answer /usage.'));
  return parseUsageText(String(answer.result), Date.now());
}

/** Nothing if the account has no weekly quota. Throws if there is one but it cannot be read. */
export function parseUsageText(text: string, now: number): Usage | undefined {
  const week = readLine(text, /^Current week \(all models\):(.*)$/m, now);
  if (!week) {
    if (/^Current (week|session)/m.test(text)) throw new Error(t('The answer of /usage could not be understood.'));
    return undefined;
  }
  if (!week.resetsAt) throw new Error(t('/usage does not say when the week resets.'));
  const fiveHour = readLine(text, /^Current session:(.*)$/m, now);
  return {
    weekPercent: week.percent,
    weekResetsAt: week.resetsAt,
    fiveHourPercent: fiveHour?.percent,
    fiveHourResetsAt: fiveHour?.resetsAt,
  };
}

function readLine(text: string, pattern: RegExp, now: number): { percent: number; resetsAt?: number } | undefined {
  const line = pattern.exec(text)?.[1];
  const percent = line && /([\d.]+)% used/.exec(line)?.[1];
  return line && percent ? { percent: Number(percent), resetsAt: parseReset(line, now) } : undefined;
}

/** "resets Dec 30, 5am (UTC)", also with minutes, with a year ("Jan 6, 2027, 5am") or, for today, without a date. */
function parseReset(line: string, now: number): number | undefined {
  const match = /resets (?:([A-Z][a-z]{2}) (\d+)(?:, (\d{4}))?(?:, | at ))?(\d+)(?::(\d+))?\s?([ap])m \(UTC\)/.exec(line);
  if (!match) return undefined;
  const [, monthName, day, year, hour, minute = '0', half] = match;
  const today = new Date(now);
  const month = monthName ? MONTHS.indexOf(monthName) : today.getUTCMonth();
  if (month < 0) return undefined;
  const hours = (Number(hour) % 12) + (half === 'p' ? 12 : 0);
  const at = (fullYear: number, date: number) => Date.UTC(fullYear, month, date, hours, Number(minute));
  if (!monthName) {
    const time = at(today.getUTCFullYear(), today.getUTCDate());
    return time > now ? time : time + 86_400_000;
  }
  if (year) return at(Number(year), Number(day));
  // No year: in December, a date in January is next year's.
  const time = at(today.getUTCFullYear(), Number(day));
  return time > now - 30 * 86_400_000 ? time : at(today.getUTCFullYear() + 1, Number(day));
}
