import type { AgentSignal, UsageReading } from '../../model';

/** Reads what Claude Code sends to hooks and to the status line. */

/** Nothing is certain about data from outside: every field is checked before it is used. */
interface HookEvent {
  hook_event_name?: unknown;
  session_id?: unknown;
  cwd?: unknown;
  message?: unknown;
}

interface Limit {
  used_percentage?: unknown;
  resets_at?: unknown;
}

interface StatusLine {
  session_id?: unknown;
  transcript_path?: unknown;
  cost?: { total_api_duration_ms?: unknown } | null;
  rate_limits?: { five_hour?: Limit | null; seven_day?: Limit | null } | null;
}

const KINDS: Record<string, AgentSignal['kind']> = {
  Stop: 'done',
  Notification: 'attention',
  UserPromptSubmit: 'working',
};

export function parseHookEvent(raw: string): AgentSignal | undefined {
  const event = parse<HookEvent>(raw);
  const kind = KINDS[String(event?.hook_event_name)];
  if (!event || !kind || typeof event.session_id !== 'string' || typeof event.cwd !== 'string') return undefined;
  return {
    kind,
    sessionId: event.session_id,
    cwd: event.cwd,
    message: typeof event.message === 'string' ? event.message : undefined,
  };
}

export function parseStatusLine(raw: string): Omit<UsageReading, 'account'> & { transcript: string } | undefined {
  const status = parse<StatusLine>(raw);
  const week = status?.rate_limits?.seven_day;
  if (typeof status?.session_id !== 'string' || typeof status.transcript_path !== 'string') return undefined;
  if (typeof week?.used_percentage !== 'number' || typeof week.resets_at !== 'number') return undefined;
  const { used_percentage: fiveHour, resets_at: fiveHourReset } = status.rate_limits?.five_hour ?? {};
  return {
    sessionId: status.session_id,
    transcript: status.transcript_path,
    activity: Number(status.cost?.total_api_duration_ms) || 0,
    weekPercent: week.used_percentage,
    weekResetsAt: week.resets_at * 1000,
    fiveHourPercent: typeof fiveHour === 'number' ? fiveHour : undefined,
    fiveHourResetsAt: typeof fiveHourReset === 'number' ? fiveHourReset * 1000 : undefined,
  };
}

function parse<T extends object>(raw: string): T | undefined {
  try {
    return (JSON.parse(raw) as T | null) ?? undefined;
  } catch {
    return undefined;
  }
}
