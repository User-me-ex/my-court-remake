import assert from 'node:assert/strict';
import test from 'node:test';
import { withDefaultModel, withFeatureModel } from '../src/services/modelPreferencesCore.ts';

const makeSettings = (overrides = {}) => ({
  summaryModelManual: false,
  modelPreferences: {
    global: { text: 'model-a', live: 'live-a' },
    notes: { text: 'model-a', live: 'live-a' },
    summary: { text: 'model-a', live: 'live-a' },
    liveVoice: { text: 'model-a', live: 'live-a' },
  },
  ...overrides,
});

test('explicit summary choice equal to the default stays manual across default changes', () => {
  let settings = withFeatureModel(makeSettings(), 'summary', 'text', 'model-a');
  assert.equal(settings.summaryModelManual, true);
  assert.equal(settings.modelPreferences.summary.text, 'model-a');

  settings = withDefaultModel(settings, 'text', 'model-c');
  assert.equal(settings.modelPreferences.global.text, 'model-c');
  assert.equal(settings.modelPreferences.summary.text, 'model-a');
});

test('summary follows default text model until a summary model is picked manually', () => {
  let settings = makeSettings();
  settings = withDefaultModel(settings, 'text', 'model-b');
  assert.equal(settings.modelPreferences.summary.text, 'model-b');

  settings = withDefaultModel(settings, 'live', 'live-b');
  assert.equal(settings.modelPreferences.global.live, 'live-b');
  assert.equal(settings.modelPreferences.liveVoice.live, 'live-b');
  assert.equal(settings.modelPreferences.summary.text, 'model-b');

  settings = withFeatureModel(settings, 'summary', 'text', 'model-b');
  assert.equal(settings.summaryModelManual, true);
  settings = withDefaultModel(settings, 'text', 'model-c');
  assert.equal(settings.modelPreferences.summary.text, 'model-b');
});

test('non-summary feature choices do not mark summary manual', () => {
  const settings = withFeatureModel(makeSettings(), 'notes', 'text', 'model-b');
  assert.equal(settings.summaryModelManual, false);
  assert.equal(settings.modelPreferences.notes.text, 'model-b');
  assert.equal(settings.modelPreferences.summary.text, 'model-a');
});

test('manual summary choice is preserved when default changes to its value then away', () => {
  let settings = withFeatureModel(makeSettings(), 'summary', 'text', 'model-b');
  settings = withDefaultModel(settings, 'text', 'model-b');
  assert.equal(settings.modelPreferences.summary.text, 'model-b');
  settings = withDefaultModel(settings, 'text', 'model-c');
  assert.equal(settings.modelPreferences.summary.text, 'model-b');
});
