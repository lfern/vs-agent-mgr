const TIMEOUT = 20_000;

/** Waits for something to be true. What fails while waiting counts as "not yet". */
export async function until(what: string, check: () => Promise<boolean> | boolean): Promise<void> {
  const end = Date.now() + TIMEOUT;
  let problem: unknown;
  while (Date.now() < end) {
    try {
      if (await check()) return;
    } catch (error) {
      problem = error;
    }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`Timeout: ${what}`, { cause: problem });
}
