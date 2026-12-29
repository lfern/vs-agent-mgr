import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { SIGNAL_ENV, USAGE_ENV } from '../../model';

/** Saves the input of a hook or status line. Written whole, then renamed. */
const save = (variable: string, input: string) =>
  `f="$${variable}"; [ -z "$f" ] || { ${input} > "$f.tmp" && mv -f "$f.tmp" "$f"; }`;

const hook = [{ type: 'command', command: save(SIGNAL_ENV, 'cat') }];

type Json = Record<string, unknown>;

/**
 * Settings for `claude --settings`: they apply to that session only and the user's own
 * files stay untouched. Hooks add to the user's. The status line replaces the user's, so
 * ours keeps the data and then runs theirs.
 */
export function launchSettings(statusLine: Json | undefined): Json {
  const original = typeof statusLine?.command === 'string' ? statusLine.command : 'true';
  return {
    hooks: {
      Stop: [{ hooks: hook }],
      // Not `idle_prompt`: it repeats, a minute later, what Stop already said.
      Notification: [{ matcher: 'permission_prompt|elicitation_dialog', hooks: hook }],
      UserPromptSubmit: [{ hooks: hook }],
    },
    statusLine: {
      ...statusLine,
      type: 'command',
      command: `input=$(cat); ${save(USAGE_ENV, `printf '%s' "$input"`)}; printf '%s' "$input" | {\n${original}\n}`,
    },
  };
}

/** Writes the settings for a session and returns the file. Equal settings share a file. */
export async function writeLaunchSettings(dir: string, profile: string, cwd: string): Promise<string> {
  const text = JSON.stringify(launchSettings(await findStatusLine(profile, cwd)), null, 2);
  const hash = createHash('sha256').update(text).digest('hex').slice(0, 8);
  const file = path.join(dir, `claude-${hash}.json`);
  await mkdir(dir, { recursive: true });
  await writeFile(file, text);
  return file;
}

/** The status line Claude would use, in its order of priority. */
async function findStatusLine(profile: string, cwd: string): Promise<Json | undefined> {
  const project = path.join(cwd, '.claude');
  for (const file of [
    path.join(project, 'settings.local.json'),
    path.join(project, 'settings.json'),
    path.join(profile, 'settings.json'),
  ]) {
    try {
      const { statusLine } = JSON.parse(await readFile(file, 'utf8')) as { statusLine?: Json };
      if (statusLine) return statusLine;
    } catch {
      // Missing or damaged: try the next one.
    }
  }
  return undefined;
}
