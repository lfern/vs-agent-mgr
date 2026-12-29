import type { Usage, UsageReading } from './model';

/**
 * What an account has spent and when to warn: the 5-hour window, the week and today, whose
 * budget is what was left of the week spread over the days until it resets.
 * Pure functions: no clock and no files.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const STALE = 12 * 60_000;
/** The reset time may move a little within the same period. */
const RESET_JITTER = HOUR;
/** Percentages of the 5-hour window and of the week that always warn. */
const HIGH = [80, 95];

export interface AccountQuota extends Partial<Usage> {
  label: string;
  readAt?: number;
  /** The last data came from asking the agent, not from a session. */
  direct?: boolean;
  /** When a window last asked, so that only one does. */
  askedAt?: number;
  /** Last reading of each session, to tell new data from a repaint of old data. */
  sessions: Record<string, { activity: number; weekPercent: number; at: number }>;
  /** Starting point of the day. `since`: what was spent earlier that day is not known. */
  day?: { date: string; baseline: number; days: number; weekResetsAt: number; since: number | null };
  /** Points added by hand to the budget of one day. */
  extra?: { date: string; points: number };
  snoozedUntil?: number;
  alert?: { level: Level; at: number };
  /** Warnings already given, each for one period. */
  warned?: { fiveHour?: Warned; week?: Warned; paceDate?: string };
}

interface Warned {
  level: number;
  resetsAt: number;
}

export type Level = 0 | 1 | 2 | 3;

export interface Limits {
  warn: number;
  limit: number;
  excess: number;
  repeatMinutes: number;
}

export interface Budget {
  spent: number;
  total: number;
  ratio: number;
  level: Level;
  /** Set if it only counts from this moment of the day. */
  since?: number;
}

export type Warning =
  | { kind: 'fiveHour' | 'week'; percent: number; resetsAt: number }
  | { kind: 'pace'; percent: number; elapsed: number }
  | { kind: 'today'; budget: Budget };

/** The answer of the agent itself: always right, also when it goes down. */
export function addUsage(quota: AccountQuota, usage: Usage, now: number): void {
  const { weekPercent, weekResetsAt } = usage;
  const date = localDate(now);
  const midnight = startOfDay(now);
  const { day } = quota;
  if (day?.date !== date || day.since === undefined || !isSame(day.weekResetsAt, weekResetsAt)) {
    const weekStart = weekResetsAt - WEEK;
    const isYesterdays = quota.readAt !== undefined && localDate(quota.readAt) === localDate(midnight - 1);
    let baseline = weekPercent;
    let from = now;
    let since: number | null = now;
    if (weekStart >= midnight) [baseline, from, since] = [0, weekStart, null];
    else if (isYesterdays && isSame(quota.weekResetsAt, weekResetsAt)) [baseline, from, since] = [quota.weekPercent!, midnight, null];
    quota.day = { date, baseline, days: Math.max(1, (weekResetsAt - from) / DAY), weekResetsAt, since };
  }
  // Sometimes the quota goes back to 0 before its time.
  quota.day!.baseline = Math.min(quota.day!.baseline, weekPercent);
  const { fiveHourPercent, fiveHourResetsAt } = usage;
  Object.assign(quota, { weekPercent, weekResetsAt, fiveHourPercent, fiveHourResetsAt, readAt: now, direct: true });
}

/** What a session says. Less reliable, so it only counts when the agent does not answer. */
export function addReading(quota: AccountQuota, reading: UsageReading, now: number): void {
  // Claude repaints its status line without new data, and an idle session keeps its old
  // percentages. A reading only counts if its session has worked since the last one; the
  // first of each session is just noted, because it may have been idle for hours.
  const { sessionId, activity, weekPercent, weekResetsAt } = reading;
  const seen = quota.sessions[sessionId];
  if (seen && seen.activity === activity && seen.weekPercent === weekPercent) return;
  for (const [id, session] of Object.entries(quota.sessions)) {
    if (now - session.at > 2 * DAY) delete quota.sessions[id];
  }
  quota.sessions[sessionId] = { activity, weekPercent, at: now };
  if (!seen) return;

  const isRecent = quota.readAt !== undefined && now - quota.readAt < STALE;
  if (isRecent && quota.direct) return;
  // Within a week usage only goes up: a drop right after another reading is old data.
  if (isRecent && isSame(quota.weekResetsAt, weekResetsAt) && weekPercent < quota.weekPercent!) return;
  addUsage(quota, reading, now);
  quota.direct = false;
}

