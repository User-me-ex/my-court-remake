import type { AppSettings, AppView, Language, LockConfig } from '../types';
import { GEMINI_VOICES, LANGUAGES, LOCKABLE_VIEWS, SPEECH_RECOGNITION_LANGUAGES } from '../constants';
import { storageService } from './localStorageService';
import { getModelById, getModelState, getModelsFor } from './modelsService';
import { dailyActivityService } from './dailyActivityService';
import { localDayKey } from './dailyActivityCore';
import { getApiKeyList } from '../config';
import { MAX_UI_FONT_PX, MIN_UI_FONT_PX, normalizeUiFontPx } from './fontSizeCore';

export const APP_THEMES: AppSettings['theme'][] = ['system', 'light', 'dark', 'midnight', 'ocean', 'forest', 'sunset', 'rose', 'sepia'];
export const SETTINGS_TABS = ['appearance', 'ai', 'voice', 'security', 'data', 'about'] as const;

const VIEW_ALIASES: Record<string, AppView> = {
  home: 'home',
  'home screen': 'home',
  start: 'home',
  profile: 'profile',
  'my profile': 'profile',
  chat: 'chat',
  assistant: 'chat',
  'ai assistant': 'chat',
  notes: 'notes',
  note: 'notes',
  documents: 'documents',
  document: 'documents',
  'daily summary': 'daily-summary',
  'daily-summary': 'daily-summary',
  summary: 'daily-summary',
  settings: 'settings',
  setting: 'settings',
};

export const resolveLockableView = (raw: string): AppView | null => {
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  const mapped = VIEW_ALIASES[key];
  if (mapped && (LOCKABLE_VIEWS as string[]).includes(mapped)) return mapped;
  const direct = key.replace(/\s+/g, '-');
  return (LOCKABLE_VIEWS as string[]).includes(direct) ? (direct as AppView) : null;
};

