import assert from 'node:assert/strict';
import test from 'node:test';
import { registry } from './contracts.js';
import { workspaces } from './fixtures.js';
import { legacyFilmTransport } from './film.js';

test('workspace fixtures keep the blank workspace empty and the example read-only', () => {
  const [blank, fictional, example] = workspaces;
  assert.deepEqual(blank.projects, []);
  assert.equal(fictional.kind, 'fictional');
  assert.equal(example.kind, 'read-only');
  assert.equal(example.projects.length, 4);
  assert.ok(workspaces.every(workspace =>
    new Set(workspace.projects.map(project => project.id)).size === workspace.projects.length));
});

test('each extension family rejects duplicate IDs', () => {
  for (const family of ['screens', 'sources', 'actions', 'recipes']) {
    assert.throws(() => registry([{ [family]: [{ id: 'an-id' }, { id: 'an-id' }] }]), /duplicate/);
  }
});

test('native film input and legacy receipts translate through injected routes', async () => {
  const sha = 'a'.repeat(40);
  const before = 'b'.repeat(40);
  const path = 'Tools/Scenarios/preview_test.json';
  const adapter = legacyFilmTransport({
    enqueue: async job => {
      assert.deepEqual(job, { kind: 'film', sha, before, scenarioPath: path, who: 'fixture' });
      return { id: 'one', state: 'pending' };
    },
    lookup: async id => ({
      id, state: 'done', artifact: id === 'one' ? 'review-123' : 'C:/private/film.mp4',
    }),
  }, new Map([['demo', path]]), 'fixture');
  assert.deepEqual(await adapter.submit({ scenario: 'demo', revision: sha, baseRevision: before }),
    { id: 'one', state: 'queued' });
  assert.deepEqual(await adapter.status('one'), { id: 'one', state: 'ready', artifact: 'review-123' });
  assert.equal((await adapter.status('other')).state, 'failed');
  await assert.rejects(adapter.submit({ scenario: 'missing', revision: sha, baseRevision: before }));
  await assert.rejects(adapter.submit({ scenario: 'demo', revision: sha }));
});
