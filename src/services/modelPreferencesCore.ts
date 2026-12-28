import type { AppSettings } from '../types';

export const withFeatureModel = (
  settings: AppSettings,
  role: keyof AppSettings['modelPreferences'],
  mode: 'text' | 'live',
  modelId: string
): AppSettings => ({
  ...settings,
  ...(role === 'summary' && mode === 'text' ? { summaryModelManual: true } : {}),
  modelPreferences: {
    ...settings.modelPreferences,
    [role]: { ...settings.modelPreferences[role], [mode]: modelId },
  },
});

/*
 * The default model also seeds Daily Summary until the user picks a summary
 * model explicitly. Live voice always follows the default live model.
 */
export const withDefaultModel = (
  settings: AppSettings,
  mode: 'text' | 'live',
  modelId: string
): AppSettings => {
  const summaryFollowsDefault = mode === 'text' && !settings.summaryModelManual;
  return {
    ...settings,
    modelPreferences: {
      ...settings.modelPreferences,
      global: { ...settings.modelPreferences.global, [mode]: modelId },
      summary: summaryFollowsDefault
        ? { ...settings.modelPreferences.summary, text: modelId }
        : settings.modelPreferences.summary,
      liveVoice: {
        ...settings.modelPreferences.liveVoice,
        live: mode === 'live' ? modelId : settings.modelPreferences.liveVoice.live,
      },
    },
  };
};
