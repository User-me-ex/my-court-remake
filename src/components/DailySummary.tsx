import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppSettings, DailySession, DailySummaryRecord } from '../types';
import { generateDailySummary, getModelForRole, getModelLabel } from '../services/geminiService';
import type { PendingSummary } from '../services/appEvents';
import { SUMMARY_READY_EVENT, consumePendingSummary } from '../services/appEvents';
import { dailyActivityService } from '../services/dailyActivityService';
import {
  DAILY_ACTIVITY_CHANGED_EVENT,
  DAILY_ACTIVITY_LABELS,
  DAILY_SUMMARY_CHANGED_EVENT,
  buildDailySummaryInput,
  formatActivityTime,
  formatDayLabel,
  formatDayShort,
  isLocalDayKey,
  isTodayDay,
  localDayKey,
} from '../services/dailyActivityCore';
import { ModelPicker, withFeatureModel } from './ModelPicker';
import { CheckIcon, CopyIcon, SearchIcon, SparklesIcon, TrashIcon, XIcon } from './Icons';
import { LinkifiedText } from './LinkifiedText';

interface DailySummaryProps {
  settings: AppSettings;
  onSaveSettings: (settings: AppSettings) => void;
}

const summaryPayloadFromEvent = (detail: unknown): PendingSummary | null => {
  if (typeof detail === 'string') return { text: detail };
  if (detail && typeof detail === 'object' && typeof (detail as { text?: unknown }).text === 'string') {
    const record = detail as { text: string; day?: unknown };
    return { text: record.text, ...(isLocalDayKey(record.day) ? { day: record.day } : {}) };
  }
  return null;
};

