import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OneAtATime } from '../src/oneAtATime';

test('ignores a task while another with the same key is running', async () => {
  const tasks = new OneAtATime();
  const ran: string[] = [];
  const note = (name: string) => () => {
    ran.push(name);
    return Promise.resolve();
  };
  let finish = () => {};
  const slow = tasks.run('a', () => {
    ran.push('first');
    return new Promise((done) => (finish = done));
  });
  await tasks.run('a', note('repeated'));
  await tasks.run('b', note('other'));
  finish();
  await slow;
  await tasks.run('a', note('later'));
  assert.deepEqual(ran, ['first', 'other', 'later']);
});

test('a task that fails does not block the next one', async () => {
  const tasks = new OneAtATime();
  await assert.rejects(tasks.run('a', () => Promise.reject(new Error('no'))), /no/);
  let ran = false;
  await tasks.run('a', () => {
    ran = true;
    return Promise.resolve();
  });
  assert.equal(ran, true);
});
