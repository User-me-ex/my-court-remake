import type {
  DailyActivityEntry,
  DailyActivityInput,
  DailyActivityKind,
  DailyActivityStore,
  DailySession,
  DailySummaryInput,
  DailySummaryRecord,
} from '../types';

export const DAILY_ACTIVITY_STORAGE_KEY = 'daily_activity';
export const DAILY_ACTIVITY_CHANGED_EVENT = 'mycourt:daily-activity-changed';
export const DAILY_SUMMARY_CHANGED_EVENT = 'mycourt:daily-summary-changed';

const MAX_TITLE_LENGTH = 120;
const MAX_DETAIL_LENGTH = 240;

export const DAILY_ACTIVITY_KINDS: DailyActivityKind[] = ['chat', 'live', 'note', 'page', 'upload'];

export const DAILY_ACTIVITY_LABELS: Record<DailyActivityKind, string> = {
  chat: 'Chat',
  live: 'Live AI',
  note: 'Note',
  page: 'Page document',
  upload: 'Uploaded document',
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad2 = (value: number): string => String(value).padStart(2, '0');

const cleanText = (value: unknown, maxLength: number): string =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const validTimestamp = (value: unknown, fallback: number): number => {
  const timestamp = Number(value);
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : fallback;
};

const isActivityKind = (value: unknown): value is DailyActivityKind =>
  typeof value === 'string' && (DAILY_ACTIVITY_KINDS as string[]).includes(value);

export const parseLocalDay = (day: string): Date | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const parsed = new Date(year, month - 1, date);
  if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== date) return null;
  return parsed;
};

export const isLocalDayKey = (value: unknown): value is string => typeof value === 'string' && parseLocalDay(value) !== null;

export const localDayKey = (timestamp: number | Date = Date.now()): string => {
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  return `${safe.getFullYear()}-${pad2(safe.getMonth() + 1)}-${pad2(safe.getDate())}`;
};

