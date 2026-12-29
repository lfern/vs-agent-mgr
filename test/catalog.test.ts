import assert from 'node:assert/strict';
import { test } from 'node:test';
import { choicesForNewRepo, usualParent } from '../src/catalog';

const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id, label: id }));

test('offers every account for a new repo, once, with the one of its folder first', () => {
  const ids = (...args: Parameters<typeof choicesForNewRepo>) => choicesForNewRepo(...args).map((x) => x.id);
  assert.deepEqual(ids([a, b], { account: b, source: 'folder' }), ['b', 'a']);
  assert.deepEqual(ids([a, b], { account: c, source: 'default' }), ['c', 'a', 'b']);
  assert.deepEqual(ids([a, b], { source: 'unknown' }), ['a', 'b']);
  assert.deepEqual(ids([], { source: 'unknown' }), []);
});

test('starts to look for repos where most of them are', () => {
  assert.equal(usualParent(['/x/1', '/y/1', '/y/2']), '/y');
  assert.equal(usualParent([]), undefined);
});
