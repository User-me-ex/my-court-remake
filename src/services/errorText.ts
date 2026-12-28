/**
 * errorText.ts
 *
 * One place that turns a Gemini API error into a clear message for the user.
 * Text chat, notes, live voice and the model list all use this.
 */

const textOf = (error: unknown): string => {
  if (!error) return '';
  if (typeof error === 'string') return error;
  const parts: string[] = [];
  const anyError = error as { message?: string; code?: number | string; reason?: string; status?: string; name?: string };
  if (anyError.message) parts.push(String(anyError.message));
  if (anyError.reason) parts.push(String(anyError.reason));
  if (anyError.status) parts.push(String(anyError.status));
  if (anyError.code !== undefined) parts.push(String(anyError.code));
  if (anyError.name && anyError.name !== 'Error') parts.push(String(anyError.name));
  return parts.join(' ');
};

const has = (text: string, words: string[]): boolean => words.some((word) => text.includes(word));

export type ErrorArea = 'text' | 'live' | 'models';

/** True when the API says the plan or the quota does not allow this request. */
export const isPaidOrQuotaError = (error: unknown): boolean => {
  const msg = textOf(error).toLowerCase();
  return has(msg, ['billing', 'paid plan', 'paid tier', 'subscription', 'quota', 'resource_exhausted', 'limit: 0', ' 429', 'exceeded your current quota']);
};

export const explainGeminiError = (error: unknown, area: ErrorArea = 'text'): string => {
  const raw = textOf(error);
  const msg = raw.toLowerCase();

  /* Do not translate a message that is already written for the user. */
  const friendlyStarts = [
    'your gemini api key',
    'this model needs a paid plan',
    'your api key cannot open',
    'the quota is used up',
    'too many requests',
    'this model is retired',
    'the model server is busy',
    'the app cannot reach',
    'the answer was blocked',
    'the request was not accepted',
    'the ai request failed',
  ];
  if (friendlyStarts.some((start) => msg.startsWith(start))) return raw;

  if (!msg.trim()) {
    return 'The AI request failed for an unknown reason. Try again or choose another model in Settings.';
  }

  /* 1. Key problems. */
  if (
    has(msg, ['api_key_invalid', 'api key not valid', 'invalid api key', 'api key expired', 'unauthenticated', 'permission to access', ' 401', ' 1007']) ||
    has(raw, ['401'])
  ) {
    return 'Your Gemini API key is not valid. Open Settings → AI & Models and save a correct key.';
  }

  /* 2. Paid plan or billing needed. */
  if (has(msg, ['paid plan', 'paid tier', 'requires a subscription', 'subscription required', 'enable billing', 'billing is not enabled', 'free tier is not available', 'not available on the free tier'])) {
    return 'This model needs a paid plan. Add billing to your Google AI account, or choose a free model in Settings.';
  }

  /* 3. No access to this model, or the key is not allowed to use it. */
  if (has(msg, ['permission_denied', ' 403', 'not enabled', 'not supported for this api key', 'unsupported model', 'model is not available to your api key', 'no access'])) {
    return 'Your API key cannot open this model. Enable it in Google AI Studio, or choose another model in Settings.';
  }

  /* 4. Daily or free quota finished. */
  if (has(msg, ['limit: 0', 'per_day', 'per day', 'daily limit', 'daily quota', 'quota exceeded', 'exceeded your current quota', 'resource_exhausted', 'free quota'])) {
    return 'The quota is used up for this model, or your plan does not include this feature. Wait for the reset, choose another model in Settings, or add a paid plan.';
  }

  /* 5. Too many requests in a short time. */
  if (has(msg, [' 429', 'rate limit', 'too many requests', 'requests per minute', 'requests per day'])) {
    return 'Too many requests. Wait about 30 seconds, then try again.';
  }

  /* 6. Model moved or removed. */
  if (has(msg, [' 404', 'not_found', 'not found', 'no longer available', 'has been retired', 'decommissioned', 'is not found for api version'])) {
    return 'This model is retired or not available now. Press Refresh in Settings, then choose another model.';
  }

  /* 7. Server busy. */
  if (has(msg, [' 500', ' 502', ' 503', ' 504', 'unavailable', 'overloaded', 'server is busy', 'internal error', 'try again later', 'service unavailable', 'deadline exceeded', 'timeout', 'timed out', 'abort'])) {
    return 'The model server is busy right now. Wait a moment, then try again.';
  }

  /* 8. Network problems. */
  if (has(msg, ['failed to fetch', 'networkerror', 'network error', 'network request failed', 'err_internet', 'offline', 'load failed', 'connection error', 'connection closed'])) {
    return 'The app cannot reach the server. Check your internet connection, then try again.';
  }

  /* 9. Blocked answer. */
  if (has(msg, ['safety', 'blocked', 'recitation', 'content policy'])) {
    return 'The answer was blocked by safety filters. Change the words and try again.';
  }

  /* 10. Bad request. */
  if (has(msg, [' 400', 'invalid_argument', 'invalid argument', 'bad request'])) {
    return 'The request was not accepted by the model. Try again with shorter or simpler words.';
  }

  if (area === 'live') {
    return 'The live voice session failed. Check your API key and internet connection, then press Start again.';
  }
  if (area === 'models') {
    return 'The latest model list could not be loaded. Check your API key and connection, then press Refresh.';
  }
  return 'The AI request failed. Try again, or choose another model in Settings.';
};
