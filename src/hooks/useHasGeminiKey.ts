import { useEffect, useState } from 'react';
import { hasApiKey, onApiKeyChange } from '../config';

/** True when the local server holds at least one Gemini API key. Updates when the key list changes. */
export const useHasGeminiKey = (): boolean => {
  const [hasKey, setHasKey] = useState(hasApiKey());
  useEffect(() => onApiKeyChange(() => setHasKey(hasApiKey())), []);
  return hasKey;
};
