import assert from 'node:assert/strict';
import { test } from 'node:test';
import { terminalOfTab } from '../src/tabTerminal';

const filters = { name: 'Add filters' };
const refunds = { name: 'Retry refunds' };
const shell = { name: 'bash' };
const all = [filters, refunds, shell];
const sessions = [filters, refunds];

test('the active terminal is the one of the tab, whatever its title', () => {
  assert.equal(terminalOfTab('an old title', filters, sessions, all), filters);
});

test('the tab is recognised by its title after a reload or with the focus in the panel', () => {
  assert.equal(terminalOfTab('Retry refunds', undefined, sessions, all), refunds);
  assert.equal(terminalOfTab('Retry refunds', shell, sessions, all), refunds);
});

test('a tab that is not a session, or could be another, is not recognised', () => {
  assert.equal(terminalOfTab('bash', shell, sessions, all), undefined);
  assert.equal(terminalOfTab('Add filters', undefined, sessions, [...all, { name: 'Add filters' }]), undefined);
});