const has = (args: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(args, key) && args[key] !== undefined && args[key] !== null;

const hasText = (args: Record<string, unknown>, key: string): boolean => has(args, key) && String(args[key]).trim() !== '';

const text = (args: Record<string, unknown>, key: string): string => String(args[key] ?? '').trim();

const toBool = (value: unknown): boolean =>
  typeof value === 'boolean' ? value : ['true', '1', 'yes', 'on', 'enabled'].includes(String(value).trim().toLowerCase());

const hasNum = (args: Record<string, unknown>, key: string): boolean =>
  has(args, key) && String(args[key]).trim() !== '' && Number.isFinite(Number(args[key]));

const num = (args: Record<string, unknown>, key: string): number => Number(args[key]);

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

const onOff = (value: boolean): string => (value ? 'on' : 'off');

const clip = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max)}…` : value);

export const maskApiKey = (key: string): string => {
  if (!key) return 'not set';
  if (key.length <= 4) return `set (length ${key.length})`;
  return `set (ends ${key.slice(-4)}, length ${key.length})`;
};

const modelLabel = (id: string): string => {
  const model = getModelById(id);
  return model ? `${model.label} (${model.id})` : id;
};

const findModel = (raw: string, mode: 'text' | 'live') => {
  const term = raw.trim().toLowerCase();
  if (!term) return null;
  const list = getModelsFor(mode);
  return (
    list.find((model) => model.id.toLowerCase() === term) ||
    list.find((model) => model.label.toLowerCase() === term) ||
    list.find((model) => model.id.toLowerCase().includes(term) || model.label.toLowerCase().includes(term)) ||
    null
  );
};

export const resolveLanguage = (raw: string): Language | null => {
  const term = raw.trim().toLowerCase();
  if (!term) return null;
  return (
    LANGUAGES.find((lang) => lang.code.toLowerCase() === term || lang.name.toLowerCase() === term) ||
    LANGUAGES.find((lang) => lang.name.toLowerCase().includes(term)) ||
    null
  );
};

export interface SettingsUpdateOutcome {
  next: AppSettings;
  changes: string[];
  errors: string[];
}

/** Merge a settings tool call into the current settings, with checks on every value. */
export const buildSettingsUpdate = (args: Record<string, unknown>): SettingsUpdateOutcome => {
  const current = storageService.getAppSettings();
  const next: AppSettings = {
    ...current,
    volumes: { ...current.volumes },
    characterVoices: {
      ...current.characterVoices,
      aiAssistant: { ...current.characterVoices.aiAssistant },
    },
    customPrompts: { ...current.customPrompts },
    modelPreferences: Object.fromEntries(
      Object.entries(current.modelPreferences).map(([role, pref]) => [role, { ...pref }])
    ) as AppSettings['modelPreferences'],
    globalLockConfig: { ...current.globalLockConfig },
    individualLockConfigs: { ...current.individualLockConfigs },
    lockedViews: [...(current.lockedViews || [])],
  };
  const changes: string[] = [];
  const errors: string[] = [];

  if (hasText(args, 'theme')) {
    const value = text(args, 'theme').toLowerCase() as AppSettings['theme'];
    if (APP_THEMES.includes(value)) {
      next.theme = value;
      changes.push(`theme → ${value}`);
    } else {
      errors.push(`Unknown theme "${text(args, 'theme')}". Use one of: ${APP_THEMES.join(', ')}.`);
    }
  }

  const setBool = (prop: string, apply: (value: boolean) => void, label: string) => {
    if (!has(args, prop)) return;
    const value = toBool(args[prop]);
    apply(value);
    changes.push(`${label} → ${onOff(value)}`);
  };

  if (has(args, 'uiFontPx')) {
    if (hasNum(args, 'uiFontPx')) {
      const before = next.uiFontPx;
      next.uiFontPx = normalizeUiFontPx(num(args, 'uiFontPx'));
      changes.push(`UI text size → ${next.uiFontPx}px${before !== Number(num(args, 'uiFontPx')) ? ` (allowed range ${MIN_UI_FONT_PX}-${MAX_UI_FONT_PX}px)` : ''}`);
    } else {
      errors.push(`UI text size must be a number of pixels from ${MIN_UI_FONT_PX} to ${MAX_UI_FONT_PX}.`);
    }
  }

  setBool('isTtsEnabled', (value) => (next.isTtsEnabled = value), 'text to speech');
  setBool('isVoiceCommandsEnabled', (value) => (next.isVoiceCommandsEnabled = value), 'voice commands');
  setBool('isContinuousListeningEnabled', (value) => (next.isContinuousListeningEnabled = value), 'continuous listening');
  setBool('isAutosaveNotesEnabled', (value) => (next.isAutosaveNotesEnabled = value), 'notes autosave');
  setBool('enterToNewLine', (value) => (next.enterToNewLine = value), 'Shift+Enter sends in chat');
  setBool('isMemoryEnabled', (value) => (next.isMemoryEnabled = value), 'memory');
  setBool('isTemporaryChat', (value) => (next.isTemporaryChat = value), 'temporary chat by default');
  setBool('isLockEnabled', (value) => (next.isLockEnabled = value), 'privacy lock');
  setBool('useGlobalPassword', (value) => (next.useGlobalPassword = value), 'one password for all views');

  if (hasText(args, 'voiceEngine')) {
    const raw = text(args, 'voiceEngine').toLowerCase();
    const engine: 'browser' | 'gemini' | null = raw.includes('browser') ? 'browser' : raw.includes('gemini') ? 'gemini' : null;
    if (engine) {
      next.characterVoices.aiAssistant.voiceType = engine;
      changes.push(`voice engine → ${engine === 'gemini' ? 'Gemini voice' : 'Browser voice'}`);
    } else {
      errors.push('Unknown voice engine. Use "gemini" or "browser".');
    }
  }

  if (hasText(args, 'geminiVoice')) {
    const raw = text(args, 'geminiVoice').toLowerCase();
    const voice = GEMINI_VOICES.find((name) => name.toLowerCase() === raw);
    if (voice) {
      next.characterVoices.aiAssistant.ttsVoiceName = voice;
      changes.push(`Gemini voice → ${voice}`);
    } else {
      errors.push(`Unknown Gemini voice "${text(args, 'geminiVoice')}". Use one of: ${GEMINI_VOICES.join(', ')}.`);
    }
  }

  if (has(args, 'browserVoice')) {
    const raw = text(args, 'browserVoice');
    const value = raw && raw.toLowerCase() !== 'default' ? raw : null;
    next.voiceURI = value;
    next.characterVoices.aiAssistant.voiceURI = value;
    changes.push(value ? `browser voice → ${value}` : 'browser voice → system default');
  }

  if (hasNum(args, 'speechRate')) {
    const rate = Math.round(clamp(num(args, 'speechRate'), 0.5, 2) * 10) / 10;
    next.speechRate = rate;
    next.characterVoices.aiAssistant.speechRate = rate;
    changes.push(`speech rate → ${rate.toFixed(1)}x`);
  }

  if (hasNum(args, 'speechPitch')) {
    const pitch = Math.round(clamp(num(args, 'speechPitch'), 0.5, 2) * 10) / 10;
    next.speechPitch = pitch;
    next.characterVoices.aiAssistant.speechPitch = pitch;
    changes.push(`speech pitch → ${pitch.toFixed(1)}`);
  }

  if (hasText(args, 'speechRecognitionLanguage')) {
    const raw = text(args, 'speechRecognitionLanguage').toLowerCase();
    const lang =
      SPEECH_RECOGNITION_LANGUAGES.find((item) => item.code.toLowerCase() === raw || item.name.toLowerCase() === raw) ||
      SPEECH_RECOGNITION_LANGUAGES.find((item) => item.name.toLowerCase().includes(raw));
    if (lang) {
      next.speechRecognitionLanguage = lang.code;
      changes.push(`speech recognition language → ${lang.name} (${lang.code})`);
    } else {
      errors.push(
        `Unknown speech recognition language. Use one of: ${SPEECH_RECOGNITION_LANGUAGES.map((item) => `${item.code} (${item.name})`).join(', ')}.`
      );
    }
  }

  const setVolume = (prop: string, key: keyof AppSettings['volumes'], label: string) => {
    if (!hasNum(args, prop)) return;
    const value = Math.round(clamp(num(args, prop), 0, 100));
    next.volumes[key] = value;
    changes.push(`${label} volume → ${value}%`);
  };
  setVolume('masterVolume', 'master', 'master');
  setVolume('aiAssistantVolume', 'aiAssistant', 'AI assistant');
  setVolume('uiAndToolsVolume', 'uiAndTools', 'UI and tools');

  if (hasNum(args, 'autosaveNotesDelayMs')) {
    const ms = Math.round(clamp(num(args, 'autosaveNotesDelayMs'), 100, 60000));
    next.autosaveNotesDelayMs = ms;
    changes.push(`autosave delay → ${ms} ms`);
  }

  /* The Gemini API key is handled by the local server, not saved in the settings or the database. */

  const setModelForRole = (
    role: keyof AppSettings['modelPreferences'],
    prop: string,
    mode: 'text' | 'live',
    label: string,
    kind: 'text' | 'live'
  ): boolean => {
    if (!hasText(args, prop)) return false;
    const model = findModel(text(args, prop), mode);
    if (model) {
      next.modelPreferences[role] = { ...next.modelPreferences[role], [mode]: model.id };
      changes.push(`${label} → ${model.label} (${model.id})`);
      return true;
    }
    errors.push(`Unknown ${kind} model "${text(args, prop)}". Use listModels to see the available ${kind} models.`);
    return false;
  };
  /* One model does every text task, so the chat, notes and documents settings all write it. */
  let globalTextApplied = setModelForRole('global', 'textModel', 'text', 'default model', 'text');
  globalTextApplied = setModelForRole('global', 'notesModel', 'text', 'default model', 'text') || globalTextApplied;
  const summaryApplied = setModelForRole('summary', 'summaryModel', 'text', 'daily summary model', 'text');
  if (summaryApplied) {
    next.summaryModelManual = true;
  } else if (globalTextApplied && !current.summaryModelManual) {
    next.modelPreferences.summary = { ...next.modelPreferences.summary, text: next.modelPreferences.global.text };
  }
  setModelForRole('liveVoice', 'liveModel', 'live', 'live voice model', 'live');
  next.modelPreferences.aiAssistant = { ...next.modelPreferences.global };
  next.modelPreferences.notes = { ...next.modelPreferences.global };

  const setPrompt = (prop: string, field: 'aiAssistant' | 'notesAssistant' | 'navigationAssistant' | 'documentsAssistant', label: string) => {
    if (!has(args, prop) || typeof args[prop] !== 'string') return;
    const value = String(args[prop]).trim();
    (next.customPrompts as Record<string, unknown>)[field] = value;
    changes.push(`${label} prompt → ${value ? `updated (${clip(value, 80)})` : 'built-in default'}`);
  };
  setPrompt('aiAssistantPrompt', 'aiAssistant', 'assistant');
  setPrompt('notesAssistantPrompt', 'notesAssistant', 'notes helper');
  setPrompt('documentsAssistantPrompt', 'documentsAssistant', 'documents');
  setPrompt('navigationAssistantPrompt', 'navigationAssistant', 'navigation assistant');

  const applyLockPatch = (patch: Partial<LockConfig>) => {
    next.globalLockConfig = { ...next.globalLockConfig, ...patch };
    const individual = { ...next.individualLockConfigs };
    LOCKABLE_VIEWS.forEach((view) => {
      individual[view] = { ...(individual[view] || {}), ...patch };
    });
    next.individualLockConfigs = individual;
  };

  if (has(args, 'lockPassword') && typeof args.lockPassword === 'string') {
    const password = args.lockPassword;
    applyLockPatch({ password });
    changes.push(password ? 'lock password → updated' : 'lock password → cleared');
  }

  if (has(args, 'lockHint') && typeof args.lockHint === 'string') {
    applyLockPatch({ hint: args.lockHint });
    changes.push(`lock hint → ${args.lockHint.trim() ? args.lockHint.trim() : 'cleared'}`);
  }

  if (has(args, 'lockedViews')) {
    const rawList = Array.isArray(args.lockedViews) ? args.lockedViews : String(args.lockedViews ?? '').split(',');
    const views: AppView[] = [];
    const bad: string[] = [];
    rawList.forEach((item) => {
      const raw = String(item ?? '').trim();
      if (!raw) return;
      const view = resolveLockableView(raw);
      if (view) {
        if (!views.includes(view)) views.push(view);
      } else {
        bad.push(raw);
      }
    });
    if (bad.length > 0) errors.push(`Unknown screen(s) for lockedViews: ${bad.join(', ')}.`);
    else {
      next.lockedViews = views;
      changes.push(`locked screens → ${views.length ? views.join(', ') : 'none'}`);
    }
  }

  const amendLockedView = (prop: string, locked: boolean, label: string) => {
    if (!hasText(args, prop)) return;
    const view = resolveLockableView(text(args, prop));
    if (!view) {
      errors.push(`Unknown screen "${text(args, prop)}". Use one of: ${LOCKABLE_VIEWS.join(', ')}.`);
      return;
    }
    const list = next.lockedViews || [];
    if (locked && !list.includes(view)) next.lockedViews = [...list, view];
    if (!locked) next.lockedViews = list.filter((item) => item !== view);
    changes.push(`${label} ${view} → ${locked ? 'locked' : 'unlocked'}`);
  };
  amendLockedView('lockView', true, 'lock screen');
  amendLockedView('unlockView', false, 'unlock screen');

  return { next, changes, errors };
};

export const describeSettings = (): string => {
  const settings = storageService.getAppSettings();
  const language = storageService.get<Language>('language');
  const prefs = settings.modelPreferences;
  const assistantVoice = settings.characterVoices.aiAssistant;
  const currentLang = language?.code ? LANGUAGES.find((item) => item.code === language.code) || language : LANGUAGES[0];
  const lines = [
    'Current My Court settings:',
    `- UI text size: base ${settings.uiFontPx}px (range ${MIN_UI_FONT_PX}-${MAX_UI_FONT_PX}px; preset 16, 18, 20 or 24px).`,
    `- Theme: ${settings.theme} (options: ${APP_THEMES.join(', ')}).`,
    `- Language: ${currentLang.name} (${currentLang.code}) (options: ${LANGUAGES.map((item) => `${item.code} (${item.name})`).join(', ')}).`,
    `- Notes editor: autosave ${onOff(settings.isAutosaveNotesEnabled)} (delay ${settings.autosaveNotesDelayMs} ms); Shift+Enter sends in chat: ${onOff(settings.enterToNewLine)}.`,
    `- API keys (fallback order, kept by the local server): ${getApiKeyList().length ? getApiKeyList().map((entry, index) => `${index + 1}. ${entry.name} (${entry.masked})${entry.active ? ' [active]' : ''}`).join('; ') : 'no key saved'}. If a key fails, the local server switches to the next key.`,
    `- AI models: default model ${modelLabel(prefs.global.text)} for chat, Editor notes and documents; daily summary ${modelLabel(prefs.summary.text)}; live voice ${modelLabel(prefs.liveVoice.live)}. Live AI uses live models only. Use listModels to see all models.`,
    `- Memory: ${onOff(settings.isMemoryEnabled)}; temporary chat by default: ${onOff(settings.isTemporaryChat)}.`,
    `- Assistant prompt: ${settings.customPrompts.aiAssistant?.trim() ? clip(String(settings.customPrompts.aiAssistant), 240) : '(built-in default)'}.`,
    `- Notes helper prompt: ${settings.customPrompts.notesAssistant?.trim() ? clip(String(settings.customPrompts.notesAssistant), 240) : '(built-in default)'}.`,
    `- Documents prompt (document reading): ${settings.customPrompts.documentsAssistant?.trim() ? clip(String(settings.customPrompts.documentsAssistant), 240) : '(built-in default)'}.`,
    `- Text to speech: ${onOff(settings.isTtsEnabled)}; voice engine: ${assistantVoice.voiceType === 'gemini' ? 'Gemini voice' : 'Browser voice'}; Gemini voice: ${assistantVoice.ttsVoiceName}; browser voice: ${settings.voiceURI || 'system default'}.`,
    `- Speech rate: ${settings.speechRate.toFixed(1)}x; speech pitch: ${settings.speechPitch.toFixed(1)}.`,
    `- Speech recognition language: ${settings.speechRecognitionLanguage}; voice commands: ${onOff(settings.isVoiceCommandsEnabled)}; continuous listening: ${onOff(settings.isContinuousListeningEnabled)}.`,
    `- Volumes: master ${settings.volumes.master}%, AI assistant ${settings.volumes.aiAssistant}%, UI and tools ${settings.volumes.uiAndTools}%.`,
    `- Privacy lock: ${onOff(settings.isLockEnabled)}; one password for all views: ${onOff(settings.useGlobalPassword)}; password: ${settings.globalLockConfig.password ? 'set' : 'not set'}; hint: ${settings.globalLockConfig.hint || '(none)'}.`,
    `- Locked screens: ${settings.lockedViews?.length ? settings.lockedViews.join(', ') : 'none'} (lockable: ${LOCKABLE_VIEWS.join(', ')}).`,
  ];
  return lines.join('\n');
};

export const describeModels = (): string => {
  const settings = storageService.getAppSettings();
  const state = getModelState();
  const textModels = getModelsFor('text');
  const liveModels = getModelsFor('live');
  const status = state.isLoading
    ? 'Loading the latest models…'
    : state.error
      ? `Model list warning: ${state.error}`
      : state.fetchedAt
        ? `Latest list loaded at ${new Date(state.fetchedAt).toLocaleTimeString()}.`
        : 'Using the built-in model list.';
  return [
    'Gemini models:',
    `- Selected default model (chat, Editor notes, documents): ${modelLabel(settings.modelPreferences.global.text)}.`,
    `- Selected daily summary model: ${modelLabel(settings.modelPreferences.summary.text)}.`,
    `- Selected live voice model: ${modelLabel(settings.modelPreferences.liveVoice.live)}.`,
    `- Text models (${textModels.length}): ${textModels.map((model) => `${model.id} (${model.label})`).join('; ') || 'none'}.`,
    `- Live voice models (${liveModels.length}): ${liveModels.map((model) => `${model.id} (${model.label})`).join('; ') || 'none'}.`,
    `- ${status}`,
  ].join('\n');
};

export interface TodayActivity {
  parts: string[];
  historyCount: number;
  noteCount: number;
  documentCount: number;
  entryCount: number;
  text: string;
}

export const getTodayActivity = (day: string = localDayKey()): TodayActivity => {
  const snapshot = dailyActivityService.getSnapshot(day);
  return {
    parts: snapshot.parts,
    historyCount: snapshot.historyCount,
    noteCount: snapshot.noteCount,
    documentCount: snapshot.documentCount,
    entryCount: snapshot.entryCount,
    text: snapshot.entryCount > 0 ? snapshot.text : 'There is no activity today to summarise.',
  };
};
