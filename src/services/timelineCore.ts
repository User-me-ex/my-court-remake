/**
 * Local timeline extraction. It finds dates in text and keeps the sentence
 * around each date. It does not use AI and it does not change the source text.
 */

export interface TimelineSource {
  name: string;
  text: string;
}

export interface TimelineEntry {
  /** ISO date: YYYY-MM-DD. */
  date: string;
  dateLabel: string;
  event: string;
  source: string;
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

const MONTH_PATTERN = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';

const DATE_PATTERNS: RegExp[] = [
  /* ISO: 2024-05-01 */
  /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g,
  /* Numeric: 01/05/2024, 1-5-2024, 1.5.2024 */
  /\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/g,
  /* Month name first: May 1, 2024 / 1st May 2024 */
  new RegExp(`\\b(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'gi'),
  /* Day first: 1 May 2024 */
  new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_PATTERN})\\.?,?\\s+(\\d{4})\\b`, 'gi'),
];

const monthIndex = (name: string): number => {
  const key = name.toLowerCase().slice(0, 3);
  return MONTHS.findIndex((month) => month.slice(0, 3) === key);
};

const pad = (value: number): string => String(value).padStart(2, '0');

const toIso = (year: number, month: number, day: number): string | null => {
  if (year < 1000 || year > 3000 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
};

export const timelineDateLabel = (iso: string): string => {
  const [year, month, day] = iso.split('-').map((part) => Number(part));
  if (!year || !month || !day) return iso;
  const monthName = MONTHS[month - 1] || '';
  return `${day} ${monthName.slice(0, 1).toUpperCase()}${monthName.slice(1)} ${year}`;
};

interface FoundDate {
  start: number;
  end: number;
  iso: string;
}

const findDates = (text: string): FoundDate[] => {
  const found: FoundDate[] = [];
  const add = (start: number, end: number, iso: string | null) => {
    if (!iso) return;
    if (found.some((item) => start < item.end && end > item.start)) return;
    found.push({ start, end, iso });
  };

  let match: RegExpExecArray | null;
  const iso = DATE_PATTERNS[0];
  iso.lastIndex = 0;
  while ((match = iso.exec(text)) !== null) {
    add(match.index, match.index + match[0].length, toIso(Number(match[1]), Number(match[2]), Number(match[3])));
  }

  const numeric = DATE_PATTERNS[1];
  numeric.lastIndex = 0;
  while ((match = numeric.exec(text)) !== null) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = Number(match[3]);
    /* First number over 12: it is the day. Second number over 12: the first is the month (US style). Otherwise use day/month. */
    const day = first > 12 && second <= 12 ? first : second > 12 ? second : first;
    const month = first > 12 && second <= 12 ? second : second > 12 ? first : second;
    add(match.index, match.index + match[0].length, toIso(year, month, day));
  }

  const monthFirst = DATE_PATTERNS[2];
  monthFirst.lastIndex = 0;
  while ((match = monthFirst.exec(text)) !== null) {
    add(match.index, match.index + match[0].length, toIso(Number(match[3]), monthIndex(match[1]) + 1, Number(match[2])));
  }

  const dayFirst = DATE_PATTERNS[3];
  dayFirst.lastIndex = 0;
  while ((match = dayFirst.exec(text)) !== null) {
    add(match.index, match.index + match[0].length, toIso(Number(match[3]), monthIndex(match[2]) + 1, Number(match[1])));
  }

  return found.sort((a, b) => a.start - b.start);
};

const sentenceAround = (text: string, start: number, end: number): string => {
  const before = text.slice(0, start);
  const after = text.slice(end);
  const leftBreak = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('. '), before.lastIndexOf('; '), before.lastIndexOf('! '), before.lastIndexOf('? '));
  const left = leftBreak < 0 ? 0 : leftBreak + (before[leftBreak] === '\n' ? 1 : 2);
  const candidates = [after.indexOf('\n'), after.indexOf('. '), after.indexOf('; '), after.indexOf('! '), after.indexOf('? ')].filter((index) => index >= 0);
  const right = candidates.length > 0 ? end + Math.min(...candidates) + 1 : text.length;
  const sentence = text.slice(left, right).replace(/\s+/g, ' ').trim();
  return sentence.length > 320 ? `${sentence.slice(0, 317)}…` : sentence;
};

export const extractTimeline = (sources: TimelineSource[], limit = 200): TimelineEntry[] => {
  const entries: TimelineEntry[] = [];
  const seen = new Set<string>();
  sources.forEach((source) => {
    const text = String(source.text ?? '');
    if (!text.trim()) return;
    findDates(text).forEach((date) => {
      const event = sentenceAround(text, date.start, date.end) || date.iso;
      const key = `${date.iso}|${source.name}|${event.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      entries.push({ date: date.iso, dateLabel: timelineDateLabel(date.iso), event, source: source.name });
    });
  });
  return entries
    .sort((a, b) => a.date.localeCompare(b.date) || a.source.localeCompare(b.source))
    .slice(0, Math.max(1, limit));
};

export const formatTimelineText = (entries: TimelineEntry[]): string => {
  if (entries.length === 0) {
    return 'No dates were found in the selected documents. Check that the text is readable and that dates are written in a common form such as 12 May 2024 or 2024-05-12.';
  }
  return entries
    .map((entry, index) => `${index + 1}. ${entry.dateLabel} — ${entry.event} [Source: ${entry.source}]`)
    .join('\n');
};
