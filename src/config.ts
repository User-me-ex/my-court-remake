import type { ApiKeyEntry } from './types';

/* The saved keys come from the SQLite settings and are passed in by the app after start. */
const getInitialKey = (): string => {
  const envKey = (import.meta.env.VITE_GEMINI_API_KEY as string) || '';
  if (envKey && envKey.trim().length > 10) return envKey.trim();
  return '';
};

type KeyChangeListener = (newKey: string) => void;
const listeners = new Set<KeyChangeListener>();

/* Ranked list of named keys: index 0 is used first. */
let keyList: ApiKeyEntry[] = [];
let activeIndex = 0;
let activeApiKey: string = getInitialKey();

const cleanList = (entries: ApiKeyEntry[]): ApiKeyEntry[] =>
  (Array.isArray(entries) ? entries : [])
    .filter((entry) => entry && typeof entry.key === 'string' && entry.key.trim().length > 0)
    .map((entry, index) => ({
      id: entry.id || `key-${index + 1}`,
      name: (entry.name || '').trim() || `API ${index + 1}`,
      key: entry.key.trim(),
    }));

const notify = () => listeners.forEach((l) => l(activeApiKey));

/** Set the ranked key list. The first key becomes the active key. */
export const setApiKeyList = (entries: ApiKeyEntry[]): void => {
  const next = cleanList(entries);
  const sameKeys = next.length === keyList.length && next.every((entry, index) => entry.key === keyList[index]?.key);
  keyList = next;
  if (next.length === 0) {
    activeIndex = 0;
    if (activeApiKey !== '') {
      activeApiKey = getInitialKey();
      notify();
    }
    return;
  }
  if (sameKeys) return;
  activeIndex = 0;
  activeApiKey = next[0].key;
  notify();
};

/** Set one key. Kept for older callers. */
export const setApiKey = (key: string): void => {
  if (typeof key !== 'string') return;
  const cleanKey = key.trim();
  if (keyList.length > 0) {
    const next = keyList.map((entry, index) => (index === 0 ? { ...entry, key: cleanKey } : entry));
    setApiKeyList(next);
    return;
  }
  activeApiKey = cleanKey;
  notify();
};

/**
 * Move to the next key in the ranked list after a failure.
 * Returns the new key name, or null when there is only one key.
 */
export const rotateApiKey = (): string | null => {
  if (keyList.length < 2) return null;
  activeIndex = (activeIndex + 1) % keyList.length;
  activeApiKey = keyList[activeIndex].key;
  notify();
  return keyList[activeIndex].name;
};

export const getApiKeyList = (): ApiKeyEntry[] => keyList;

export const getActiveApiKeyName = (): string =>
  keyList[activeIndex]?.name || (activeApiKey ? 'Main key' : 'No key');

export const onApiKeyChange = (callback: KeyChangeListener): (() => void) => {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
};

export const getApiKey = (): string => activeApiKey;
