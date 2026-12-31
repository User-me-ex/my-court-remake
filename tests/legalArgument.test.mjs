import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLegalArgumentInstruction } from '../src/services/legalArgumentCore.ts';
import { normalizeWitnessSide, witnessSideLabel } from '../src/services/witnessCore.ts';

test('lawyer mode argues for one side that the user names', () => {
  const text = buildLegalArgumentInstruction();
  assert.match(text, /one side only/);
  assert.match(text, /side the user names/);
  assert.match(text, /If the user has not said which side, ask one short question/);
  assert.match(text, /Do not give a neutral answer for both sides/);
  assert.doesNotMatch(text, /argue both sides/i);
});

test('lawyer mode reads documents, pictures and witnesses before it argues', () => {
  const text = buildLegalArgumentInstruction();
  assert.match(text, /listUploadedDocuments/);
  assert.match(text, /listEvidence/);
  assert.match(text, /listWitnesses/);
  assert.match(text, /Never invent a fact/);
  assert.match(text, /Never write or change the words of a witness statement/);
  assert.match(text, /This is not legal advice/);
});

test('witness side words map to the three sides', () => {
  assert.equal(normalizeWitnessSide('My side'), 'my side');
  assert.equal(normalizeWitnessSide('opposing party'), 'other side');
  assert.equal(normalizeWitnessSide('client witness'), 'my side');
  assert.equal(normalizeWitnessSide(''), 'not sure');
  assert.equal(witnessSideLabel('not sure'), 'side not sure');
});