export const formatActivityTime = (timestamp: number): string => {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '--:--';
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

export const formatDayLabel = (day: string): string => {
  const date = parseLocalDay(day);
  if (!date) return day;
  return `${WEEKDAYS[date.getDay()]}, ${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
};

export const formatDayShort = (day: string): string => {
  const date = parseLocalDay(day);
  if (!date) return day;
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
};

export const isTodayDay = (day: string): boolean => day === localDayKey();

export const createEmptyDailyActivityStore = (): DailyActivityStore => ({
  version: 1,
  backfilled: false,
  sessions: {},
  summaries: [],
});

const normalizeEntry = (raw: unknown, fallbackDay: string): DailyActivityEntry | null => {
  const record = asRecord(raw);
  if (!record || !isActivityKind(record.kind)) return null;
  const targetId = cleanText(record.targetId, 200);
  if (!targetId) return null;
  const fallbackTimestamp = parseLocalDay(fallbackDay)?.getTime() || Date.now();
  const lastAt = validTimestamp(record.lastAt, fallbackTimestamp);
  const firstAt = Math.min(lastAt, validTimestamp(record.firstAt, lastAt));
  const count = Math.max(1, Math.floor(Number(record.count) || 1));
  const title = cleanText(record.title, MAX_TITLE_LENGTH) || DAILY_ACTIVITY_LABELS[record.kind];
  const detail = cleanText(record.detail, MAX_DETAIL_LENGTH);
  return {
    id: `${record.kind}:${targetId}`,
    kind: record.kind,
    targetId,
    title,
    detail,
    firstAt,
    lastAt,
    count,
  };
};

const normalizeSession = (day: string, raw: unknown): DailySession | null => {
  if (!isLocalDayKey(day)) return null;
  const record = asRecord(raw);
  if (!record || !Array.isArray(record.entries)) return null;
  const byId = new Map<string, DailyActivityEntry>();
  record.entries.forEach((rawEntry) => {
    const entry = normalizeEntry(rawEntry, day);
    if (!entry) return;
    const existing = byId.get(entry.id);
    if (!existing) {
      byId.set(entry.id, entry);
      return;
    }
    byId.set(entry.id, {
      ...existing,
      title: entry.title || existing.title,
      detail: entry.detail || existing.detail,
      firstAt: Math.min(existing.firstAt, entry.firstAt),
      lastAt: Math.max(existing.lastAt, entry.lastAt),
      count: Math.max(existing.count, entry.count),
    });
  });
  const entries = [...byId.values()].sort((a, b) => b.lastAt - a.lastAt || b.firstAt - a.firstAt);
  if (entries.length === 0) return null;
  return { day, entries };
};

const normalizeSummary = (raw: unknown): DailySummaryRecord | null => {
  const record = asRecord(raw);
  if (!record || !isLocalDayKey(record.day)) return null;
  const text = String(record.text ?? '').trim();
  if (!text) return null;
  return {
    day: record.day,
    text,
    modelId: cleanText(record.modelId, 160) || 'default',
    generatedAt: validTimestamp(record.generatedAt, Date.now()),
    activityCount: Math.max(0, Math.floor(Number(record.activityCount) || 0)),
  };
};

export const normalizeDailyActivityStore = (raw: unknown): DailyActivityStore => {
  const empty = createEmptyDailyActivityStore();
  const record = asRecord(raw);
  if (!record) return empty;

  const sessions: Record<string, DailySession> = {};
  const rawSessions = asRecord(record.sessions);
  if (rawSessions) {
    Object.entries(rawSessions).forEach(([day, value]) => {
      const session = normalizeSession(day, value);
      if (session) sessions[day] = session;
    });
  }

  const summariesByDay = new Map<string, DailySummaryRecord>();
  if (Array.isArray(record.summaries)) {
    record.summaries.forEach((rawSummary) => {
      const summary = normalizeSummary(rawSummary);
      if (!summary) return;
      const existing = summariesByDay.get(summary.day);
      if (!existing || summary.generatedAt >= existing.generatedAt) summariesByDay.set(summary.day, summary);
    });
  }
  const summaries = [...summariesByDay.values()].sort((a, b) => b.generatedAt - a.generatedAt);

  return {
    version: 1,
    backfilled: record.backfilled === true,
    sessions,
    summaries,
  };
};

export const appendDailyActivity = (store: DailyActivityStore, input: DailyActivityInput): DailyActivityStore => {
  const rawTimestamp = Number(input.timestamp);
  const timestamp = Number.isFinite(rawTimestamp) && rawTimestamp > 0 ? rawTimestamp : Date.now();
  const day = localDayKey(timestamp);
  const targetId = cleanText(input.targetId, 200);
  if (!targetId) return store;
  const kind = isActivityKind(input.kind) ? input.kind : 'chat';
  const title = cleanText(input.title, MAX_TITLE_LENGTH) || DAILY_ACTIVITY_LABELS[kind];
  const detail = cleanText(input.detail, MAX_DETAIL_LENGTH);
  const id = `${kind}:${targetId}`;
  const existingEntries = store.sessions[day]?.entries || [];
  const previous = existingEntries.find((entry) => entry.id === id);
  const entry: DailyActivityEntry = previous
    ? {
        ...previous,
        title,
        detail,
        firstAt: Math.min(previous.firstAt, timestamp),
        lastAt: Math.max(previous.lastAt, timestamp),
        count: previous.count + 1,
      }
    : {
        id,
        kind,
        targetId,
        title,
        detail,
        firstAt: timestamp,
        lastAt: timestamp,
        count: 1,
      };
  const entries = (previous
    ? existingEntries.map((item) => (item.id === id ? entry : item))
    : [...existingEntries, entry]
  ).sort((a, b) => b.lastAt - a.lastAt || b.firstAt - a.firstAt);
  return {
    ...store,
    sessions: {
      ...store.sessions,
      [day]: { day, entries },
    },
  };
};

export const appendDailyActivities = (store: DailyActivityStore, inputs: DailyActivityInput[]): DailyActivityStore =>
  inputs.reduce((next, input) => appendDailyActivity(next, input), store);

export const upsertDailySummary = (store: DailyActivityStore, input: DailySummaryInput): DailyActivityStore => {
  if (!isLocalDayKey(input.day)) return store;
  const text = String(input.text ?? '').trim();
  if (!text) return store;
  const summary: DailySummaryRecord = {
    day: input.day,
    text,
    modelId: cleanText(input.modelId, 160) || 'default',
    generatedAt: validTimestamp(input.generatedAt, Date.now()),
    activityCount: Math.max(0, Math.floor(Number(input.activityCount) || 0)),
  };
  const summaries = [summary, ...store.summaries.filter((item) => item.day !== input.day)].sort(
    (a, b) => b.generatedAt - a.generatedAt
  );
  return { ...store, summaries };
};

export const markDailyStoreBackfilled = (store: DailyActivityStore): DailyActivityStore => ({
  ...store,
  backfilled: true,
});

export const deleteSummaryFromStore = (store: DailyActivityStore, day: string): DailyActivityStore => {
  const summaries = store.summaries.filter((summary) => summary.day !== day);
  if (summaries.length === store.summaries.length) return store;
  return { ...store, summaries };
};

export const getSessionFromStore = (store: DailyActivityStore, day: string): DailySession | null => store.sessions[day] || null;

export const getSummaryFromStore = (store: DailyActivityStore, day: string): DailySummaryRecord | null =>
  store.summaries.find((summary) => summary.day === day) || null;

export const listSessionsFromStore = (store: DailyActivityStore): DailySession[] =>
  Object.values(store.sessions).sort((a, b) => b.day.localeCompare(a.day));

export const buildDailySummaryInput = (session: DailySession | null): string => {
  if (!session || session.entries.length === 0) return '';
  const entries = [...session.entries].sort((a, b) => a.lastAt - b.lastAt || a.firstAt - b.firstAt);
  const lines = entries.map((entry) => {
    const updates = entry.count > 1 ? ` (${entry.count} updates; first at ${formatActivityTime(entry.firstAt)})` : '';
    const detail = entry.detail ? ` - ${entry.detail}` : '';
    return `- ${formatActivityTime(entry.lastAt)} ${DAILY_ACTIVITY_LABELS[entry.kind]}: ${entry.title}${detail}${updates}`;
  });
  return `Activities saved for ${formatDayLabel(session.day)} (${entries.length} activities, local time):\n${lines.join('\n')}`;
};
