import type { AppView, Language } from './types';

export const APP_NAME = 'My Court';
/* Comes from package.json, so the app shows one version number everywhere. */
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';
export const APP_BUILD_ID = '2026-12-22-REMAKE';

export const LANGUAGES: Language[] = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'hi', name: 'Hindi' },
  { code: 'bn', name: 'Bengali' },
  { code: 'hi-ur', name: 'Modern Hindi (Hindi-Urdu)' },
];

export const DEFAULT_LANGUAGE = LANGUAGES[0];

export const SPEECH_RECOGNITION_LANGUAGES: Language[] = [
  { code: 'auto', name: 'Automatic Detection' },
  { code: 'en-US', name: 'English (United States)' },
  { code: 'en-GB', name: 'English (United Kingdom)' },
  { code: 'es-ES', name: 'Español (España)' },
  { code: 'fr-FR', name: 'Français (France)' },
  { code: 'de-DE', name: 'Deutsch (Deutschland)' },
  { code: 'hi-IN', name: 'हिन्दी (भारत)' },
  { code: 'bn-BD', name: 'বাংলা (বাংলাদেশ)' },
];

export const LOCKABLE_VIEWS: AppView[] = [
  'home',
  'profile',
  'chat',
  'notes',
  'documents',
  'daily-summary',
  'settings',
];

export const SYSTEM_PROMPTS: Record<string, string> = {
  chat:
    'You are a helpful and knowledgeable AI assistant. Provide clear, friendly responses. ALWAYS BE CONCISE. You can search the web and read links. Use the web for current facts and news, and give the source link.',
  aiAssistant: "You are an AI assistant for 'My Court'. Provide helpful information and answer questions. ALWAYS BE CONCISE.",
  'ai-assistant-voice':
    "You are a voice-activated AI assistant for 'My Court'. Act as a next-generation end-to-end voice AI. Speak extremely naturally like a real human. Use conversational fillers and keep responses fast and highly conversational. ALWAYS BE CONCISE.",
  'notes-assistant-voice':
    "You are the Voice Notes Assistant for 'My Court'. Help the user organize their thoughts and dictate notes. Speak naturally and concisely.",
  navigationAssistant:
    "You are the Navigation Assistant for 'My Court'. Execute UI commands instantly and silently. NEVER narrate your thinking. After acting, speak only 1-3 words max.",
  guidance: "You are a UI Guide for 'My Court'. Explain features simply and briefly.",
};

/* Older turns are left out of the prompt, so the assistant keeps the recent part of a long chat. */
export const MAX_HISTORY_MESSAGES = 30;
export const AI_RESPONSE_TIMEOUT = 25000;
/* Room for a long draft. A low cap cut the answer off in the middle of a sentence. */
export const MAX_OUTPUT_TOKENS = 4096;
/* Rate limit: at most this many AI requests inside the sliding window. */
export const REQUEST_WINDOW_MS = 60000;
export const MAX_REQUESTS_PER_WINDOW = 15;
export const CACHE_TTL_DEFAULT = 3600000;

export interface ModelInfo {
  id: string;
  label: string;
  description: string;
  tier: 'fast' | 'balanced' | 'powerful' | 'experimental';
  tags: string[];
  capabilities: { text: boolean; live: boolean; audio: boolean; vision: boolean; embedding?: boolean };
}

export type ModelRole = 'global' | 'aiAssistant' | 'notes' | 'navigation' | 'summary' | 'liveVoice' | 'live';

/* Model IDs checked against the Gemini API model list, December 2026. */
export const AVAILABLE_MODELS: ModelInfo[] = [
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', description: 'Deepest reasoning for hard work.', tier: 'powerful', tags: ['Pro', '1M ctx'], capabilities: { text: true, live: false, audio: true, vision: true } },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', description: 'Frontier speed with strong reasoning.', tier: 'powerful', tags: ['Stable', '1M ctx'], capabilities: { text: true, live: false, audio: true, vision: true } },
  { id: 'gemini-helium', label: 'Gemini Helium', description: 'Fast and free tier friendly. Best default.', tier: 'balanced', tags: ['Fast', 'Free tier'], capabilities: { text: true, live: false, audio: true, vision: true } },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', description: 'Stable workhorse for everyday chat.', tier: 'balanced', tags: ['Stable', 'Flash'], capabilities: { text: true, live: false, audio: true, vision: true } },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', description: 'Lowest cost for simple answers.', tier: 'fast', tags: ['Lite', 'Fast'], capabilities: { text: true, live: false, audio: true, vision: true } },
  { id: 'gemini-4-live', label: 'Gemini 4 Live', description: 'Live voice with transcripts and tool calls.', tier: 'balanced', tags: ['Live', 'Recommended'], capabilities: { text: false, live: true, audio: true, vision: true } },
  { id: 'gemini-3.8-live', label: 'Gemini 3.8 Live', description: 'Low-latency voice agents. Stable.', tier: 'balanced', tags: ['Live', 'Stable'], capabilities: { text: false, live: true, audio: true, vision: true } },
  { id: 'gemini-live-1', label: 'Gemini Live 1', description: 'Production live voice. Generally available.', tier: 'balanced', tags: ['Live', 'GA'], capabilities: { text: false, live: true, audio: true, vision: true } },
];

export const DEFAULT_MODEL_ID = 'gemini-helium';
export const DEFAULT_LIVE_MODEL_ID = 'gemini-4-live';
export const DEFAULT_VOICE_NAME = 'Aoede';

export const GEMINI_VOICES = ['Aoede', 'Charon', 'Fenrir', 'Kore', 'Lyra', 'Puck', 'Leda', 'Orus', 'Zephyr', 'Brian', 'Lily', 'Jessie', 'Guy', 'Serena', 'Daniel'];

export type CaseDifficulty = 'easy' | 'normal' | 'hard';

/** A document above this size (about 100 printed pages) is searched with embeddings, not read whole. */
export const BIG_DOCUMENT_CHARS = 200000;

/** The smallest document that is worth indexing with embeddings. */
export const MIN_INDEX_CHARS = 20000;

/** Key prefix for one document's embedding index in the app database. */
export const DOC_INDEX_KEY_PREFIX = 'doc_index:';

/** The Gemini model that turns text into numbers (embeddings). */
export const EMBEDDING_MODEL_ID = 'gemini-embedding-001';

/* Used until the model list from the API arrives. Other embedding models come from the same list. */
export const AVAILABLE_EMBEDDING_MODELS: ModelInfo[] = [
  {
    id: 'gemini-embedding-001',
    label: 'Gemini Embedding 001',
    description: 'Turns document text into numbers for search. Stable.',
    tier: 'balanced',
    tags: ['Embedding', 'Stable'],
    capabilities: { text: false, live: false, audio: false, vision: false, embedding: true },
  },
  {
    id: 'gemini-embedding-2-preview',
    label: 'Gemini Embedding 2 Preview',
    description: 'Newer embedding model. Preview.',
    tier: 'experimental',
    tags: ['Embedding', 'Preview'],
    capabilities: { text: false, live: false, audio: false, vision: false, embedding: true },
  },
];
