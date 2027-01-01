import type { HistoryItem, Note, UserProfile, AppSettings, CaseRecord, CharacterVoiceConfig, PageDoc, UploadedDocument, DailyActivityInput, DailyActivityStore, DailySummaryRecord, Memory, WitnessStatement } from '../types';
import { DEFAULT_LIVE_MODEL_ID, DEFAULT_MODEL_ID, DOC_INDEX_KEY_PREFIX, EMBEDDING_MODEL_ID } from '../constants';
import { DEFAULT_UI_FONT_PX, normalizeUiFontPx } from './fontSizeCore';
import { getAllModels, getModelById } from './modelsService';
import {
  deleteNoteRow,
  deleteValue,
  getNoteRows,
  getValue,
  isDatabaseReady,
  replaceNoteRows,
  setValue,
  wipeDatabase,
} from './sqliteService';
import { dailyActivityService } from './dailyActivityService';
import { DAILY_ACTIVITY_STORAGE_KEY, normalizeDailyActivityStore } from './dailyActivityCore';

/** All user data lives in the SQLite database (see sqliteService). */
const get = <T>(key: string): T | null => {
  if (typeof window === 'undefined') return null;
  return getValue<T>(key);
};

const set = <T>(key: string, value: T): void => {
  if (typeof window === 'undefined') return;
  setValue(key, value);
};

/** True when the SQLite database could not start (rare, e.g. blocked wasm). */
export const isStorageFallback = (): boolean => !isDatabaseReady();

/* Small Editor choices (last file, open document, sidebar list, best save time).
 * They live in the database, like all other data. */
const EDITOR_UI_KEY = 'editor_ui_state';

export interface EditorUiState {
  activeFile?: string | null;
  openDoc?: string | null;
  library?: 'notes' | 'documents';
  bestSaveMs?: number | null;
}

export const readEditorUi = (): EditorUiState => {
  const saved = get<EditorUiState>(EDITOR_UI_KEY);
  return saved && isPlainObject(saved) ? saved : {};
};

/** Save one or more Editor choices. A `null` value removes the choice. */
export const writeEditorUi = (update: EditorUiState): void => {
  const next: EditorUiState = { ...readEditorUi() };
  (Object.keys(update) as Array<keyof EditorUiState>).forEach((key) => {
    const value = update[key];
    if (value === null || value === undefined) delete next[key];
    else (next as Record<string, unknown>)[key] = value;
  });
  set(EDITOR_UI_KEY, next);
};

/** The parts a backup file can hold. */
export type BackupSectionId =
  | 'settings'
  | 'security'
  | 'language'
  | 'prompts'
  | 'profile'
  | 'chats'
  | 'memories'
  | 'notes'
  | 'dailySummary'
  | 'pageDocuments'
  | 'uploadedDocuments'
  | 'witnesses'
  | 'cases';

export const BACKUP_SECTION_IDS: BackupSectionId[] = [
  'settings',
  'security',
  'language',
  'prompts',
  'profile',
  'chats',
  'memories',
  'notes',
  'dailySummary',
  'pageDocuments',
  'uploadedDocuments',
  'witnesses',
  'cases',
];

const BACKUP_SECTION_KEYS: Record<
  Exclude<BackupSectionId, 'settings' | 'security' | 'language' | 'prompts' | 'notes'>,
  string
> = {
  profile: 'user_profile',
  chats: 'active_histories',
  memories: 'ai_chat_memories',
  dailySummary: DAILY_ACTIVITY_STORAGE_KEY,
  pageDocuments: 'page_documents',
  uploadedDocuments: 'uploaded_documents',
  witnesses: 'case_witnesses',
  cases: 'cases',
};

const createDefaultVoiceConfig = (voiceName: string): CharacterVoiceConfig => ({
  voiceType: 'gemini',
  ttsVoiceName: voiceName,
  voiceURI: null,
  speechPitch: 1,
  speechRate: 1,
  reverb: 0,
  autoStart: true,
});

const cleanLine = (value: unknown, maxLength: number): string =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** How an import adds the backup data. */
export type ImportMode = 'merge' | 'replace';

