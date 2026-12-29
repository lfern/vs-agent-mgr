import type { AgentSignal, UsageReading } from '../../model';

/** Reads what Claude Code sends to hooks and to the status line. */

const KINDS: Record<string, AgentSignal['kind']> = {
  Stop: 'done',
  Notification: 'attention',
  UserPromptSubmit: 'working',
};

export function parseHookEvent(raw: string): AgentSignal | undefined {
  const event = parse(raw);
  const kind = KINDS[event?.hook_event_name];
  if (!kind || typeof event.session_id !== 'string' || typeof event.cwd !== 'string') return undefined;
  return {
    kind,
    sessionId: event.session_id,
    cwd: event.cwd,
    message: typeof event.message === 'string' ? event.message : undefined,
  };
}

export function parseStatusLine(raw: string): Omit<UsageReading, 'account'> & { transcript: string } | undefined {
  const status = parse(raw);
  const week = status?.rate_limits?.seven_day;
  if (typeof status?.session_id !== 'string' || typeof status.transcript_path !== 'string') return undefined;
  if (typeof week?.used_percentage !== 'number' || typeof week.resets_at !== 'number') return undefined;
  const { used_percentage: fiveHour, resets_at: fiveHourReset } = status.rate_limits.five_hour ?? {};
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

function parse(raw: string): any {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}
