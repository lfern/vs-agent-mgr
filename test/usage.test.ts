import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseUsageText } from '../src/agents/claude/usage';

test('understands a reset that /usage gives with its year', () => {
  const now = Date.UTC(2026, 11, 30, 14);
  const usage = (resets: string) => parseUsageText(`Current week (all models): 9% used · day 1 of 7 · resets ${resets} (UTC)`, now);
  assert.equal(usage('Jan 6, 2027, 5am')?.weekResetsAt, Date.UTC(2027, 0, 6, 5));
  assert.equal(usage('Jan 6, 2027 at 5:30pm')?.weekResetsAt, Date.UTC(2027, 0, 6, 17, 30));
});
