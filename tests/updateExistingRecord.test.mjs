import assert from 'node:assert/strict';
import test from 'node:test';
import { updateExistingRecord } from '../src/services/updateExistingRecord.ts';
import { createLatestAsyncQueue } from '../src/services/latestAsyncQueue.ts';

test('does not write a record that was deleted before autosave', () => {
  let current = null;
  const writes = [];

  const result = updateExistingRecord(
    () => current,
    (record) => ({ ...record, content: 'edited' }),
    (record) => writes.push(record)
  );

  assert.equal(result, null);
  assert.deepEqual(writes, []);
});

test('updates and writes an existing record', () => {
  const current = { id: 'doc-1', content: 'original' };
  const writes = [];

  const result = updateExistingRecord(
    () => current,
    (record) => ({ ...record, content: 'edited' }),
    (record) => writes.push(record)
  );

  assert.deepEqual(result, { id: 'doc-1', content: 'edited' });
  assert.deepEqual(writes, [{ id: 'doc-1', content: 'edited' }]);
});

test('serializes async tasks and skips superseded queued work', async () => {
  const queue = createLatestAsyncQueue();
  const events = [];
  let releaseFirst;
  let signalFirstStarted;
  const firstStarted = new Promise((resolve) => {
    signalFirstStarted = resolve;
  });

  const first = queue(async (isCurrent) => {
    events.push('first-start');
    signalFirstStarted();
    await new Promise((resolve) => {
      releaseFirst = resolve;
    });
    if (isCurrent()) events.push('first-end');
  });
  await firstStarted;

  const superseded = queue(async () => events.push('superseded'));
  const latest = queue(async () => events.push('latest'));
  releaseFirst();

  await Promise.all([first, superseded, latest]);
  assert.deepEqual(events, ['first-start', 'latest']);
});
