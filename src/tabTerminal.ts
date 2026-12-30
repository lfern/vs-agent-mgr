/**
 * The terminal of the tab in front, if it is one of the sessions.
 *
 * VS Code does not relate tabs and terminals. The active terminal is not enough: after a reload there is
 * none until the user clicks in it, and it may be one of the panel.
 */
export function terminalOfTab<T extends { name: string }>(
  title: string,
  active: T | undefined,
  sessions: T[],
  all: readonly T[],
): T | undefined {
  if (active && sessions.includes(active)) return active;
  const [found, ...others] = all.filter(({ name }) => name === title);
  return !others.length && sessions.includes(found) ? found : undefined;
}
