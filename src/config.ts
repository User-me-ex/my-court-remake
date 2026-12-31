/**
 * Gemini API keys stay on the local server (data/.gemini-keys).
 * The page only receives the key names and a masked tail, never the key.
 * Every Gemini request goes through the local server at /api/gemini/...
 */

export interface ApiKeyInfo {
  id: string;
  name: string;
  masked: string;
  active: boolean;
}

export interface ApiKeySaveRow {
  id?: string;
  name: string;
  key?: string;
}

/** The placeholder key the browser client sends. The local server swaps it for the real key. */
export const LOCAL_GEMINI_KEY = 'local-server';

/** Base address of the local Gemini proxy. The SDK adds /<version>/... on the end. */
export const geminiApiBaseUrl = (): string =>
  typeof window !== 'undefined' ? `${window.location.origin}/api/gemini` : '/api/gemini';

type KeyChangeListener = () => void;
const listeners = new Set<KeyChangeListener>();

let keyList: ApiKeyInfo[] = [];

const notify = () => listeners.forEach((listener) => listener());

export const hasApiKey = (): boolean => keyList.length > 0;

export const getApiKeyList = (): ApiKeyInfo[] => keyList;

export const getActiveApiKeyName = (): string =>
  keyList.find((entry) => entry.active)?.name || keyList[0]?.name || 'No key';

/** The SDK needs a non-empty key. This value is not a real key. */
export const getApiKey = (): string => LOCAL_GEMINI_KEY;

export const onApiKeyChange = (callback: KeyChangeListener): (() => void) => {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
};

/** Read the key names from the local server. */
export const refreshApiKeys = async (): Promise<ApiKeyInfo[]> => {
  try {
    const response = await fetch('/api/gemini/keys', { cache: 'no-store' });
    if (!response.ok) return keyList;
    const data = await response.json();
    keyList = Array.isArray(data?.keys) ? data.keys : [];
    notify();
  } catch {
    /* server not ready: keep the current list */
  }
  return keyList;
};

/** Save the ranked key list on the local server. A row without `key` keeps its saved key. */
export const saveApiKeys = async (
  rows: ApiKeySaveRow[]
): Promise<{ ok: boolean; error?: string; keys: ApiKeyInfo[] }> => {
  try {
    const response = await fetch('/api/gemini/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keys: rows }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        ok: false,
        error: data?.error?.message || `The keys could not be saved (code ${response.status}).`,
        keys: keyList,
      };
    }
    keyList = Array.isArray(data?.keys) ? data.keys : [];
    notify();
    return { ok: true, keys: keyList };
  } catch (error) {
    return {
      ok: false,
      error: (error as Error)?.message || 'The keys could not be saved.',
      keys: keyList,
    };
  }
};
