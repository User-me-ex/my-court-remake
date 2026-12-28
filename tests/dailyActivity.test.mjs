import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DAILY_ACTIVITY_STORAGE_KEY,
  appendDailyActivity,
  appendDailyActivities,
  buildDailySummaryInput,
  createEmptyDailyActivityStore,
  deleteSummaryFromStore,
  formatActivityTime,
  formatDayLabel,
  localDayKey,
  markDailyStoreBackfilled,
  normalizeDailyActivityStore,
  upsertDailySummary,
} from '../src/services/dailyActivityCore.ts';

const at = (year, month, day, hour, minute) => new Date(year, month - 1, day, hour, minute, 0, 0).getTime();

test('builds local day keys at day boundaries', () => {
  assert.equal(localDayKey(new Date(2026, 11, 25, 23, 59)), '2026-12-25');
  assert.equal(localDayKey(new Date(2026, 11, 26, 0, 1)), '2026-12-26');
  assert.equal(localDayKey(new Date(2026, 0, 2, 8, 0)), '2026-01-02');
  assert.equal(DAILY_ACTIVITY_STORAGE_KEY, 'daily_activity');
});

test('coalesces repeat saves per target and groups entries by local day', () => {
  const morning = at(2026, 12, 25, 9, 5);
  const noon = at(2026, 12, 25, 12, 30);
  const nextDay = at(2026, 12, 26, 8, 0);
  let store = createEmptyDailyActivityStore();

  store = appendDailyActivity(store, {
    kind: 'note',
    targetId: 'note-1',
    title: 'Hearing checklist',
    detail: 'Draft',
    timestamp: morning,
  });
  store = appendDailyActivity(store, {
    kind: 'note',
    targetId: 'note-1',
    title: 'Hearing checklist updated',
    detail: 'Added evidence',
    timestamp: noon,
  });
  store = appendDailyActivity(store, {
    kind: 'page',
    targetId: 'page-1',
    title: 'Opening statement',
    timestamp: at(2026, 12, 25, 10, 0),
  });
  store = appendDailyActivity(store, {
    kind: 'note',
    targetId: 'note-1',
    title: 'Hearing checklist',
    timestamp: nextDay,
  });

  const day1 = store.sessions['2026-12-25'];
  assert.equal(day1.entries.length, 2);
  assert.equal(day1.entries[0].title, 'Hearing checklist updated');
  assert.equal(day1.entries[0].detail, 'Added evidence');
  assert.equal(day1.entries[0].firstAt, morning);
  assert.equal(day1.entries[0].lastAt, noon);
  assert.equal(day1.entries[0].count, 2);
  assert.equal(day1.entries[1].id, 'page:page-1');

  const day2 = store.sessions['2026-12-26'];
  assert.equal(day2.entries.length, 1);
  assert.equal(day2.entries[0].firstAt, nextDay);
  assert.equal(day2.entries[0].count, 1);
});

test('keeps summary input chronological and includes dates, times and update counts', () => {
  const store = appendDailyActivities(createEmptyDailyActivityStore(), [
    {
      kind: 'chat',
      targetId: 'chat_1',
      title: 'Cross examination',
      detail: 'Latest message',
      timestamp: at(2026, 12, 25, 14, 15),
    },
    {
      kind: 'note',
      targetId: 'note-1',
      title: 'Facts',
      timestamp: at(2026, 12, 25, 9, 5),
    },
    {
      kind: 'note',
      targetId: 'note-1',
      title: 'Facts',
      detail: 'Added paragraph',
      timestamp: at(2026, 12, 25, 9, 45),
    },
  ]);

  const input = buildDailySummaryInput(store.sessions['2026-12-25']);
  assert.match(input, /Friday, Dec 25, 2026/);
  assert.match(input, /09:45 Note: Facts - Added paragraph \(2 updates; first at 09:05\)/);
  assert.ok(input.indexOf('09:45') < input.indexOf('14:15'));
  assert.equal(formatActivityTime(at(2026, 1, 2, 7, 8)), '07:08');
  assert.equal(formatDayLabel('2026-12-25'), 'Friday, Dec 25, 2026');
});

