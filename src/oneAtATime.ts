/** Ignores a task if another one with the same key has not finished, such as a second click. */
export class OneAtATime {
  private readonly running = new Set<string>();

  async run(key: string, task: () => Promise<void>): Promise<void> {
    if (this.running.has(key)) return;
    this.running.add(key);
    try {
      await task();
    } finally {
      this.running.delete(key);
    }
  }
}
