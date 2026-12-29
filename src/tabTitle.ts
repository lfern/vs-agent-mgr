import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

/** The escape sequence that names a terminal. The text comes from outside: no control characters. */
export function titleSequence(text: string): string {
  // eslint-disable-next-line no-control-regex -- removing them is the point
  const clean = text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ');
  return `\u001b]0;${clean.length > 50 ? `${clean.slice(0, 49)}…` : clean}\u0007`;
}

/** Changes the title of the tab where a process runs. VS Code has no API for that. */
export async function setTabTitle(pid: number, text: string): Promise<void> {
  const tty = await new Promise<string>((resolve) => {
    execFile('ps', ['-o', 'tty=', '-p', String(pid)], (error, stdout) => resolve(error ? '' : stdout.trim()));
  });
  if (!/^(pts\/|ttys)\d+$/.test(tty)) return;
  const file = await open(`/dev/${tty}`, constants.O_WRONLY | constants.O_NOCTTY | constants.O_NONBLOCK);
  try {
    await file.write(titleSequence(text));
  } finally {
    await file.close();
  }
}
