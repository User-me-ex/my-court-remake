/**
 * webService.ts
 *
 * Our own web reading and searching, with no third-party reader, proxy or API
 * key. The app's own server (server/web.mjs) downloads pages, turns them into
 * text and scrapes results pages itself; this file just talks to it.
 * While developing, Vite mounts the same endpoints (/api/web/*).
 */

const API = '/api/web';
const TIMEOUT_MS = 30000;
const PAGE_CHARS = 6000;
const CACHE_TTL = 10 * 60 * 1000;

export interface WebResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WebPage {
  title: string;
  url: string;
  text: string;
}

const cache = new Map<string, { at: number; value: unknown }>();

const fromCache = <T>(key: string): T | null => {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL) {
    cache.delete(key);
    return null;
  }
  return hit.value as T;
};

const toCache = (key: string, value: unknown): void => {
  cache.set(key, { at: Date.now(), value });
};

const isWebUrl = (url: string): boolean => /^https?:\/\/[^\s]+\.[^\s]+/i.test(url);

const SEARCH_HOSTS = /(^|\.)(google\.[a-z.]+|bing\.com|search\.google|duckduckgo\.com|yahoo\.com|yandex\.[a-z.]+|baidu\.com)$/i;

/** True for search engine home/search pages, which never make good results. */
const isSearchEngineUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    if (/(^|\.)news\.google\.com$/i.test(parsed.hostname)) return false;
    if (!SEARCH_HOSTS.test(parsed.hostname)) return false;
    return parsed.pathname === '/' || /^\/(xhtml\/)?(search|web)/i.test(parsed.pathname);
  } catch {
    return false;
  }
};

/** Shorten a spoken question into search words. */
export const cleanQuery = (text: string): string =>
  text
    .replace(/\b(please\s+)?(search|look\s+up|google|browse|check)\s+(the\s+)?(web|internet|online)\s*(for|about|on)?\b/gi, ' ')
    .replace(/\b(what('|’)?s|what\s+is|tell\s+me\s+about|tell\s+me|give\s+me|find\s+(me\s+)?|show\s+me)\b/gi, ' ')
    .replace(/\bthe\s+(latest|most\s+recent|current|recent)\s+(news|updates?|headlines?)\s*(about|on|for|of)?\b/gi, ' $2 ')
    .replace(/\b(latest|most\s+recent|current|recent)\s+(news|updates?|headlines?)\s*(about|on|for|of)?\b/gi, ' $2 ')
    .replace(/\b(and|then)?\s*(give|share|show|include|send)\s+(me\s+)?(the\s+|one\s+|a\s+|some\s+)?(link|links|source|sources|headline|headlines|url)\b.*$/i, ' ')
    .replace(/[?!.]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^(the\s+)+/i, '')
    .trim();

/** Call one of our own web endpoints. */
const request = async <T>(path: string): Promise<T> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(API + path, { signal: controller.signal });
    const type = response.headers.get('content-type') || '';
    const data = type.includes('application/json')
      ? ((await response.json().catch(() => null)) as (T & { error?: string }) | null)
      : null;
    if (!data) {
      /* Not our server answering (static host, wrong path): show the plain message below. */
      throw new Error('Not a JSON answer from the web server.');
    }
    if (!response.ok) {
      throw new Error(data.error || `The web request answered with code ${response.status}.`);
    }
    return data;
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') {
      throw new Error('The web page took too long. Try again.');
    }
    const message = (error as Error)?.message || '';
    if (/^The web (request|page|search)/.test(message) || /refused|code \d/.test(message)) {
      throw error as Error;
    }
    throw new Error('The local web server could not be reached. Use npm run dev, or npm run build then npm run server.');
  } finally {
    clearTimeout(timer);
  }
};

/** Search the web and return a short list of pages. */
export const searchWeb = async (query: string, limit = 5): Promise<WebResult[]> => {
  const words = cleanQuery(query) || query.trim();
  if (!words) throw new Error('There were no search words.');
  const key = `search:${words}:${limit}`;
  const cached = fromCache<WebResult[]>(key);
  if (cached) return cached;

  const data = await request<{ results: WebResult[] }>(
    `/search?q=${encodeURIComponent(words)}&limit=${encodeURIComponent(String(limit))}`
  );
  const seen = new Set<string>();
  const results = (data.results || [])
    .filter((item) => item && item.title && isWebUrl(item.url) && !isSearchEngineUrl(item.url))
    .filter((item) => {
      if (seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    })
    .slice(0, limit);

  if (results.length === 0) throw new Error('The web search found no pages.');
  toCache(key, results);
  return results;
};

/** Read one web page and return its text. */
export const readPage = async (url: string): Promise<WebPage> => {
  const link = url.trim();
  if (!isWebUrl(link)) throw new Error('That is not a web link. Give a link that starts with http.');
  const key = `page:${link}`;
  const cached = fromCache<WebPage>(key);
  if (cached) return cached;

  const data = await request<WebPage>(`/read?url=${encodeURIComponent(link)}`);
  const text = (data.text || '').trim().slice(0, PAGE_CHARS);
  if (!text || text.length < 40) throw new Error('That page had no readable text.');

  const page: WebPage = { title: (data.title || link).trim(), url: link, text };
  toCache(key, page);
  return page;
};

/** True when the text holds a web link, so the assistant can offer to read it. */
export const linksIn = (text: string): string[] =>
  Array.from(new Set(text.match(/https?:\/\/[^\s)<>"]+/g) || [])).slice(0, 5);

export const webService = { searchWeb, readPage, linksIn, cleanQuery };
