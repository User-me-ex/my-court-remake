export interface ChatMessage {
  role: 'user' | 'model';
  content: string;
  displayContent?: string;
  transliteratedContent?: string;
  translatedContent?: string;
  author?: string;
  isPrivate?: boolean;
  isAiGenerated?: boolean;
  isVoice?: boolean;
  attachment?: {
    name: string;
    mimeType: string;
    previewUrl: string;
    data: string;
  };
  timestamp?: number;
}

export interface HistoryItem {
  key: string;
  title: string;
  timestamp: number;
  messages: ChatMessage[];
  isPinned?: boolean;
  tags?: string[];
  status?: 'active' | 'paused' | 'completed';
}

export type AppView =
  | 'home'
  | 'profile'
  | 'chat'
  | 'notes'
  | 'settings'
  | 'documents'
  | 'daily-summary';

export interface UserProfile {
  name: string;
  specialization: string;
  dob?: string;
  gender?: 'Male' | 'Female' | 'Other' | 'Prefer not to say';
  profilePictureUrl?: string;
}

export interface Language {
  code: string;
  name: string;
}

export interface Note {
  id: string;
  content: string;
  lastModified: number;
  pageColor?: string;
  pageBorderColor?: string;
  pageBorderWidth?: number;
  pageBorderType?: 'solid' | 'dashed' | 'dotted' | 'double' | 'groove' | 'ridge';
  pageBorderSides?: { top: boolean; right: boolean; bottom: boolean; left: boolean };
  pagePadding?: { top: number; right: number; bottom: number; left: number };
  pageWidth?: number;
  pageHeight?: number;
  pageHeader?: string;
  pageFooter?: string;
}

export type PageDocSize = 'a4' | 'letter' | 'legal' | 'a5' | 'a3' | 'b5' | 'custom';
export type PageDocOrientation = 'portrait' | 'landscape';

export interface PageDocCanvas {
  objects?: unknown[];
  [key: string]: unknown;
}

export interface PageDocPage {
  id: string;
  background: string;
  content: PageDocCanvas | null;
}

export interface PageDoc {
  id: string;
  title: string;
  size: PageDocSize;
  orientation: PageDocOrientation;
  customWidth: number;
  customHeight: number;
  pages: PageDocPage[];
  lastModified: number;
  /** The case this document belongs to, if any. */
  caseId?: string;
}

export interface UploadedDocument {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  data: string;
  extractedText?: string;
  pageCount?: number;
  uploadedAt: number;
  /** The case this document belongs to, if any. */
  caseId?: string;
}

/** A case groups its own documents, so two matters stay apart. */
export interface CaseRecord {
  id: string;
  name: string;
  note: string;
  createdAt: number;
  updatedAt: number;
}

export type DailyActivityKind = 'chat' | 'live' | 'note' | 'page' | 'upload';

export interface DailyActivityEntry {
  id: string;
  kind: DailyActivityKind;
  targetId: string;
  title: string;
  detail: string;
  firstAt: number;
  lastAt: number;
  count: number;
}

export interface DailyActivityInput {
  kind: DailyActivityKind;
  targetId: string;
  title: string;
  detail?: string;
  timestamp?: number;
}

export interface DailySession {
  day: string;
  entries: DailyActivityEntry[];
}

export interface DailySummaryRecord {
  day: string;
  text: string;
  modelId: string;
  generatedAt: number;
  activityCount: number;
}

export interface DailySummaryInput {
  day: string;
  text: string;
  modelId: string;
  activityCount: number;
  generatedAt?: number;
}

export interface DailyActivityStore {
  version: 1;
  backfilled: boolean;
  sessions: Record<string, DailySession>;
  summaries: DailySummaryRecord[];
}

export type EditorFileKind = 'page' | 'uploaded' | 'evidence';

export interface EditorFileRef {
  kind: EditorFileKind;
  id: string;
}

export interface Memory {
  id: string;
  category: MemoryCategory;
  content: string;
  context?: string;
  timestamp: number;
}

export type MemoryCategory = 'assistant' | 'notes';

