/**
 * modelsService.ts
 *
 * Loads the Gemini model list from the API (`/models` at the end of the base URL),
 * so the app gets new models without a source change.
 *
 * Order:
 * 1. The saved list from SQLite is shown at once (offline and fast start).
 * 2. The API list is fetched in the background and replaces it when it arrives.
 * 3. The user can press Refresh in Settings to fetch again.
 */

import { AVAILABLE_MODELS, AVAILABLE_EMBEDDING_MODELS, DEFAULT_LIVE_MODEL_ID, DEFAULT_MODEL_ID, type ModelInfo } from '../constants';
import { getApiKey, onApiKeyChange } from '../config';
import { getValue, setValue } from './sqliteService';
import { explainGeminiError } from './errorText';

const API_BASE = 'https://generativelanguage.googleapis.com';
const API_VERSION = 'v1beta';
const CACHE_KEY = 'gemini_model_list';
const CACHE_TTL = 24 * 60 * 60 * 1000;
const MODEL_LIST_TIMEOUT_MS = 15000;

export interface ModelCache {
  models: ModelInfo[];
  /* Embedding models from the same /models list. Kept apart, so they never show as chat models. */
  embeddingModels?: ModelInfo[];
  fetchedAt: number;
}

type Listener = (state: ModelState) => void;

export interface ModelState {
  models: ModelInfo[];
  embeddingModels: ModelInfo[];
  fetchedAt: number | null;
  isLoading: boolean;
  error: string | null;
}

/* Words that mark a model as not useful for chat or voice. Embedding models are kept in their own list. */
const SKIP_WORDS = ['aqa', 'imagen', 'veo', 'lyria', 'tts', 'image', 'translate', 'transcribe', 'computer-use', 'robotics', 'deep-research'];
const EMBEDDING_WORD = 'embedding';

const readCache = (): ModelCache | null => {
  try {
    const cached = getValue<ModelCache>(CACHE_KEY);
    if (cached && Array.isArray(cached.models) && cached.models.length > 0) return cached;
  } catch {
    /* ignore */
  }
  return null;
};

const prettify = (id: string): string =>
  id
    .replace(/^models\//, '')
    .split('-')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : part))
    .join(' ');

const tierFor = (id: string): ModelInfo['tier'] => {
  if (/carbon|neon|pro/.test(id)) return 'powerful';
  if (/lite|helium/.test(id)) return 'fast';
  if (/preview|exp/.test(id)) return 'experimental';
  return 'balanced';
};

interface ApiModel {
  name?: string;
  displayName?: string;
  description?: string;
  supportedGenerationMethods?: string[];
}

