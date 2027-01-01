/**
 * Local source checker. It does not prove that a quote or citation is real.
 * It finds quotations and citations in text, then marks the ones that have no
 * source link or "Source:" note near them. A person must still check every
 * item on an official source: a court website, an official gazette or a
 * statute database.
 */

export type SourceCheckKind = 'quote' | 'citation';

export interface SourceCheckItem {
  kind: SourceCheckKind;
  text: string;
  reason: string;
  /** True when a link or a "Source:" note sits near the item. */
  hasSource: boolean;
  officialSourceHint: string;
}

export interface SourceCheckResult {
  items: SourceCheckItem[];
  needsSourceCount: number;
  summary: string;
  disclaimer: string;
}

export const OFFICIAL_SOURCE_HINT =
  'Check it on an official source: the court website, the official gazette or a statute database. If you cannot find it there, do not use it.';

export const SOURCE_CHECK_DISCLAIMER =
  'The source checker only looks for quotes and citation patterns. It cannot prove that a source is real or correct. A person must check every quote, citation, case and law before use.';

const CITATION_PATTERNS: RegExp[] = [
  /* Neutral citations: [2020] UKSC 1, (2019) 45 SCC 12, [2021] EWCA Civ 12 */
  /\[\d{4}\]\s+[A-Z][A-Za-z.]*(?:\s+[A-Z][A-Za-z.]*)?\s+\d+\b/g,
  /\(\d{4}\)\s+\d+\s+[A-Z][A-Za-z.]*(?:\s+[A-Z][A-Za-z.]*)?\s+\d+\b/g,
  /* Year + court abbreviation + number: 2020 SCC 5, 2019 BCCA 12 */
  /\b(?:19|20)\d{2}\s+(?:UKSC|UKHL|UKPC|EWCA(?:\s+Civ|\s+Crim)?|EWHC|EWCOP|EWFC|SCC|SCR|BCCA|ONCA|FC|FCA|NSWCA|VSCA|QCA|NZSC|SGCA|AIR|WLR|All\s+ER|Cr\s?App\s?R)\s+\d+\b/g,
  /* US reporters: 123 F.3d 456, 410 U.S. 113, 123 S. Ct. 456, 45 Cal. 4th 12 */
  /\b\d{1,4}\s+(?:U\.\s?S\.|S\.\s?Ct\.|F\.\s?(?:2d|3d|4th)?|F\.\s?Supp\.?(?:\s?2d|\s?3d)?|Cal\.?\s?(?:2d|3d|4th|5th)?|N\.\s?Y\.?\s?(?:2d|3d)?|So\.?\s?(?:2d|3d)?|A\.?\s?(?:2d|3d)?|P\.?\s?(?:2d|3d)?|N\.\s?E\.?\s?(?:2d|3d)?|N\.\s?W\.?\s?(?:2d)?|S\.\s?W\.?\s?(?:2d|3d)?|B\.\s?R\.?)\s+\d+\b/g,
  /* Case names: Smith v Jones, Mata v. Avianca */
  /\b[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3}\s+v\.?\s+[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3}\b/g,
  /* Statutes: Section 12, s. 12, Art. 5, § 1983 */
  /\b(?:Section|Sec\.|§+|Art\.|Article)\s*\d+[A-Za-z0-9().-]*/g,
  /\b(?:s|ss)\.\s*\d+[A-Za-z]?(?:\(\d+\))?/g,
];

interface RawMatch {
  start: number;
  end: number;
  text: string;
  kind: SourceCheckKind;
}

const normalize = (value: string): string => value.replace(/\s+/g, ' ').trim();

const overlaps = (ranges: Array<{ start: number; end: number }>, start: number, end: number): boolean =>
  ranges.some((range) => start < range.end && end > range.start);

const hasSourceNearby = (text: string, start: number, end: number): boolean => {
  const from = Math.max(0, start - 240);
  const to = Math.min(text.length, end + 240);
  const window = text.slice(from, to);
  return /https?:\/\/\S+/i.test(window) || /\bsource\s*:/i.test(window);
};

const collectQuotes = (text: string): RawMatch[] => {
  const matches: RawMatch[] = [];
  const patterns = [/"([^"\n]{12,})"/g, /“([^”\n]{12,})”/g];
  patterns.forEach((pattern) => {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const inner = match[1].trim();
      if (inner.length < 12) continue;
      matches.push({ start: match.index, end: match.index + match[0].length, text: normalize(match[0]), kind: 'quote' });
    }
  });
  return matches;
};

const collectCitations = (text: string): RawMatch[] => {
  const matches: RawMatch[] = [];
  CITATION_PATTERNS.forEach((pattern) => {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const value = normalize(match[0]);
      if (!value) continue;
      matches.push({ start: match.index, end: match.index + match[0].length, text: value, kind: 'citation' });
    }
  });
  return matches;
};

export const checkSources = (input: string): SourceCheckResult => {
  const text = String(input ?? '');
  const raw = [...collectQuotes(text), ...collectCitations(text)].sort((a, b) => a.start - b.start || b.end - a.end);
  const ranges: Array<{ start: number; end: number }> = [];
  const seen = new Set<string>();
  const items: SourceCheckItem[] = [];

  raw.forEach((match) => {
    if (overlaps(ranges, match.start, match.end)) return;
    const key = `${match.kind}:${match.text.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    ranges.push({ start: match.start, end: match.end });
    const hasSource = hasSourceNearby(text, match.start, match.end);
    const label = match.kind === 'quote' ? 'Quotation' : 'Citation';
    items.push({
      kind: match.kind,
      text: match.text,
      hasSource,
      reason: hasSource
        ? `${label} has a nearby source. Confirm that the source is official and says the same words.`
        : `${label} has no source. Ask for the official source and check it before you use it.`,
      officialSourceHint: OFFICIAL_SOURCE_HINT,
    });
  });

  const needsSourceCount = items.filter((item) => !item.hasSource).length;
  const summary =
    items.length === 0
      ? 'No quotes or citations were found. Still check every fact, date and law against an official source.'
      : needsSourceCount > 0
        ? `${needsSourceCount} of ${items.length} quote(s) or citation(s) need an official source.`
        : `${items.length} quote(s) or citation(s) have a nearby source. Confirm each one on an official source.`;

  return { items, needsSourceCount, summary, disclaimer: SOURCE_CHECK_DISCLAIMER };
};

/** Plain text result for the assistant tool and the user. */
export const formatSourceCheck = (result: SourceCheckResult): string => {
  const lines: string[] = [result.summary];
  result.items.forEach((item, index) => {
    const label = item.kind === 'quote' ? 'Quotation' : 'Citation';
    lines.push(`${index + 1}. ${label}: "${item.text}"`);
    lines.push(`   ${item.reason}`);
  });
  if (result.items.length > 0) lines.push(OFFICIAL_SOURCE_HINT);
  lines.push(result.disclaimer);
  return lines.join('\n');
};