export const DailySummary: React.FC<DailySummaryProps> = ({ settings, onSaveSettings }) => {
  const initialDay = useMemo(() => localDayKey(), []);
  const [selectedDay, setSelectedDay] = useState(initialDay);
  const [sessions, setSessions] = useState<DailySession[]>(() => dailyActivityService.getSessions());
  const [savedSummary, setSavedSummary] = useState<DailySummaryRecord | null>(() => dailyActivityService.getSummary(initialDay));
  const [isLoadingDay, setIsLoadingDay] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'day' | 'all'>('day');
  const selectedDayRef = useRef(selectedDay);
  const copyTimerRef = useRef<number | null>(null);
  const isLoading = isLoadingDay === selectedDay;

  useEffect(() => {
    selectedDayRef.current = selectedDay;
  }, [selectedDay]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    []
  );

  const refresh = useCallback(() => {
    setSessions(dailyActivityService.getSessions());
    setSavedSummary(dailyActivityService.getSummary(selectedDayRef.current));
  }, []);

  const chooseDay = (day: string) => {
    selectedDayRef.current = day;
    setSelectedDay(day);
    setSavedSummary(dailyActivityService.getSummary(day));
    setCopied(false);
    setError(null);
    setQuery('');
  };

  /* The assistant can generate the summary and hand it to this screen. */
  useEffect(() => {
    const applySummary = (payload: PendingSummary | null) => {
      if (!payload || typeof payload.text !== 'string') return;
      const text = payload.text.trim();
      if (!text) return;
      const day = isLocalDayKey(payload.day) ? payload.day : localDayKey();
      const existing = dailyActivityService.getSummary(day);
      if (!existing || existing.text !== text) {
        dailyActivityService.saveSummary({
          day,
          text,
          modelId: getModelForRole('summary'),
          activityCount: dailyActivityService.getSession(day)?.entries.length ?? 0,
          generatedAt: Date.now(),
        });
      }
      selectedDayRef.current = day;
      setSelectedDay(day);
      setSavedSummary(dailyActivityService.getSummary(day));
      setError(null);
      setCopied(false);
    };

    applySummary(consumePendingSummary());

    const onSummaryReady = (event: Event) => {
      const stored = consumePendingSummary();
      const payload = stored || summaryPayloadFromEvent((event as CustomEvent<unknown>).detail);
      applySummary(payload);
    };
    const onActivity = () => refresh();
    const onSummaryChanged = () => refresh();
    const onData = () => refresh();

    window.addEventListener(SUMMARY_READY_EVENT, onSummaryReady);
    window.addEventListener(DAILY_ACTIVITY_CHANGED_EVENT, onActivity);
    window.addEventListener(DAILY_SUMMARY_CHANGED_EVENT, onSummaryChanged);
    window.addEventListener('mycourt-data-changed', onData);
    return () => {
      window.removeEventListener(SUMMARY_READY_EVENT, onSummaryReady);
      window.removeEventListener(DAILY_ACTIVITY_CHANGED_EVENT, onActivity);
      window.removeEventListener(DAILY_SUMMARY_CHANGED_EVENT, onSummaryChanged);
      window.removeEventListener('mycourt-data-changed', onData);
    };
  }, [refresh]);

  const today = localDayKey();
  const dayOptions = useMemo(() => {
    const days = sessions.map((session) => session.day);
    if (!days.includes(today)) days.push(today);
    return days.sort((a, b) => b.localeCompare(a));
  }, [sessions, today]);

  const selectedSession = useMemo(
    () => sessions.find((session) => session.day === selectedDay) || null,
    [sessions, selectedDay]
  );
  const summaryInput = useMemo(() => buildDailySummaryInput(selectedSession), [selectedSession]);
  const searchTerm = query.trim().toLowerCase();
  const visibleEntries = useMemo(() => {
    const entries = selectedSession?.entries || [];
    if (!searchTerm) return entries;
    return entries.filter((entry) =>
      `${DAILY_ACTIVITY_LABELS[entry.kind]} ${entry.title} ${entry.detail}`.toLowerCase().includes(searchTerm)
    );
  }, [selectedSession, searchTerm]);
  const allDayMatches = useMemo(() => {
    if (!searchTerm) return [];
    const rows: { day: string; entry: DailySession['entries'][number] }[] = [];
    sessions.forEach((session) => {
      session.entries.forEach((entry) => {
        const haystack = `${DAILY_ACTIVITY_LABELS[entry.kind]} ${entry.title} ${entry.detail}`.toLowerCase();
        if (haystack.includes(searchTerm)) rows.push({ day: session.day, entry });
      });
    });
    return rows.sort((a, b) => b.day.localeCompare(a.day) || b.entry.lastAt - a.entry.lastAt);
  }, [sessions, searchTerm]);
  const allDaysCount = useMemo(() => new Set(allDayMatches.map((row) => row.day)).size, [allDayMatches]);
  const hasAnyActivity = useMemo(() => sessions.some((session) => session.entries.length > 0), [sessions]);
  const searchingAllDays = scope === 'all' && Boolean(searchTerm);
  const stats = useMemo(() => {
    const entries = selectedSession?.entries || [];
    return {
      activities: entries.length,
      updates: entries.reduce((total, entry) => total + entry.count, 0),
      conversations: entries.filter((entry) => entry.kind === 'chat' || entry.kind === 'live').length,
      notes: entries.filter((entry) => entry.kind === 'note').length,
      documents: entries.filter((entry) => entry.kind === 'page' || entry.kind === 'upload').length,
    };
  }, [selectedSession]);

  const generate = async () => {
    if (!summaryInput) {
      setError('There is no saved activity for this day to summarise.');
      return;
    }
    const day = selectedDay;
    const input = summaryInput;
    setIsLoadingDay(day);
    setError(null);
    try {
      const text = (await generateDailySummary(input)).trim();
      if (!text) {
        if (selectedDayRef.current === day) setError('The summary came back empty.');
        return;
      }
      const saved = dailyActivityService.saveSummary({
        day,
        text,
        modelId: getModelForRole('summary'),
        activityCount: dailyActivityService.getSession(day)?.entries.length ?? 0,
        generatedAt: Date.now(),
      });
      if (!saved) {
        if (selectedDayRef.current === day) setError('Could not save the summary.');
        return;
      }
      if (selectedDayRef.current === day) setSavedSummary(saved);
    } catch (e) {
      if (selectedDayRef.current === day) setError((e as Error)?.message || 'Could not generate the summary.');
    } finally {
      setIsLoadingDay((current) => (current === day ? null : current));
    }
  };

  const copy = async () => {
    if (!savedSummary) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(savedSummary.text);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1400);
    } catch {
      setError('Could not copy the summary to the clipboard.');
    }
  };

  const deleteSavedSummary = () => {
    if (!savedSummary) return;
    const day = savedSummary.day;
    if (!window.confirm(`Delete the saved summary for ${formatDayLabel(day)}? The recorded activity stays saved.`)) return;
    dailyActivityService.deleteSummary(day);
    if (selectedDayRef.current === day) setSavedSummary(null);
    setCopied(false);
  };

  return (
    <div className="p-4 lg:p-6 space-y-3">
      <section className="rounded-3xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 p-4 lg:p-5">
        <div className="flex items-center gap-2">
          <SparklesIcon className="w-4 h-4 text-primary-600" />
          <h2 className="font-display text-lg font-bold">Daily sessions</h2>
        </div>
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          Your activity is saved by day with the time it happened: chats, notes, page documents, uploads and live AI.
        </p>

        <div className="mt-3 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Activity days">
          {dayOptions.map((day) => {
            const count = sessions.find((session) => session.day === day)?.entries.length ?? 0;
            const active = day === selectedDay;
            return (
              <button
                key={day}
                type="button"
                aria-pressed={active}
                onClick={() => chooseDay(day)}
                className={`shrink-0 rounded-xl border px-3 py-1.5 text-left transition ${
                  active
                    ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300'
                    : 'border-gray-200 bg-gray-50 text-gray-600 hover:border-primary-300 dark:border-slate-700 dark:bg-slate-900 dark:text-gray-300'
                }`}
              >
                <span className="block text-xs font-bold">{isTodayDay(day) ? 'Today' : formatDayShort(day)}</span>
                <span className="block text-[10px] opacity-75">
                  {count} {count === 1 ? 'activity' : 'activities'}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="flex items-baseline gap-1.5 rounded-xl bg-gray-50 px-3 py-1.5 dark:bg-slate-900">
            <span className="text-lg font-black leading-none">{stats.activities}</span>
            <span className="text-[10px] font-semibold uppercase text-gray-500">Activities</span>
            {stats.updates > stats.activities && (
              <span className="text-[10px] text-gray-400">· {stats.updates} saves</span>
            )}
          </div>
          <div className="flex items-baseline gap-1.5 rounded-xl bg-gray-50 px-3 py-1.5 dark:bg-slate-900">
            <span className="text-lg font-black leading-none">{stats.conversations}</span>
            <span className="text-[10px] font-semibold uppercase text-gray-500">Conversations</span>
          </div>
          <div className="flex items-baseline gap-1.5 rounded-xl bg-gray-50 px-3 py-1.5 dark:bg-slate-900">
            <span className="text-lg font-black leading-none">{stats.notes}</span>
            <span className="text-[10px] font-semibold uppercase text-gray-500">Notes</span>
          </div>
          <div className="flex items-baseline gap-1.5 rounded-xl bg-gray-50 px-3 py-1.5 dark:bg-slate-900">
            <span className="text-lg font-black leading-none">{stats.documents}</span>
            <span className="text-[10px] font-semibold uppercase text-gray-500">Documents</span>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 text-xs font-semibold text-gray-500 dark:text-gray-400">Summary model</span>
            <ModelPicker
              mode="text"
              selectedValue={settings.modelPreferences.summary.text}
              onSelect={(modelId) => onSaveSettings(withFeatureModel(settings, 'summary', 'text', modelId))}
              ariaLabel="Daily summary model"
              className="w-52 max-w-full"
            />
          </div>
          <button
            onClick={() => void generate()}
            disabled={isLoading || !summaryInput}
            className="inline-flex items-center gap-2 rounded-xl bg-primary-600 px-4 py-2 text-sm font-bold text-white hover:bg-primary-700 disabled:opacity-50"
          >
            <SparklesIcon className="w-4 h-4" />
            {isLoading ? 'Generating…' : savedSummary ? 'Regenerate summary' : 'Generate summary'}
          </button>
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
      </section>

      <section className="rounded-3xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 p-4 lg:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-display font-bold">
            Activity · {searchingAllDays ? 'all days' : formatDayLabel(selectedDay)}
          </h3>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {searchingAllDays
              ? `${allDayMatches.length} ${allDayMatches.length === 1 ? 'match' : 'matches'} in ${allDaysCount} ${allDaysCount === 1 ? 'day' : 'days'}`
              : stats.activities === 0
                ? 'Nothing saved yet'
                : searchTerm
                  ? `${visibleEntries.length} of ${stats.activities} ${stats.activities === 1 ? 'activity' : 'activities'}`
                  : `${stats.activities} ${stats.activities === 1 ? 'activity' : 'activities'} saved`}
          </span>
        </div>
        {hasAnyActivity && (
          <div className="mt-3 space-y-2">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={scope === 'all' ? 'Search every saved day' : 'Search this day by title, text or type'}
                aria-label="Search activity"
                className="w-full rounded-xl border border-gray-200 bg-gray-50 py-2 pl-9 pr-9 text-sm text-gray-800 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-primary-500 dark:border-slate-800 dark:bg-slate-900 dark:text-gray-100"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear activity search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-slate-800"
                >
                  <XIcon className="h-4 w-4" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
              <span>Search in</span>
              <button
                type="button"
                aria-pressed={scope === 'day'}
                onClick={() => setScope('day')}
                className={`rounded-lg px-2 py-1 ${scope === 'day' ? 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300' : 'hover:bg-gray-100 dark:hover:bg-slate-800'}`}
              >
                This day
              </button>
              <button
                type="button"
                aria-pressed={scope === 'all'}
                onClick={() => setScope('all')}
                className={`rounded-lg px-2 py-1 ${scope === 'all' ? 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300' : 'hover:bg-gray-100 dark:hover:bg-slate-800'}`}
              >
                All days
              </button>
            </div>
          </div>
        )}
        {searchingAllDays ? (
          allDayMatches.length === 0 ? (
            <p className="mt-4 rounded-2xl bg-gray-50 p-4 text-sm text-gray-500 dark:bg-slate-900 dark:text-gray-400">
              No activity in any saved day matches “{query.trim()}”.
            </p>
          ) : (
            <ol className="mt-3 max-h-[60vh] space-y-2 overflow-y-auto pr-1">
              {allDayMatches.map(({ day, entry }) => (
                <li key={`${day}-${entry.id}`} className="rounded-xl border border-gray-200 bg-gray-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-900/60">
                  <div className="flex items-start gap-2.5">
                    <span aria-hidden="true" className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary-500" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary-700 dark:bg-primary-900/30 dark:text-primary-300">
                          {DAILY_ACTIVITY_LABELS[entry.kind]}
                        </span>
                        <p className="min-w-0 break-words text-sm font-bold">{entry.title}</p>
                        <button
                          type="button"
                          onClick={() => {
                            setScope('day');
                            setQuery('');
                            chooseDay(day);
                          }}
                          className="ml-auto shrink-0 rounded-lg border border-gray-200 px-2 py-0.5 text-[10px] font-semibold text-gray-600 hover:bg-gray-100 dark:border-slate-700 dark:text-gray-300 dark:hover:bg-slate-800"
                        >
                          {isTodayDay(day) ? 'Today' : formatDayShort(day)} · open day
                        </button>
                      </div>
                      {entry.detail && (
                        <p className="mt-1 break-words text-xs text-gray-600 dark:text-gray-300">{entry.detail}</p>
                      )}
                      <p className="mt-1 text-[10px] text-gray-500 dark:text-gray-400">
                        {formatDayLabel(day)} · last saved at {formatActivityTime(entry.lastAt)}
                      </p>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )
        ) : selectedSession && selectedSession.entries.length > 0 ? (
          visibleEntries.length === 0 ? (
            <p className="mt-4 rounded-2xl bg-gray-50 p-4 text-sm text-gray-500 dark:bg-slate-900 dark:text-gray-400">
              No activity on this day matches “{query.trim()}”.{' '}
              <button type="button" onClick={() => setScope('all')} className="font-semibold text-primary-600 hover:underline dark:text-primary-400">
                Search all days
              </button>
              .
            </p>
          ) : (
          <ol className="mt-4 max-h-[60vh] space-y-3 overflow-y-auto pr-1">
            {visibleEntries.map((entry) => (
              <li key={entry.id} className="rounded-xl border border-gray-200 bg-gray-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-900/60">
                <div className="flex items-start gap-2.5">
                  <span aria-hidden="true" className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary-500" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary-700 dark:bg-primary-900/30 dark:text-primary-300">
                        {DAILY_ACTIVITY_LABELS[entry.kind]}
                      </span>
                      <p className="min-w-0 break-words text-sm font-bold">{entry.title}</p>
                    </div>
                    {entry.detail && (
                      <p className="mt-1 break-words text-xs text-gray-600 dark:text-gray-300">{entry.detail}</p>
                    )}
                    <p className="mt-1 text-[10px] text-gray-500 dark:text-gray-400">
                      Last saved at {formatActivityTime(entry.lastAt)}
                      {entry.count > 1
                        ? ` · first at ${formatActivityTime(entry.firstAt)} · ${entry.count} updates`
                        : ''}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ol>
          )
        ) : (
          <p className="mt-4 rounded-2xl bg-gray-50 p-4 text-sm text-gray-500 dark:bg-slate-900 dark:text-gray-400">
            No activity has been saved for this day yet.
          </p>
        )}
      </section>

      {savedSummary && (
        <section className="rounded-3xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 p-4 lg:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div>
              <h3 className="font-display text-sm font-bold">Saved summary · {formatDayShort(savedSummary.day)}</h3>
              <p className="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                Saved at {formatActivityTime(savedSummary.generatedAt)} · {getModelLabel(savedSummary.modelId)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void copy()}
                className="inline-flex items-center gap-1 rounded-lg border border-gray-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold"
              >
                {copied ? <CheckIcon className="w-3.5 h-3.5" /> : <CopyIcon className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={deleteSavedSummary}
                aria-label={`Delete saved summary for ${formatDayLabel(savedSummary.day)}`}
                className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:hover:bg-red-950/30"
              >
                <TrashIcon className="w-3.5 h-3.5" />
                Delete
              </button>
            </div>
          </div>
          <div className="max-h-32 overflow-y-auto text-xs whitespace-pre-wrap text-gray-800 dark:text-gray-200">
            <LinkifiedText text={savedSummary.text} />
          </div>
        </section>
      )}
    </div>
  );
};
