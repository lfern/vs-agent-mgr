import { watch, type FSWatcher } from 'node:fs';
import { mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises';
import * as path from 'node:path';

export interface Message {
  file: string;
  raw: string;
  mtimeMs: number;
}

/** A folder of small JSON files that all VS Code windows watch, to talk to each other. */
export class Inbox {
  private watcher?: FSWatcher;
  private timer?: NodeJS.Timeout;

  constructor(readonly dir: string, private readonly maxAgeMs: number) {}

  async start(onChange: () => void): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    this.watcher = watch(this.dir, () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(onChange, 100);
    });
  }

  /** Current messages. The ones that are too old are removed. */
  async read(): Promise<Message[]> {
    const messages: Message[] = [];
    for (const name of await readdir(this.dir).catch(() => [])) {
      if (!name.endsWith('.json')) continue;
      const file = path.join(this.dir, name);
      try {
        const { mtimeMs } = await stat(file);
        if (Date.now() - mtimeMs > this.maxAgeMs) await this.take(file);
        else messages.push({ file, mtimeMs, raw: await readFile(file, 'utf8') });
      } catch {
        // Another window has just taken it.
      }
    }
    return messages;
  }

  /** Removes a message. Only one window gets `true`. */
  async take(file: string): Promise<boolean> {
    return unlink(file).then(() => true, () => false);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.watcher?.close();
  }
}