test('normalizes malformed persistent data and merges duplicate entries', () => {
  const store = normalizeDailyActivityStore({
    backfilled: true,
    sessions: {
      '2026-12-25': {
        entries: [
          { id: 'legacy-id', kind: 'chat', targetId: 'c1', title: 'One', firstAt: 100, lastAt: 200, count: 2 },
          { id: 'chat:c1', kind: 'chat', targetId: 'c1', title: 'Two', detail: 'Latest', firstAt: 150, lastAt: 300, count: 1 },
          { id: 'bad', kind: 'unknown', targetId: 'x' },
          null,
        ],
      },
      'not-a-day': { entries: [{ kind: 'chat', targetId: 'x' }] },
      '2026-02-31': { entries: [{ kind: 'chat', targetId: 'x' }] },
    },
    summaries: [
      { day: '2026-12-25', text: 'Older', modelId: 'a', generatedAt: 100, activityCount: 1 },
      { day: '2026-12-25', text: 'Newer', modelId: 'b', generatedAt: 200, activityCount: 2 },
      { day: 'bad', text: 'Ignore' },
      { day: '2026-12-24', text: '   ' },
    ],
  });

  assert.equal(store.backfilled, true);
  assert.deepEqual(Object.keys(store.sessions), ['2026-12-25']);
  assert.equal(store.sessions['2026-12-25'].entries.length, 1);
  const entry = store.sessions['2026-12-25'].entries[0];
  assert.equal(entry.id, 'chat:c1');
  assert.equal(entry.firstAt, 100);
  assert.equal(entry.lastAt, 300);
  assert.equal(entry.count, 2);
  assert.equal(entry.title, 'Two');
  assert.equal(entry.detail, 'Latest');
  assert.equal(store.summaries.length, 1);
  assert.equal(store.summaries[0].text, 'Newer');
  assert.equal(store.summaries[0].modelId, 'b');

  const empty = normalizeDailyActivityStore('broken');
  assert.deepEqual(empty, createEmptyDailyActivityStore());
  assert.equal(markDailyStoreBackfilled(empty).backfilled, true);
});

test('replaces a saved summary for the same day and keeps other days', () => {
  let store = upsertDailySummary(createEmptyDailyActivityStore(), {
    day: '2026-12-24',
    text: 'Christmas Eve summary',
    modelId: 'model-a',
    activityCount: 2,
    generatedAt: 100,
  });
  store = upsertDailySummary(store, {
    day: '2026-12-25',
    text: 'First version',
    modelId: 'model-a',
    activityCount: 3,
    generatedAt: 200,
  });
  store = upsertDailySummary(store, {
    day: '2026-12-25',
    text: 'Second version',
    modelId: 'model-b',
    activityCount: 4,
    generatedAt: 300,
  });

  assert.equal(store.summaries.length, 2);
  assert.equal(store.summaries[0].day, '2026-12-25');
  assert.equal(store.summaries[0].text, 'Second version');
  assert.equal(store.summaries[0].modelId, 'model-b');
  assert.equal(store.summaries[1].day, '2026-12-24');
  assert.equal(upsertDailySummary(store, { day: '2026-12-25', text: '  ', modelId: 'x', activityCount: 0 }).summaries.length, 2);
});

test('deletes one saved summary without touching other days', () => {
  const store = {
    ...createEmptyDailyActivityStore(),
    summaries: [
      { day: '2026-12-25', text: 'Today', modelId: 'a', generatedAt: 300, activityCount: 2 },
      { day: '2026-12-24', text: 'Yesterday', modelId: 'a', generatedAt: 200, activityCount: 1 },
    ],
  };
  const next = deleteSummaryFromStore(store, '2026-12-25');
  assert.deepEqual(next.summaries.map((item) => item.day), ['2026-12-24']);
  assert.equal(deleteSummaryFromStore(next, 'missing'), next);
});