/** Turn the API answer into the app model list. */
export const parseApiModels = (payload: { models?: ApiModel[] }): ModelInfo[] => {
  const models: ModelInfo[] = [];
  for (const item of payload.models || []) {
    const id = String(item.name || '').replace(/^models\//, '');
    if (!id || !id.includes('gemini')) continue;
    if (id.toLowerCase().includes(EMBEDDING_WORD)) continue;
    if (SKIP_WORDS.some((word) => id.toLowerCase().includes(word))) continue;
    const methods = item.supportedGenerationMethods || [];
    const live = methods.includes('bidiGenerateContent');
    /* A live model must not appear in the text picker, even if it also supports generateContent. */
    const text = !/-live/.test(id) && methods.includes('generateContent');
    if (!live && !text) continue;
    const label = item.displayName || prettify(id);
    models.push({
      id,
      label,
      description: item.description || (live ? 'Live voice model.' : 'Text model.'),
      tier: tierFor(id),
      tags: live ? ['Live'] : ['Text'],
      capabilities: { text, live, audio: true, vision: true },
    });
  }
  return models;
};

/** Pick the embedding models out of the same API answer. */
export const parseEmbeddingModels = (payload: { models?: ApiModel[] }): ModelInfo[] => {
  const models: ModelInfo[] = [];
  for (const item of payload.models || []) {
    const id = String(item.name || '').replace(/^models\//, '');
    if (!id || !id.toLowerCase().includes(EMBEDDING_WORD)) continue;
    const methods = item.supportedGenerationMethods || [];
    if (!methods.includes('embedContent')) continue;
    models.push({
      id,
      label: item.displayName || prettify(id),
      description: item.description || 'Embedding model.',
      tier: tierFor(id),
      tags: ['Embedding'],
      capabilities: { text: false, live: false, audio: false, vision: false, embedding: true },
    });
  }
  return models;
};

const cache = readCache();
let state: ModelState = {
  models: cache?.models || AVAILABLE_MODELS,
  embeddingModels:
    cache?.embeddingModels && cache.embeddingModels.length > 0 ? cache.embeddingModels : AVAILABLE_EMBEDDING_MODELS,
  fetchedAt: cache?.fetchedAt ?? null,
  isLoading: false,
  error: null,
};

const listeners = new Set<Listener>();

const notify = (): void => {
  listeners.forEach((listener) => listener(state));
};

export const getModelState = (): ModelState => state;

export const getAllModels = (): ModelInfo[] => state.models;

export const getModelById = (id: string | undefined): ModelInfo | undefined =>
  state.models.find((model) => model.id === id);

export const getModelsFor = (mode: 'text' | 'live'): ModelInfo[] =>
  state.models.filter((model) => (mode === 'live' ? model.capabilities.live : model.capabilities.text));

export const getEmbeddingModels = (): ModelInfo[] =>
  state.embeddingModels.length > 0 ? state.embeddingModels : AVAILABLE_EMBEDDING_MODELS;

export const getDefaultModelId = (mode: 'text' | 'live'): string =>
  mode === 'live' ? DEFAULT_LIVE_MODEL_ID : DEFAULT_MODEL_ID;

/** The saved list is old enough to fetch again. */
export const isCacheStale = (): boolean => !state.fetchedAt || Date.now() - state.fetchedAt > CACHE_TTL;

export const subscribeModels = (listener: Listener): (() => void) => {
  listeners.add(listener);
  listener(state);
  return () => listeners.delete(listener);
};

let inFlight: Promise<ModelState> | null = null;

/** Fetch `/models` from the Gemini API and save the answer. */
export const refreshModels = async (): Promise<ModelState> => {
  if (inFlight) return inFlight;
  const key = getApiKey();
  if (!key) {
    state = { ...state, isLoading: false, error: 'Add your Gemini API key in Settings to load the model list.' };
    notify();
    return state;
  }

  state = { ...state, isLoading: true, error: null };
  notify();

  inFlight = (async () => {
    /* A stalled network must not leave the list loading for ever. */
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MODEL_LIST_TIMEOUT_MS);
    try {
      const url = `${API_BASE}/${API_VERSION}/models?key=${encodeURIComponent(key)}&pageSize=1000`;
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        let detail = `The model list request failed (code ${response.status}).`;
        try {
          const body = await response.json();
          if (body?.error?.message) detail = String(body.error.message);
        } catch {
          /* keep the short message */
        }
        throw new Error(detail);
      }
      const payload = await response.json();
      const models = parseApiModels(payload);
      if (models.length === 0) throw new Error('The model list was empty.');
      const parsedEmbedding = parseEmbeddingModels(payload);
      const embeddingModels = parsedEmbedding.length > 0 ? parsedEmbedding : AVAILABLE_EMBEDDING_MODELS;
      const fetchedAt = Date.now();
      setValue<ModelCache>(CACHE_KEY, { models, embeddingModels, fetchedAt });
      state = { models, embeddingModels, fetchedAt, isLoading: false, error: null };
    } catch (error) {
      state = { ...state, isLoading: false, error: explainGeminiError(error, 'models') };
    } finally {
      clearTimeout(timer);
    }
    inFlight = null;
    notify();
    return state;
  })();

  return inFlight;
};

/**
 * Show the saved list at once, then fetch a new list in the background.
 * The UI is never blocked and never reloads.
 */
export const initModels = (): void => {
  const cached = readCache();
  if (cached) {
    state = {
      ...state,
      models: cached.models,
      embeddingModels:
        cached.embeddingModels && cached.embeddingModels.length > 0 ? cached.embeddingModels : AVAILABLE_EMBEDDING_MODELS,
      fetchedAt: cached.fetchedAt,
    };
  }
  notify();
  /* Fetch again when a key exists, even if the cache is fresh, so new models appear. */
  if (getApiKey()) void refreshModels();
};

/** A new API key means the saved list may be for another account. */
onApiKeyChange(() => {
  if (!getApiKey()) return;
  if (state.fetchedAt && Date.now() - state.fetchedAt < 60_000) return;
  void refreshModels();
});
