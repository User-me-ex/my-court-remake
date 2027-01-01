import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_UI_FONT_PX, MAX_UI_FONT_PX, MIN_UI_FONT_PX, normalizeUiFontPx, uiFontBodyPx } from '../src/services/fontSizeCore.ts';
import { checkSources, OFFICIAL_SOURCE_HINT } from '../src/services/sourceCheckCore.ts';
import { extractTimeline, formatTimelineText, timelineDateLabel } from '../src/services/timelineCore.ts';
import { DOCUMENT_TEMPLATES, getDocumentTemplate } from '../src/services/documentTemplates.ts';
import { checkCaseInput, countCaseDocuments, matchCase } from '../src/services/caseCore.ts';

test('UI text size is a pixel value with limits and readable default', () => {
  assert.equal(DEFAULT_UI_FONT_PX, 18);
  assert.equal(normalizeUiFontPx(20), 20);
  assert.equal(normalizeUiFontPx('24'), 24);
  assert.equal(normalizeUiFontPx(5), MIN_UI_FONT_PX);
  assert.equal(normalizeUiFontPx(99), MAX_UI_FONT_PX);
  assert.equal(normalizeUiFontPx('not a number'), DEFAULT_UI_FONT_PX);
  assert.equal(normalizeUiFontPx(18.4), 18);
  assert.equal(uiFontBodyPx(18), 15.8);
  assert.equal(uiFontBodyPx(16), 14);
});

test('source checker flags quotes and citations that have no source', () => {
  const text =
    'The witness said "I saw the blue car hit the red car." The court in Smith v Jones applied [2020] UKSC 1 and Section 12 of the Act.';
  const result = checkSources(text);
  assert.ok(result.items.some((item) => item.kind === 'quote' && item.text.includes('I saw the blue car')));
  assert.ok(result.items.some((item) => item.kind === 'citation' && item.text.includes('[2020] UKSC 1')));
  assert.ok(result.items.some((item) => item.kind === 'citation' && item.text.includes('Section 12')));
  assert.ok(result.items.some((item) => item.kind === 'citation' && item.text.includes('Smith v Jones')));
  assert.equal(result.needsSourceCount, result.items.length);
  assert.match(result.disclaimer, /cannot prove/);
  assert.match(OFFICIAL_SOURCE_HINT, /court website/);
});

test('source checker accepts a nearby source and finds nothing in plain text', () => {
  const sourced = checkSources('The rule is in [2020] UKSC 1. Source: https://www.supremecourt.uk/cases/uksc-2020-0001.html');
  const item = sourced.items.find((entry) => entry.text.includes('[2020] UKSC 1'));
  assert.ok(item);
  assert.equal(item.hasSource, true);
  assert.equal(sourced.needsSourceCount, 0);

  const plain = checkSources('The hearing is listed for Tuesday morning in room 4.');
  assert.equal(plain.items.length, 0);
  assert.match(plain.summary, /No quotes or citations/);
});

test('timeline extraction finds common dates and sorts them with sources', () => {
  const entries = extractTimeline([
    {
      name: 'Document: statement.txt',
      text: 'On 3 May 2024 the car hit the wall. The letter arrived on 2024-05-01. Payment was due on 15/06/2024.',
    },
    {
      name: 'Witness: Ali',
      text: 'I saw the car on 2 May 2024 at 9 pm.',
    },
  ]);
  assert.deepEqual(
    entries.map((entry) => entry.date),
    ['2024-05-01', '2024-05-02', '2024-05-03', '2024-06-15']
  );
  assert.match(entries[0].event, /letter arrived/);
  assert.equal(entries[0].source, 'Document: statement.txt');
  const ali = entries.find((entry) => entry.source === 'Witness: Ali');
  assert.ok(ali);
  assert.match(ali.event, /car/);
  assert.equal(timelineDateLabel('2024-05-03'), '3 May 2024');
  assert.match(formatTimelineText(entries), /1\. 1 May 2024/);
  assert.match(formatTimelineText(entries), /\[Source: Witness: Ali\]/);
});

test('timeline extraction handles US-style numeric dates and skips invalid dates', () => {
  const entries = extractTimeline([{ name: 'Doc', text: 'Filed on 05/13/2024. Bad date 2024-02-31 and 99/99/2024.' }]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].date, '2024-05-13');
});

test('document templates are available for common drafts', () => {
  assert.ok(DOCUMENT_TEMPLATES.length >= 4);
  const demand = getDocumentTemplate('demand-letter');
  assert.ok(demand);
  assert.equal(demand.name, 'Demand letter');
  assert.match(demand.body, /\[Date\]/);
  assert.match(demand.body, /starting point/);
  assert.equal(getDocumentTemplate('simple agreement')?.id, 'simple-agreement');
  assert.equal(getDocumentTemplate('does not exist'), null);
});

test('case input and matching rules keep cases clean', () => {
  assert.equal(checkCaseInput('  ', 'note').ok, false);
  const good = checkCaseInput('  Rahim   v  Khan ', ' Contract dispute ');
  assert.equal(good.ok, true);
  assert.equal(good.name, 'Rahim v Khan');
  assert.equal(good.note, 'Contract dispute');

  const cases = [
    { id: 'case_1', name: 'Rahim v Khan', note: '', createdAt: 1, updatedAt: 1 },
    { id: 'case_2', name: 'State v Ali', note: 'Criminal', createdAt: 2, updatedAt: 2 },
  ];
  assert.equal(matchCase(cases, 'rahim')?.id, 'case_1');
  assert.equal(matchCase(cases, 'case_2')?.name, 'State v Ali');
  assert.equal(matchCase(cases, ''), null);
  assert.equal(
    countCaseDocuments('case_1', [{ caseId: 'case_1' }, { caseId: 'case_2' }, {}], [{ caseId: 'case_1' }]),
    2
  );
});
