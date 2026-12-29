import { open } from 'node:fs/promises';

/** What we need from a Claude Code transcript. This file is the only one that knows its format. */
export interface TranscriptInfo {
  cwd: string;
  branch?: string;
  title?: string;
  updatedAt?: number;
  automated: boolean;
}

const CHUNK = 64 * 1024;

/**
 * Transcripts can be many MB, so only the ends are read: the start has the folder,
 * the end has the latest title, branch and date. The window grows only when a very
 * long line hides what we need.
 */
export async function readTranscript(file: string, size: number): Promise<TranscriptInfo | undefined> {
  const handle = await open(file, 'r');
  try {
    const read = async (start: number, length: number) => {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, start);
      return buffer.toString('utf8', 0, bytesRead);
    };

    for (let window = CHUNK; ; window *= 4) {
      const whole = window * 2 >= size;
      let head: Entry[];
      let tail: Entry[];
      if (whole) {
        head = tail = parseLines((await read(0, size)).split('\n'));
      } else {
        // The line cut by the window edge is dropped on each side.
        head = parseLines((await read(0, window)).split('\n').slice(0, -1));
        tail = parseLines((await read(size - window, window)).split('\n').slice(1));
      }
      const info = extract(head, tail);
      if (whole || (info?.title && info.updatedAt)) return info;
    }
  } finally {
    await handle.close();
  }
}

type Entry = Record<string, unknown>;

function parseLines(lines: string[]): Entry[] {
  const entries: Entry[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const value: unknown = JSON.parse(line);
      if (value && typeof value === 'object') entries.push(value as Entry);
    } catch {
      // Damaged or half-written line: skip it, the rest is still useful.
    }
  }
  return entries;
}

function extract(head: Entry[], tail: Entry[]): TranscriptInfo | undefined {
  const first = (key: string) => str(head.find((e) => str(e[key]))?.[key]);
  const last = (key: string) => str(tail.findLast((e) => str(e[key]))?.[key]) ?? str(head.findLast((e) => str(e[key]))?.[key]);

  // Resuming looks the session up by the folder it started in, so the first one counts.
  const cwd = first('cwd');
  if (!cwd) return undefined;

  const title = last('customTitle') ?? last('aiTitle') ?? last('lastPrompt') ?? firstPrompt(head);
  const updatedAt = Date.parse(last('timestamp') ?? '');
  return {
    cwd,
    branch: last('gitBranch'),
    title: title && oneLine(title),
    updatedAt: Number.isNaN(updatedAt) ? undefined : updatedAt,
    automated: (first('entrypoint') ?? last('entrypoint') ?? '').startsWith('sdk'),
  };
}

function firstPrompt(entries: Entry[]): string | undefined {
  for (const entry of entries) {
    if (entry.type !== 'user' || entry.isMeta) continue;
    const content = (entry.message as Entry | undefined)?.content;
    const text = Array.isArray(content)
      ? content.map((part: Entry | null) => (part?.type === 'text' ? str(part.text) : undefined)).find(Boolean)
      : str(content);
    if (text) return text;
  }
  return undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function oneLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}