/** Whether the data is recent enough to trust it. */
export function isFresh(quota: AccountQuota, now: number): boolean {
  return quota.readAt !== undefined && now - quota.readAt <= STALE && quota.weekResetsAt! > now;
}

/** The 5-hour window, unless it has already ended. */
export function fiveHourOf(quota: AccountQuota, now: number): number | undefined {
  return isFresh(quota, now) && (quota.fiveHourResetsAt ?? Infinity) > now ? quota.fiveHourPercent : undefined;
}

/** Part of the week that has passed, as a percentage. */
export function elapsedOf(quota: AccountQuota, now: number): number {
  return Math.min(100, Math.max(0, 100 - ((quota.weekResetsAt! - now) / WEEK) * 100));
}

/** Spending faster than the week goes by. The first day says too little. */
export function isOverPace(quota: AccountQuota, now: number): boolean {
  const elapsed = elapsedOf(quota, now);
  return isFresh(quota, now) && elapsed >= 100 / 7 && quota.weekPercent! > elapsed;
}

/** Today's budget, or nothing if there is no recent data. */
export function budgetOf(quota: AccountQuota, limits: Limits, now: number): Budget | undefined {
  const { weekPercent, day } = quota;
  if (!isFresh(quota, now) || !day || day.since === undefined || day.date !== localDate(now)) return undefined;

  const spent = Math.max(0, weekPercent! - day.baseline);
  const extra = quota.extra?.date === day.date ? quota.extra.points : 0;
  const total = Math.max(0, (100 - day.baseline) / day.days + extra);
  let ratio = total > 0 ? spent / total : spent > 0 ? 9.99 : 0;
  if (weekPercent! >= 100) ratio = Math.max(ratio, limits.limit);
  return {
    spent,
    total,
    ratio,
    level: ratio > limits.excess ? 3 : ratio >= limits.limit ? 2 : ratio >= limits.warn ? 1 : 0,
    since: day.since ?? undefined,
  };
}

/** How serious each percentage is: 0, 1 (80%) or 2 (95%). */
export const highLevel = (percent: number | undefined) => HIGH.filter((h) => (percent ?? 0) >= h).length;

/** What to warn about now. It notes it down, so each thing is said once. */
export function takeWarnings(quota: AccountQuota, limits: Limits, now: number): Warning[] {
  if (!isFresh(quota, now)) return [];
  const warnings: Warning[] = [];
  const warned = (quota.warned ??= {});
  const checkHigh = (kind: 'fiveHour' | 'week', percent: number | undefined, resetsAt: number | undefined) => {
    if (percent === undefined || !resetsAt) return;
    const level = highLevel(percent);
    const last = warned[kind];
    // Back under a limit, or in a new period, it can warn again.
    const known = last && isSame(last.resetsAt, resetsAt) ? Math.min(last.level, level) : 0;
    if (level > known) warnings.push({ kind, percent, resetsAt });
    warned[kind] = { level, resetsAt };
  };
  checkHigh('fiveHour', fiveHourOf(quota, now), quota.fiveHourResetsAt);
  checkHigh('week', quota.weekPercent, quota.weekResetsAt);

  // The user can silence these two; the ones above come at most twice.
  if (now < (quota.snoozedUntil ?? 0)) return warnings;
  if (isOverPace(quota, now) && warned.paceDate !== localDate(now)) {
    warned.paceDate = localDate(now);
    warnings.push({ kind: 'pace', percent: quota.weekPercent!, elapsed: elapsedOf(quota, now) });
  }
  const budget = budgetOf(quota, limits, now);
  if (budget) {
    const last = quota.alert ?? { level: 0, at: 0 };
    const known = Math.min(last.level, budget.level) as Level;
    const repeat = budget.level === 3 && now - last.at >= limits.repeatMinutes * 60_000;
    const fire = budget.level > known || repeat;
    quota.alert = fire ? { level: budget.level, at: now } : { level: known, at: last.at };
    if (fire) warnings.push({ kind: 'today', budget });
  }
  return warnings;
}

export function extendToday(quota: AccountQuota, points: number, now: number): void {
  const date = localDate(now);
  const current = quota.extra?.date === date ? quota.extra.points : 0;
  quota.extra = { date, points: current + points };
}

function isSame(a: number | undefined, b: number): boolean {
  return a !== undefined && Math.abs(a - b) <= RESET_JITTER;
}

function startOfDay(time: number): number {
  return new Date(time).setHours(0, 0, 0, 0);
}

function localDate(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}