/** Join two lists. An item from the backup takes the place of the same id. */
const mergeById = <T extends { id?: unknown }>(current: T[], incoming: T[]): T[] => {
  const byId = new Map<string, T>();
  const loose: T[] = [];
  [...current, ...incoming].forEach((item) => {
    const id = item && typeof item === 'object' ? item.id : undefined;
    if (typeof id === 'string' && id) byId.set(id, item);
    else loose.push(item);
  });
  return [...byId.values(), ...loose];
};

/** Join two daily activity stores. A day from the backup wins. */
const mergeDailyStores = (current: DailyActivityStore, incoming: DailyActivityStore): DailyActivityStore => {
  const summaries = new Map<string, DailySummaryRecord>();
  [...current.summaries, ...incoming.summaries].forEach((summary) => summaries.set(summary.day, summary));
  return {
    version: 1,
    backfilled: current.backfilled || incoming.backfilled,
    sessions: { ...current.sessions, ...incoming.sessions },
    summaries: [...summaries.values()].sort((a, b) => b.generatedAt - a.generatedAt),
  };
};

const plainSnippet = (value: unknown, maxLength = 200): string =>
  cleanLine(
    String(value ?? '')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'"),
    maxLength
  );

const historySignature = (item: HistoryItem): string =>
  JSON.stringify(
    (item.messages || []).map((message) => [
      message.role,
      message.content,
      message.displayContent || '',
      message.attachment?.name || '',
    ])
  );

const historyActivity = (key: string, item: HistoryItem): DailyActivityInput => {
  const isLive = key === 'chat_live';
  const lastMessage = [...(item.messages || [])].reverse().find((message) => message.content?.trim());
  const role = lastMessage?.role === 'model' ? 'AI' : 'You';
  return {
    kind: isLive ? 'live' : 'chat',
    targetId: key,
    title: cleanLine(item.title, 120) || (isLive ? 'Live AI (voice)' : 'Untitled conversation'),
    detail: lastMessage ? `Latest message - ${role}: ${cleanLine(lastMessage.content, 180)}` : 'Conversation saved',
    timestamp: Number.isFinite(item.timestamp) && item.timestamp > 0 ? item.timestamp : Date.now(),
  };
};

const noteActivity = (note: Note): DailyActivityInput => {
  const preview = plainSnippet(note.content, 320);
  return {
    kind: 'note',
    targetId: note.id,
    title: preview ? preview.slice(0, 80) : 'Untitled note',
    detail: preview ? (preview.length > 80 ? preview.slice(80, 240) : 'Note text updated') : 'New note',
    timestamp: Number.isFinite(note.lastModified) && note.lastModified > 0 ? note.lastModified : Date.now(),
  };
};

const pageActivity = (doc: PageDoc, created: boolean): DailyActivityInput => {
  const pages = Array.isArray(doc.pages) ? doc.pages.length : 0;
  return {
    kind: 'page',
    targetId: doc.id,
    title: cleanLine(doc.title, 120) || 'Untitled document',
    detail: `${created ? 'Created' : 'Updated'} page document - ${pages} ${pages === 1 ? 'page' : 'pages'}`,
    timestamp: Number.isFinite(doc.lastModified) && doc.lastModified > 0 ? doc.lastModified : Date.now(),
  };
};

const uploadActivity = (doc: UploadedDocument, previous: UploadedDocument | null): DailyActivityInput => {
  const preview = cleanLine(doc.extractedText, 220);
  const pageInfo = doc.pageCount ? ` - ${doc.pageCount} ${doc.pageCount === 1 ? 'page' : 'pages'}` : '';
  return {
    kind: 'upload',
    targetId: doc.id,
    title: cleanLine(doc.name, 120) || 'Uploaded document',
    detail: previous
      ? preview
        ? `Readable text updated: ${preview}`
        : 'Readable text cleared'
      : `Uploaded ${cleanLine(doc.mimeType, 80) || 'file'}${pageInfo}${preview ? ` - ${preview}` : ''}`,
    timestamp: previous ? Date.now() : Number.isFinite(doc.uploadedAt) && doc.uploadedAt > 0 ? doc.uploadedAt : Date.now(),
  };
};

