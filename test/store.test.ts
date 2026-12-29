import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProject, deleteProject, pin, renameProject, unpin, type State } from '../src/store';

const state = (extra: Partial<State> = {}): State => ({ added: [], pinned: [], projects: [], showAutomated: false, ...extra });

test('pins each repo once and unpins it', () => {
  const s = state({ pinned: ['/a'] });
  pin(s, ['/a', '/b']);
  assert.deepEqual(s.pinned, ['/a', '/b']);
  unpin(s, ['/a']);
  assert.deepEqual(s.pinned, ['/b']);
});

test('creates a project with repos, which leave the one they were in', () => {
  const s = state({ projects: [{ id: 'old', name: 'Old', repos: ['/a', '/b'] }] });
  createProject(s, ' New ', ['/a']);
  assert.deepEqual(s.projects.map((p) => [p.name, p.repos]), [['Old', ['/b']], ['New', ['/a']]]);
  assert.notEqual(s.projects[1].id, 'old');
});

test('renames and deletes only the chosen project', () => {
  const s = state({ projects: [{ id: '1', name: 'A', repos: [] }, { id: '2', name: 'B', repos: ['/b'] }] });
  renameProject(s, '1', ' C ');
  renameProject(s, 'gone', 'X');
  deleteProject(s, '2');
  assert.deepEqual(s.projects, [{ id: '1', name: 'C', repos: [] }]);
});
