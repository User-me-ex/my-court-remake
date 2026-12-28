import type {
  DailyActivityInput,
  DailyActivityStore,
  DailySession,
  DailySummaryInput,
  DailySummaryRecord,
} from '../types';
import { getValue, setValue } from './sqliteService';
import {
  DAILY_ACTIVITY_CHANGED_EVENT,
  DAILY_ACTIVITY_STORAGE_KEY,
  DAILY_SUMMARY_CHANGED_EVENT,
  appendDailyActivities,
  appendDailyActivity,
  buildDailySummaryInput,
  createEmptyDailyActivityStore,
  deleteSummaryFromStore,
  getSessionFromStore,
  getSummaryFromStore,
  listSessionsFromStore,
  localDayKey,
  markDailyStoreBackfilled,
  normalizeDailyActivityStore,
  upsertDailySummary,
} from './dailyActivityCore';

export interface DailyActivitySnapshot {
  day: string;
  session: DailySession | null;
  parts: string[];
  text: string;
  entryCount: number;
  historyCount: number;
  noteCount: number;
  documentCount: number;
}

const emit = (eventName: string): void => {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(eventName));
};

const readStore = (): DailyActivityStore => normalizeDailyActivityStore(getValue<unknown>(DAILY_ACTIVITY_STORAGE_KEY));

const writeStore = (store: DailyActivityStore, eventName: string): boolean => {
  if (!setValue(DAILY_ACTIVITY_STORAGE_KEY, store)) return false;
  emit(eventName);
  return true;
};

const snapshotForDay = (store: DailyActivityStore, day: string): DailyActivitySnapshot => {
  const session = getSessionFromStore(store, day);
  const entries = session?.entries || [];
  const input = buildDailySummaryInput(session);
  return {
    day,
    session,
    parts: input ? [input] : [],
    text: input || `There is no saved activity for ${day} to summarise.`,
    entryCount: entries.length,
    historyCount: entries.filter((entry) => entry.kind === 'chat' || entry.kind === 'live').length,
    noteCount: entries.filter((entry) => entry.kind === 'note').length,
    documentCount: entries.filter((entry) => entry.kind === 'page' || entry.kind === 'upload').length,
  };
};

export const dailyActivityService = {
  getStore(): DailyActivityStore {
    return readStore();
  },

  getSessions(): DailySession[] {
    return listSessionsFromStore(readStore());
  },

  getSession(day: string): DailySession | null {
    return getSessionFromStore(readStore(), day);
  },

  getSummary(day: string): DailySummaryRecord | null {
    return getSummaryFromStore(readStore(), day);
  },

  getSummaries(): DailySummaryRecord[] {
    return readStore().summaries;
  },

  isBackfilled(): boolean {
    return readStore().backfilled;
  },

  markBackfilled(): void {
    const store = readStore();
    if (store.backfilled) return;
    setValue(DAILY_ACTIVITY_STORAGE_KEY, markDailyStoreBackfilled(store));
  },

  backfillActivities(inputs: DailyActivityInput[]): void {
    const store = readStore();
    if (store.backfilled) return;
    const seeded =
      Object.keys(store.sessions).length > 0 ? store : appendDailyActivities(store, inputs);
    writeStore(markDailyStoreBackfilled(seeded), DAILY_ACTIVITY_CHANGED_EVENT);
  },

  resetForRestore(): void {
    setValue(DAILY_ACTIVITY_STORAGE_KEY, createEmptyDailyActivityStore());
  },

  recordActivity(input: DailyActivityInput): void {
    const store = readStore();
    const next = appendDailyActivity(store, input);
    if (next === store) return;
    writeStore(next, DAILY_ACTIVITY_CHANGED_EVENT);
  },

  recordActivities(inputs: DailyActivityInput[]): void {
    if (inputs.length === 0) return;
    const store = readStore();
    const next = appendDailyActivities(store, inputs);
    if (next === store) return;
    writeStore(next, DAILY_ACTIVITY_CHANGED_EVENT);
  },

  saveSummary(input: DailySummaryInput): DailySummaryRecord | null {
    const store = readStore();
    const next = upsertDailySummary(store, input);
    if (next === store) return null;
    if (!writeStore(next, DAILY_SUMMARY_CHANGED_EVENT)) return null;
    return getSummaryFromStore(next, input.day);
  },

  deleteSummary(day: string): boolean {
    const store = readStore();
    const next = deleteSummaryFromStore(store, day);
    if (next === store) return false;
    return writeStore(next, DAILY_SUMMARY_CHANGED_EVENT);
  },

  getSummaryInput(day: string = localDayKey()): string {
    return buildDailySummaryInput(getSessionFromStore(readStore(), day));
  },

  getSnapshot(day: string = localDayKey()): DailyActivitySnapshot {
    return snapshotForDay(readStore(), day);
  },
};