const DEFAULT_APP_SETTINGS: AppSettings = {
  uiFontPx: DEFAULT_UI_FONT_PX,
  theme: 'system',
  ttsSpokenLanguage: 'auto',
  isTtsEnabled: true,
  voiceURI: null,
  speechRate: 1,
  speechPitch: 1,
  isContinuousListeningEnabled: false,
  speechRecognitionLanguage: 'auto',
  isVoiceCommandsEnabled: true,
  isVoiceChatSyncEnabled: true,
  isAssistantVoiceSyncEnabled: true,
  isNotesVoiceSyncEnabled: true,
  isAutosaveNotesEnabled: true,
  autosaveNotesDelayMs: 5000,
  enterToNewLine: false,
  volumes: { master: 100, aiAssistant: 100, uiAndTools: 100 },
  interactionLimits: { short: 8, normal: 15, long: 25, custom: 40 },
  isLockEnabled: false,
  useGlobalPassword: true,
  globalLockConfig: { password: '', hint: '', enabledFaceProfileIds: [], enabledFingerprintProfileIds: [] },
  individualLockConfigs: {},
  lockedViews: [],
  faceProfiles: [],
  fingerprintProfiles: [],
  isFloatingVoiceChatEnabled: true,
  isFloatingAiAutoStartEnabled: true,
  isAutoSpeakLiveTranscriptEnabled: true,
  isLiveBotSoundEnabled: true,
  ttsVoiceName: 'Charon',
  ttsEnhanceAudio: true,
  characterVoices: {
    aiAssistant: createDefaultVoiceConfig('Aoede'),
    voiceAssistant: createDefaultVoiceConfig('Kore'),
  },
  geminiApiKey: '',
  apiKeys: [],
  modelPreferences: {
    global: { text: DEFAULT_MODEL_ID, live: DEFAULT_LIVE_MODEL_ID },
    aiAssistant: { text: DEFAULT_MODEL_ID, live: DEFAULT_LIVE_MODEL_ID },
    notes: { text: DEFAULT_MODEL_ID, live: DEFAULT_LIVE_MODEL_ID },
    navigation: { text: DEFAULT_MODEL_ID, live: DEFAULT_LIVE_MODEL_ID },
    summary: { text: DEFAULT_MODEL_ID, live: DEFAULT_LIVE_MODEL_ID },
    liveVoice: { text: DEFAULT_MODEL_ID, live: DEFAULT_LIVE_MODEL_ID },
  },
  summaryModelManual: false,
  embeddingModel: EMBEDDING_MODEL_ID,
  localModel: { enabled: false, baseUrl: 'http://127.0.0.1:11434/v1', model: '', apiKey: '' },
  isMemoryEnabled: true,
  isTemporaryChat: false,
  customPrompts: { aiAssistant: '', notesAssistant: '', documentsAssistant: '' },
  notesSidebarWidth: 260,
  notesAssistantWidth: 380,
};