/** A witness statement in the user's own words. The AI reads it and must never write or change it. */
export interface WitnessStatement {
  id: string;
  name: string;
  /** Whose side the witness is on: "My side", "Other side" or "Not sure". */
  side: 'my side' | 'other side' | 'not sure';
  /** The witness's statement, exactly as the user gave it. */
  statement: string;
  updatedAt: number;
}

export interface BiometricProfile {
  id: string;
  name: string;
  type: 'face' | 'fingerprint';
  credentialId: string;
  createdAt: number;
}

export interface LockConfig {
  password?: string;
  /** The name the user gives to this password, for example "Work password". */
  passwordName?: string;
  hint?: string;
  enabledFaceProfileIds?: string[];
  enabledFingerprintProfileIds?: string[];
}

export interface VolumeSettings {
  master: number;
  aiAssistant: number;
  uiAndTools: number;
}

export interface CharacterVoiceConfig {
  voiceType: 'browser' | 'gemini';
  ttsVoiceName: string;
  voiceURI: string | null;
  speechPitch: number;
  speechRate: number;
  reverb: number;
  autoStart?: boolean;
}

export interface RoleModelPreference {
  text: string;
  live: string;
}

/* One named API key. The list order is the manual rank: first key is tried first. */
export interface ApiKeyEntry {
  id: string;
  name: string;
  key: string;
}

export interface AppSettings {
  /** Base text size of the whole interface in pixels (14 to 28). See fontSizeCore.ts. */
  uiFontPx: number;
  theme: 'light' | 'dark' | 'system' | 'ocean' | 'forest' | 'sunset' | 'rose' | 'sepia' | 'midnight';
  ttsSpokenLanguage: string;
  isTtsEnabled: boolean;
  voiceURI: string | null;
  speechRate: number;
  speechPitch: number;
  isContinuousListeningEnabled: boolean;
  speechRecognitionLanguage: string;
  isVoiceCommandsEnabled: boolean;
  isVoiceChatSyncEnabled: boolean;
  isAssistantVoiceSyncEnabled: boolean;
  isNotesVoiceSyncEnabled: boolean;
  isAutosaveNotesEnabled: boolean;
  autosaveNotesDelayMs: number;
  enterToNewLine: boolean;
  volumes: VolumeSettings;
  interactionLimits: { short: number; normal: number; long: number; custom: number };
  isLockEnabled: boolean;
  useGlobalPassword: boolean;
  globalLockConfig: LockConfig;
  individualLockConfigs: Partial<Record<AppView, LockConfig>>;
  lockedViews: AppView[];
  faceProfiles: BiometricProfile[];
  fingerprintProfiles: BiometricProfile[];
  isFloatingVoiceChatEnabled: boolean;
  isFloatingAiAutoStartEnabled: boolean;
  isAutoSpeakLiveTranscriptEnabled: boolean;
  isLiveBotSoundEnabled: boolean;
  ttsVoiceName: string;
  ttsEnhanceAudio: boolean;
  characterVoices: {
    aiAssistant: CharacterVoiceConfig;
    voiceAssistant: CharacterVoiceConfig;
  };
  voiceProfiles?: { [voiceName: string]: { speechPitch: number; speechRate: number; reverb: number } };
  geminiApiKey: string;
  /* Named API keys. The first one is used first; if it fails, the next one is used. */
  apiKeys: ApiKeyEntry[];
  modelPreferences: {
    global: RoleModelPreference;
    aiAssistant: RoleModelPreference;
    notes: RoleModelPreference;
    navigation: RoleModelPreference;
    summary: RoleModelPreference;
    liveVoice: RoleModelPreference;
  };
  summaryModelManual: boolean;
  /* The model that turns long documents into numbers (embeddings) for search. */
  embeddingModel: string;
  /** A model on the user's own computer, in the OpenAI format. Off by default. */
  localModel: { enabled: boolean; baseUrl: string; model: string; apiKey: string };
  isMemoryEnabled: boolean;
  isTemporaryChat: boolean;
  customPrompts: {
    aiAssistant?: string;
    notesAssistant?: string;
    documentsAssistant?: string;
    navigationAssistant?: string;
  };
  notesSidebarWidth: number;
  notesAssistantWidth: number;
}