export const storageService = {
  get,
  set,

  getHistory(key: string): HistoryItem | null {
    const histories = get<{ [key: string]: HistoryItem }>('active_histories') || {};
    return histories[key] || null;
  },
  saveHistory(key: string, item: HistoryItem): void {
    const histories = get<{ [key: string]: HistoryItem }>('active_histories') || {};
    const previous = histories[key] || null;
    histories[key] = item;
    set('active_histories', histories);
    const hasMessages = (item.messages || []).length > 0;
    if (!hasMessages) return;
    if (previous && historySignature(previous) === historySignature(item)) return;
    dailyActivityService.recordActivity(historyActivity(key, item));
  },
  removeHistory(key: string): void {
    const histories = get<{ [key: string]: HistoryItem }>('active_histories') || {};
    delete histories[key];
    set('active_histories', histories);
  },
  removeHistoryGroup(prefix: string): void {
    /* remove every history key that starts with the given prefix */
    const histories = get<{ [key: string]: HistoryItem }>('active_histories') || {};
    Object.keys(histories).forEach((key) => {
      if (key.startsWith(prefix)) delete histories[key];
    });
    set('active_histories', histories);
  },
  getAllHistories(): HistoryItem[] {
    const histories = get<{ [key: string]: HistoryItem }>('active_histories') || {};
    return Object.values(histories).sort((a, b) => b.timestamp - a.timestamp);
  },
  clearAllHistories(): void {
    set('active_histories', {});
  },

  getNotes(): Note[] {
    return getNoteRows<Note>();
  },
  saveNotes(notes: Note[]): void {
    const previous = new Map(getNoteRows<Note>().map((note) => [note.id, note]));
    replaceNoteRows(notes);
    notes.forEach((note) => {
      const before = previous.get(note.id);
      if (before && before.content === note.content) return;
      dailyActivityService.recordActivity(noteActivity(note));
    });
  },
  deleteNote(id: string): void {
    deleteNoteRow(id);
  },

  getUserProfile(): UserProfile | null {
    return get<UserProfile>('user_profile');
  },
  saveUserProfile(profile: UserProfile | null): void {
    set('user_profile', profile);
  },

  getAllPageDocuments(): PageDoc[] {
    const docs = get<PageDoc[]>('page_documents') || [];
    return [...docs].sort((a, b) => b.lastModified - a.lastModified);
  },
  getPageDocument(id: string): PageDoc | null {
    return (get<PageDoc[]>('page_documents') || []).find((doc) => doc.id === id) || null;
  },
  savePageDocument(doc: PageDoc): void {
    const docs = get<PageDoc[]>('page_documents') || [];
    const index = docs.findIndex((item) => item.id === doc.id);
    const previous = index >= 0 ? docs[index] : null;
    if (index >= 0) docs[index] = doc;
    else docs.push(doc);
    set('page_documents', docs);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('mycourt:page-documents-changed'));
    const signature = (value: PageDoc): string =>
      JSON.stringify({
        title: value.title,
        size: value.size,
        orientation: value.orientation,
        customWidth: value.customWidth,
        customHeight: value.customHeight,
        pages: value.pages,
      });
    if (previous && signature(previous) === signature(doc)) return;
    dailyActivityService.recordActivity(pageActivity(doc, !previous));
  },
  deletePageDocument(id: string): void {
    const docs = get<PageDoc[]>('page_documents') || [];
    set('page_documents', docs.filter((doc) => doc.id !== id));
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('mycourt:page-documents-changed'));
  },

  getUploadedDocuments(): UploadedDocument[] {
    const docs = get<UploadedDocument[]>('uploaded_documents') || [];
    return [...docs].sort((a, b) => b.uploadedAt - a.uploadedAt);
  },
  getUploadedDocument(id: string): UploadedDocument | null {
    return (get<UploadedDocument[]>('uploaded_documents') || []).find((doc) => doc.id === id) || null;
  },
  saveUploadedDocument(doc: UploadedDocument): void {
    const docs = get<UploadedDocument[]>('uploaded_documents') || [];
    const index = docs.findIndex((item) => item.id === doc.id);
    const previous = index >= 0 ? docs[index] : null;
    if (index >= 0) docs[index] = doc;
    else docs.push(doc);
    set('uploaded_documents', docs);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('mycourt-data-changed'));
    if (previous && previous.extractedText === doc.extractedText) return;
    dailyActivityService.recordActivity(uploadActivity(doc, previous));
  },
  deleteUploadedDocument(id: string): void {
    const docs = get<UploadedDocument[]>('uploaded_documents') || [];
    set('uploaded_documents', docs.filter((doc) => doc.id !== id));
    /* The search index of that document has no use now. */
    deleteValue(`${DOC_INDEX_KEY_PREFIX}${id}`);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('mycourt-data-changed'));
  },

  getWitnessStatements(): WitnessStatement[] {
    const list = get<WitnessStatement[]>('case_witnesses') || [];
    return [...list].sort((a, b) => b.updatedAt - a.updatedAt);
  },
  getWitnessStatement(id: string): WitnessStatement | null {
    return (get<WitnessStatement[]>('case_witnesses') || []).find((item) => item.id === id) || null;
  },
  saveWitnessStatement(statement: WitnessStatement): void {
    const list = get<WitnessStatement[]>('case_witnesses') || [];
    const index = list.findIndex((item) => item.id === statement.id);
    if (index >= 0) list[index] = statement;
    else list.push(statement);
    set('case_witnesses', list);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('mycourt-data-changed'));
  },
  deleteWitnessStatement(id: string): void {
    const list = get<WitnessStatement[]>('case_witnesses') || [];
    set('case_witnesses', list.filter((item) => item.id !== id));
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('mycourt-data-changed'));
  },

  getCases(): CaseRecord[] {
    const list = get<CaseRecord[]>('cases') || [];
    return [...list].sort((a, b) => b.updatedAt - a.updatedAt);
  },
  getCase(id: string): CaseRecord | null {
    return (get<CaseRecord[]>('cases') || []).find((item) => item.id === id) || null;
  },
  saveCase(record: CaseRecord): void {
    const list = get<CaseRecord[]>('cases') || [];
    const index = list.findIndex((item) => item.id === record.id);
    if (index >= 0) list[index] = record;
    else list.push(record);
    set('cases', list);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('mycourt-data-changed'));
  },
  /** Delete a case only. Its documents stay and go back to no case. */
  deleteCase(id: string): void {
    const list = get<CaseRecord[]>('cases') || [];
    set('cases', list.filter((item) => item.id !== id));
    const uploads = get<UploadedDocument[]>('uploaded_documents') || [];
    const cleanedUploads = uploads.map((doc) => {
      if (doc.caseId !== id) return doc;
      const copy = { ...doc };
      delete copy.caseId;
      return copy;
    });
    set('uploaded_documents', cleanedUploads);
    const pages = get<PageDoc[]>('page_documents') || [];
    const cleanedPages = pages.map((doc) => {
      if (doc.caseId !== id) return doc;
      const copy = { ...doc };
      delete copy.caseId;
      return copy;
    });
    set('page_documents', cleanedPages);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('mycourt-data-changed'));
  },

  backfillDailyActivity(): void {
    if (dailyActivityService.isBackfilled()) return;
    const activities: DailyActivityInput[] = [];
    this.getAllHistories().forEach((item) => {
      if (!item.messages || item.messages.length === 0) return;
      activities.push(historyActivity(item.key, item));
    });
    this.getNotes().forEach((note) => activities.push(noteActivity(note)));
    this.getAllPageDocuments().forEach((doc) => activities.push(pageActivity(doc, false)));
    this.getUploadedDocuments().forEach((doc) => activities.push(uploadActivity(doc, null)));
    activities.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    dailyActivityService.backfillActivities(activities);
  },

  getAppSettings(): AppSettings {
    const saved = get<Partial<AppSettings>>('app_settings') || {};
    if (saved.faceProfiles) saved.faceProfiles = saved.faceProfiles.filter((p) => p.credentialId);
    if (saved.fingerprintProfiles) saved.fingerprintProfiles = saved.fingerprintProfiles.filter((p) => p.credentialId);
    const merged: AppSettings = { ...DEFAULT_APP_SETTINGS, ...saved };
    merged.uiFontPx = normalizeUiFontPx(merged.uiFontPx);
    /* Older installs saved the autosave delay in seconds. Move it to milliseconds. */
    const oldSeconds = (saved as { autosaveNotesDuration?: number }).autosaveNotesDuration;
    if (saved.autosaveNotesDelayMs === undefined && typeof oldSeconds === 'number') {
      merged.autosaveNotesDelayMs = Math.round(oldSeconds * 1000);
    }
    delete (merged as { autosaveNotesDuration?: number }).autosaveNotesDuration;
    merged.autosaveNotesDelayMs = Math.max(100, Math.min(60000, Number(merged.autosaveNotesDelayMs) || 5000));
    merged.interactionLimits = { ...DEFAULT_APP_SETTINGS.interactionLimits, ...saved.interactionLimits };
    merged.localModel = { ...DEFAULT_APP_SETTINGS.localModel, ...saved.localModel };
    merged.globalLockConfig = { ...DEFAULT_APP_SETTINGS.globalLockConfig, ...saved.globalLockConfig };
    merged.individualLockConfigs = { ...saved.individualLockConfigs };
    merged.faceProfiles = saved.faceProfiles || [];
    merged.fingerprintProfiles = saved.fingerprintProfiles || [];
    merged.volumes = { ...DEFAULT_APP_SETTINGS.volumes, ...saved.volumes };
    merged.characterVoices = { ...DEFAULT_APP_SETTINGS.characterVoices, ...saved.characterVoices };
    /* Old court options are gone. Drop the values an older install still holds. */
    const drop = (target: unknown, keys: string[]) => {
      const record = target as Record<string, unknown>;
      keys.forEach((key) => delete record[key]);
    };
    drop(merged.volumes, ['vibeCourt', 'aiCounsel']);
    drop(merged.characterVoices, ['judge', 'offense', 'defense', 'witness', 'jury']);
    drop(merged as unknown, ['isAutoObjectionEnabled', 'isCounselVoiceSyncEnabled']);
    const savedModelPreferences = (saved.modelPreferences || {}) as Partial<AppSettings['modelPreferences']>;
    merged.modelPreferences = { ...DEFAULT_APP_SETTINGS.modelPreferences, ...savedModelPreferences };
    drop(merged.modelPreferences, ['aiCounsel', 'judge', 'offense', 'defense', 'jury', 'witness']);
    drop(merged.customPrompts, ['aiCounsel']);
    if (!savedModelPreferences.summary) {
      merged.modelPreferences.summary = { ...(savedModelPreferences.aiAssistant || merged.modelPreferences.global) };
    }
    if (!savedModelPreferences.liveVoice) {
      merged.modelPreferences.liveVoice = { ...(savedModelPreferences.aiAssistant || merged.modelPreferences.global) };
    }
    merged.summaryModelManual =
      typeof saved.summaryModelManual === 'boolean'
        ? saved.summaryModelManual
        : Boolean(
            savedModelPreferences.summary?.text &&
              savedModelPreferences.global?.text &&
              savedModelPreferences.summary.text !== savedModelPreferences.global.text
          );
    /* Drop model ids that no longer exist, so every picker shows a valid choice. */
    const keepModel = (id: string | undefined, mode: 'text' | 'live'): string => {
      const model = getModelById(id);
      if (model && model.capabilities[mode]) return model.id;
      /* The saved model is gone from the list: use the first model that fits. */
      const first = getAllModels().find((m) => (mode === 'live' ? m.capabilities.live : m.capabilities.text));
      if (first) return first.id;
      return mode === 'live' ? DEFAULT_LIVE_MODEL_ID : DEFAULT_MODEL_ID;
    };
    (Object.keys(merged.modelPreferences) as (keyof typeof merged.modelPreferences)[]).forEach((role) => {
      const pref = merged.modelPreferences[role];
      merged.modelPreferences[role] = { ...pref, text: keepModel(pref?.text, 'text'), live: keepModel(pref?.live, 'live') };
    });
    merged.customPrompts = { ...DEFAULT_APP_SETTINGS.customPrompts, ...saved.customPrompts };
    /* Old keys may still sit in the database until the app moves them to the local server. */
    merged.geminiApiKey = saved.geminiApiKey || '';
    const savedKeys = Array.isArray(saved.apiKeys) ? saved.apiKeys : [];
    merged.apiKeys = savedKeys.filter((entry) => entry && typeof entry.key === 'string');
    if (merged.apiKeys.length === 0 && merged.geminiApiKey) {
      merged.apiKeys = [{ id: 'key-1', name: 'Main key', key: merged.geminiApiKey }];
    }
    if (merged.apiKeys.length > 0) merged.geminiApiKey = merged.apiKeys[0].key;
    return merged;
  },
  saveAppSettings(settings: AppSettings): void {
    set('app_settings', settings);
  },

  /**
   * Build a backup file. `sections` picks what goes in; the default is
   * everything. Settings are split into three parts, so a backup can leave
   * the API keys (or any other part) out.
   */
  exportAllData(sections: BackupSectionId[] = BACKUP_SECTION_IDS): string {
    if (typeof window === 'undefined') return '{}';
    const data: Record<string, unknown> = {};
    const chosen = new Set<BackupSectionId>(sections);
    const savedSettings = get<AppSettings>('app_settings');
    if (savedSettings) {
      const {
        geminiApiKey: _geminiApiKey,
        apiKeys: _apiKeys,
        customPrompts,
        isLockEnabled,
        useGlobalPassword,
        globalLockConfig,
        individualLockConfigs,
        lockedViews,
        faceProfiles,
        fingerprintProfiles,
        ...rest
      } = savedSettings;
      const picked: Partial<AppSettings> = {};
      if (chosen.has('settings')) Object.assign(picked, rest);
      /* Locks, passwords and the named scans have their own part. */
      if (chosen.has('security')) {
        Object.assign(picked, {
          isLockEnabled,
          useGlobalPassword,
          globalLockConfig,
          individualLockConfigs,
          lockedViews,
          faceProfiles,
          fingerprintProfiles,
        });
      }
      /* API keys live on the local server and never go into a backup file. */
      if (chosen.has('prompts')) picked.customPrompts = customPrompts;
      if (Object.keys(picked).length > 0) data.app_settings = picked;
    }
    Object.entries(BACKUP_SECTION_KEYS).forEach(([section, key]) => {
      if (!chosen.has(section as BackupSectionId)) return;
      const value = get(key);
      if (value) data[key] = value;
    });
    if (chosen.has('notes')) {
      const notes = getNoteRows<Note>();
      if (notes.length > 0) data.notes = notes;
    }
    /* Small app keys that do not belong to the settings object. */
    if (chosen.has('language')) {
      ['language', 'dismissedUpdateVersion'].forEach((key) => {
        const value = get(key);
        if (value !== null) data[key] = value;
      });
    }
    return JSON.stringify(data);
  },
  /**
   * Import a backup. `merge` keeps current data and adds the backup on top.
   * `replace` removes all current data first, so the app holds only the backup.
   */
  importAllData(json: string, mode: ImportMode = 'merge'): boolean {
    if (typeof window === 'undefined') return false;
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      return false;
    }
    if (!isPlainObject(parsed)) return false;
    const data = parsed;
    const backupKeys = [
      'app_settings',
      'user_profile',
      'notes',
      'active_histories',
      'ai_chat_memories',
      'page_documents',
      'uploaded_documents',
      'case_witnesses',
      'cases',
      DAILY_ACTIVITY_STORAGE_KEY,
      'language',
      'dismissedUpdateVersion',
    ];
    const has = (key: string): boolean => Object.prototype.hasOwnProperty.call(data, key);
    if (!backupKeys.some(has)) return false;

    if (has('notes') && !Array.isArray(data.notes)) return false;
    if (has('page_documents') && !Array.isArray(data.page_documents)) return false;
    if (has('uploaded_documents') && !Array.isArray(data.uploaded_documents)) return false;
    if (has('case_witnesses') && !Array.isArray(data.case_witnesses)) return false;
    if (has('cases') && !Array.isArray(data.cases)) return false;
    if (has('active_histories') && !isPlainObject(data.active_histories)) return false;
    if (has('app_settings') && !isPlainObject(data.app_settings)) return false;
    if (has('user_profile') && data.user_profile !== null && !isPlainObject(data.user_profile)) return false;
    if (has('language') && typeof data.language !== 'string') return false;
    if (has('dismissedUpdateVersion') && typeof data.dismissedUpdateVersion !== 'string') return false;

    let dailyStore: DailyActivityStore | null = null;
    if (has(DAILY_ACTIVITY_STORAGE_KEY)) {
      const rawDaily = data[DAILY_ACTIVITY_STORAGE_KEY];
      if (!isPlainObject(rawDaily)) return false;
      if (!isPlainObject(rawDaily.sessions) && !Array.isArray(rawDaily.summaries)) return false;
      dailyStore = normalizeDailyActivityStore(rawDaily);
    }

    const replace = mode === 'replace';
    if (replace) {
      /* Remove all current data first, as "Delete all data" does. */
      wipeDatabase();
      ['active_histories', 'notes', 'user_profile', 'app_settings', 'ai_chat_memories', 'uploaded_documents'].forEach(
        (key) => {
          try {
            window.localStorage.removeItem(key);
          } catch {
            /* ignore */
          }
        }
      );
    }

    if (has('app_settings')) {
      /* On merge, settings are joined, so a file with only the prompts keeps the rest. */
      const incomingRaw = data.app_settings as Partial<AppSettings>;
      const { geminiApiKey: _incomingKey, apiKeys: _incomingKeys, ...incoming } = incomingRaw;
      if (replace) set<Partial<AppSettings>>('app_settings', { ...incoming, geminiApiKey: '', apiKeys: [] });
      else {
        const current = get<AppSettings>('app_settings');
        const mergedSettings = current ? { ...current, ...incoming } : incoming;
        /* An old backup may hold keys. They are dropped; keys stay on the local server. */
        set<Partial<AppSettings>>('app_settings', { ...mergedSettings, geminiApiKey: '', apiKeys: [] });
      }
    }
    if (has('notes')) {
      const incomingNotes = Array.isArray(data.notes) ? (data.notes as Note[]) : [];
      replaceNoteRows(replace ? incomingNotes : mergeById(getNoteRows<Note>(), incomingNotes));
    }
    if (has(DAILY_ACTIVITY_STORAGE_KEY) && dailyStore) {
      const currentDaily = get<DailyActivityStore>(DAILY_ACTIVITY_STORAGE_KEY);
      set(
        DAILY_ACTIVITY_STORAGE_KEY,
        replace || !currentDaily
          ? dailyStore
          : mergeDailyStores(normalizeDailyActivityStore(currentDaily), dailyStore)
      );
    }
    if (has('user_profile')) {
      const incoming = data.user_profile;
      const current = get<unknown>('user_profile');
      set('user_profile', replace || !isPlainObject(current) || !isPlainObject(incoming) ? incoming : { ...current, ...incoming });
    }
    if (has('active_histories')) {
      const incoming = data.active_histories as Record<string, unknown>;
      const current = get<Record<string, unknown>>('active_histories');
      set('active_histories', replace || !isPlainObject(current) ? incoming : { ...current, ...incoming });
    }
    if (has('ai_chat_memories')) {
      const incoming = Array.isArray(data.ai_chat_memories) ? (data.ai_chat_memories as Memory[]) : [];
      const current = get<Memory[]>('ai_chat_memories');
      set('ai_chat_memories', replace ? incoming : mergeById(Array.isArray(current) ? current : [], incoming));
    }
    if (has('page_documents')) {
      const incoming = data.page_documents as PageDoc[];
      const current = get<PageDoc[]>('page_documents');
      set('page_documents', replace ? incoming : mergeById(Array.isArray(current) ? current : [], incoming));
    }
    if (has('uploaded_documents')) {
      const incoming = data.uploaded_documents as UploadedDocument[];
      const current = get<UploadedDocument[]>('uploaded_documents');
      set('uploaded_documents', replace ? incoming : mergeById(Array.isArray(current) ? current : [], incoming));
    }
    if (has('case_witnesses')) {
      const incoming = data.case_witnesses as WitnessStatement[];
      const current = get<WitnessStatement[]>('case_witnesses');
      set('case_witnesses', replace ? incoming : mergeById(Array.isArray(current) ? current : [], incoming));
    }
    if (has('cases')) {
      const incoming = data.cases as CaseRecord[];
      const current = get<CaseRecord[]>('cases');
      set('cases', replace ? incoming : mergeById(Array.isArray(current) ? current : [], incoming));
    }
    ['language', 'dismissedUpdateVersion'].forEach((key) => {
      if (has(key)) set(key, data[key]);
    });
    return true;
  },
  deleteAllUserData(): void {
    if (typeof window === 'undefined') return;
    wipeDatabase();
    const legacy = ['active_histories', 'notes', 'user_profile', 'app_settings', 'ai_chat_memories', 'uploaded_documents'];
    legacy.forEach((key) => {
      try {
        window.localStorage.removeItem(key);
      } catch {
        /* ignore */
      }
    });
  },
};
