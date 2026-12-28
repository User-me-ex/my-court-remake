/**
 * Our own web reading.
 *
 * Nothing here uses a third-party reader, proxy or API key:
 *  - pages are downloaded with Node's built-in fetch and turned into plain
 *    text by the small HTML reader below;
 *  - search results are scraped straight from public results pages by our own
 *    parsers (DuckDuckGo Lite first, Bing and Google News feeds as fallbacks).
 *
 * It runs inside the one server in server/index.mjs.
 * Pages that need JavaScript are rendered with the Chrome/Edge already on this
 * computer (server/render.mjs).
 */

import { browserLocation, hasBrowser, renderPage } from './render.mjs';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FETCH_TIMEOUT_MS = 15000;
const MAX_BYTES = 2_500_000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_REDIRECTS = 5;

const cache = new Map();

const fromCache = (key) => {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.value;
};

const toCache = (key, value) => {
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 200) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
};

/* ------------------------------------------------------------------ */
/* URL safety                                                          */
/* ------------------------------------------------------------------ */

const isHttpUrl = (value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const isPrivateHost = (hostname) => {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === '::1' || host === '::' || host === '0:0:0:0:0:0:0:1') return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (host.includes(':')) {
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return true;
  }
  return false;
};

/* ------------------------------------------------------------------ */
/* Fetching                                                            */
/* ------------------------------------------------------------------ */

/** Fetch with a timeout, a size cap, and a check on every redirect hop. */
const download = async (url, accept = 'text/html,application/xhtml+xml,*/*;q=0.8') => {
  if (!isHttpUrl(url)) {
    const error = new Error('That is not a web link. Give a link that starts with http.');
    error.status = 400;
    throw error;
  }
  let current = url;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const parsed = new URL(current);
      if (isPrivateHost(parsed.hostname)) {
        const error = new Error('Only public web pages can be opened.');
        error.status = 403;
        throw error;
      }
      const response = await fetch(current, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: accept,
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
        current = new URL(response.headers.get('location'), current).href;
        continue;
      }
      if (!response.ok) {
        const error = new Error(`The page answered with code ${response.status}.`);
        error.status = response.status;
        throw error;
      }
      const declared = Number(response.headers.get('content-length') || 0);
      if (declared > MAX_BYTES) {
        throw new Error('That page is too large to read.');
      }
      const chunks = [];
      let total = 0;
      if (response.body) {
        for await (const chunk of response.body) {
          total += chunk.length;
          if (total > MAX_BYTES) break;
          chunks.push(chunk);
        }
      } else {
        const buffer = Buffer.from(await response.arrayBuffer());
        total = buffer.length;
        chunks.push(buffer);
      }
      const buffer = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).subarray(0, MAX_BYTES);
      return {
        status: response.status,
        contentType: (response.headers.get('content-type') || '').toLowerCase(),
        buffer,
        finalUrl: current,
      };
    }
    throw new Error('Too many redirects.');
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('The web page took too long. Try again.');
    if (typeof error?.status === 'number') throw error;
    if (/Too many redirects|not a web link|Only public|too large/.test(error?.message || '')) {
      if (!error.status) error.status = 400;
      throw error;
    }
    const wrapped = new Error('The web page could not be opened. Check your internet connection and the link.');
    wrapped.status = 502;
    throw wrapped;
  } finally {
    clearTimeout(timer);
  }
};

/** Figure out the page charset from the header or the first bytes of HTML. */
const charsetOf = (contentType, buffer) => {
  const fromHeader = contentType.match(/charset=['"]?([\w-]+)/i);
  if (fromHeader) return fromHeader[1];
  const head = buffer.subarray(0, 4096).toString('latin1');
  const fromMeta =
    head.match(/<meta[^>]+charset=['"]?([\w-]+)/i) ||
    head.match(/<meta[^>]+content=['"][^'"]*charset=([\w-]+)/i);
  return fromMeta ? fromMeta[1] : 'utf-8';
};

const decodeBuffer = (buffer, contentType) => {
  const label = charsetOf(contentType, buffer);
  try {
    return new TextDecoder(label).decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
};

/* ------------------------------------------------------------------ */
/* HTML -> text                                                        */
/* ------------------------------------------------------------------ */

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '-',
  mdash: '-',
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  hellip: '...',
  copy: '(c)',
  reg: '(R)',
  trade: '(TM)',
  middot: '-',
  bull: '-',
  eacute: 'e',
  egrave: 'e',
  agrave: 'a',
  ccedil: 'c',
  uuml: 'u',
  ouml: 'o',
  auml: 'a',
  szlig: 'ss',
};

const decodeEntities = (text) =>
  text.replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]+);/gi, (match, code) => {
    if (code[0] === '#') {
      const value =
        code[1] === 'x' || code[1] === 'X'
          ? parseInt(code.slice(2), 16)
          : parseInt(code.slice(1), 10);
      if (Number.isFinite(value) && value > 0 && value <= 0x10ffff) return String.fromCodePoint(value);
      return ' ';
    }
    const found = NAMED_ENTITIES[code.toLowerCase()];
    return found === undefined ? match : found;
  });

const stripTags = (html) =>
  decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]*>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();

const dropBlocks = (html, tags) =>
  tags.reduce(
    (text, tag) =>
      text.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi'), ' '),
    html
  );

const pickMainBlock = (html) => {
  const candidates = [];
  const patterns = [/<article\b[^>]*>[\s\S]*?<\/article>/gi, /<main\b[^>]*>[\s\S]*?<\/main>/gi];
  for (const pattern of patterns) {
    const matches = html.match(pattern) || [];
    matches.forEach((block) => candidates.push(block));
  }
  let best = '';
  let bestLength = 0;
  for (const block of candidates) {
    const length = stripTags(block).length;
    if (length > bestLength) {
      best = block;
      bestLength = length;
    }
  }
  return bestLength >= 400 ? best : '';
};

const htmlToText = (html) => {
  let body = html.replace(/<!--[\s\S]*?-->/g, ' ');
  body = dropBlocks(body, [
    'script',
    'style',
    'noscript',
    'template',
    'svg',
    'canvas',
    'iframe',
    'form',
    'nav',
    'header',
    'footer',
    'aside',
    'dialog',
    'button',
    'select',
  ]);
  const main = pickMainBlock(body);
  if (main) body = main;

  body = body
    .replace(/<h[1-6]\b[^>]*>/gi, '\n\n## ')
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|main|blockquote|pre|tr|ul|ol|table|dl|dt|dd|figure|figcaption)>/gi, '\n')
    .replace(/<[^>]*>/g, '');

  body = decodeEntities(body)
    .replace(/\r/g, '')
    .replace(/[\u00a0\u200b\ufeff]/g, ' ')
    .replace(/[ \t\f\v]+/g, ' ');

  const lines = body
    .split('\n')
    .map((line) => line.replace(/^\s+|\s+$/g, ''))
    .filter((line, index, array) => {
      if (!line) return true;
      if (line === '|' || /^([-|]\s*)+$/.test(line)) return false;
      return !(index > 0 && line === array[index - 1]);
    });

  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

const titleOfHtml = (html) => {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (title && stripTags(title[1])) return stripTags(title[1]);
  const og = html.match(/<meta[^>]+property=['"]og:title['"][^>]+content=['"]([^'"]+)['"]/i);
  if (og) return decodeEntities(og[1]).trim();
  return '';
};

/* ------------------------------------------------------------------ */
/* Reading a page                                                      */
/* ------------------------------------------------------------------ */

const MIN_STATIC_CHARS = 300;
const RENDER_DISABLED = () => process.env.MYCOURT_RENDER === 'off';

export const readPage = async (url) => {
  const link = String(url || '').trim();
  if (!isHttpUrl(link)) {
    const error = new Error('That is not a web link. Give a link that starts with http.');
    error.status = 400;
    throw error;
  }
  const key = `page:${link}`;
  const cached = fromCache(key);
  if (cached) return cached;

  const publicPage = !isPrivateHost(new URL(link).hostname);
  const canRender = publicPage && !RENDER_DISABLED() && hasBrowser();

  let title = '';
  let text = '';
  let failure = null;

  try {
    const { contentType, buffer } = await download(link);
    const looksHtml = !contentType || /html|xml/.test(contentType);
    if (looksHtml) {
      const html = decodeBuffer(buffer, contentType);
      title = titleOfHtml(html);
      text = decodeEntities(htmlToText(html));
    } else if (/^text\/|json/.test(contentType)) {
      text = decodeBuffer(buffer, contentType).trim();
    } else {
      const error = new Error('That link is not a readable page. It may be a file or an image.');
      error.status = 415;
      throw error;
    }
  } catch (error) {
    failure = error;
  }

  /* JavaScript-heavy pages (or pages that refused a plain request) are read with the local browser. */
  const tooLittle = !text || text.length < MIN_STATIC_CHARS;
  const worthRendering = canRender && failure?.status !== 415 && (failure || tooLittle);
  if (worthRendering) {
    try {
      const rendered = await renderPage(link);
      if (rendered.text && rendered.text.length > text.length) {
        title = rendered.title || title;
        text = rendered.text;
        failure = null;
      }
    } catch {
      /* fall back to the plain page below */
    }
  }

  if (failure) throw failure;
  if (!text || text.length < 40) {
    const error = new Error('That page had no readable text.');
    error.status = 422;
    throw error;
  }

  const page = { title: title || link, url: link, text: text.slice(0, 40000) };
  toCache(key, page);
  return page;
};

/* ------------------------------------------------------------------ */
/* Search engines                                                      */
/* ------------------------------------------------------------------ */

const SEARCH_HOSTS =
  /(^|\.)(google\.[a-z.]+|bing\.com|search\.google|duckduckgo\.com|yahoo\.com|yandex\.[a-z.]+|baidu\.com|seznam\.cz|seznam\.com)$/i;
const NEWS_HOSTS = /(^|\.)news\.google\.com$/i;

const isSearchPage = (value) => {
  try {
    const parsed = new URL(value);
    if (NEWS_HOSTS.test(parsed.hostname)) return false;
    if (!SEARCH_HOSTS.test(parsed.hostname)) return false;
    return parsed.pathname === '/' || /^\/(xhtml\/)?(search|web)/i.test(parsed.pathname);
  } catch {
    return false;
  }
};

const isHomePage = (value) => {
  try {
    const parsed = new URL(value);
    return (parsed.pathname === '/' || parsed.pathname === '') && !parsed.search;
  } catch {
    return false;
  }
};

const normalizeUrl = (href) => {
  if (!href) return '';
  let link = decodeEntities(href).trim();
  if (link.startsWith('//')) link = `https:${link}`;
  if (!isHttpUrl(link)) return '';
  return link;
};

/* DuckDuckGo Lite: clean HTML with result-link / result-snippet classes. */
const searchDuckDuckGo = async (query, limit) => {
  const { buffer } = await download(
    `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`,
    'text/html'
  );
  const html = decodeBuffer(buffer, 'text/html');
  if (/anomaly|challenge|captcha/i.test(html.slice(0, 3000)) && !html.includes('result-link')) {
    return [];
  }
  const results = [];
  const linkPattern = /<a\b[^>]*class=['"]result-link['"][^>]*>[\s\S]*?<\/a>/gi;
  const anchors = [...html.matchAll(linkPattern)];
  for (const match of anchors) {
    if (results.length >= limit) break;
    const tag = match[0].match(/<a\b[^>]*>/i)?.[0] || '';
    const href = tag.match(/href=['"]([^'"]+)['"]/i)?.[1] || '';
    let url = '';
    try {
      const parsed = new URL(normalizeUrl(href));
      url = normalizeUrl(parsed.searchParams.get('uddg') || parsed.href);
    } catch {
      url = normalizeUrl(href);
    }
    const title = stripTags(match[0]);
    const after = html.slice(match.index + match[0].length, match.index + match[0].length + 2400);
    const snippetMatch = after.match(/class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/i);
    const snippet = snippetMatch ? stripTags(snippetMatch[1]).slice(0, 260) : '';
    if (url && title) results.push({ title, url, snippet });
  }
  return results;
};

const parseRssItems = (xml) =>
  [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((match) => {
    const item = match[1];
    const title = stripTags((item.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const link = decodeEntities((item.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '').trim();
    const description = stripTags((item.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || '');
    return { title, url: normalizeUrl(link), snippet: description.slice(0, 260) };
  });

/* Bing RSS feed. */
const searchBing = async (query, limit) => {
  const { buffer } = await download(
    `https://www.bing.com/search?format=rss&cc=us&setlang=en&q=${encodeURIComponent(query)}`,
    'application/rss+xml,application/xml,text/xml'
  );
  const xml = decodeBuffer(buffer, 'application/xml');
  return parseRssItems(xml)
    .filter((item) => item.url && item.title)
    .slice(0, limit);
};

/* Google News RSS feed, good for news questions. */
const searchGoogleNews = async (query, limit) => {
  const { buffer } = await download(
    `https://news.google.com/rss/search?hl=en-US&gl=US&ceid=US:en&q=${encodeURIComponent(query)}`,
    'application/rss+xml,application/xml,text/xml'
  );
  const xml = decodeBuffer(buffer, 'application/xml');
  return parseRssItems(xml)
    .filter((item) => item.url && item.title)
    .slice(0, limit);
};

/* Seznam HTML results: heading anchors carry data-e-a="heading". */
const searchSeznam = async (query, limit) => {
  const { buffer } = await download(
    `https://search.seznam.cz/?q=${encodeURIComponent(query)}`,
    'text/html'
  );
  const html = decodeBuffer(buffer, 'text/html');
  const results = [];
  const headingPattern = /<h3\b[^>]*>[\s\S]*?<a\b[^>]*data-e-a="heading"[^>]*>[\s\S]*?<\/a>[\s\S]*?<\/h3>/gi;
  for (const match of html.matchAll(headingPattern)) {
    if (results.length >= limit) break;
    const tag = match[0].match(/<a\b[^>]*data-e-a="heading"[^>]*>/i)?.[0] || '';
    const url = normalizeUrl(tag.match(/href=['"]([^'"]+)['"]/i)?.[1] || '');
    const title = stripTags(match[0].replace(/^<h3\b[^>]*>/i, '').replace(/<\/h3>$/i, ''));
    const after = html.slice(match.index + match[0].length, match.index + match[0].length + 3000);
    const snippetMatch = after.match(/class="[^"]*e69e8d[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const snippet = snippetMatch ? stripTags(snippetMatch[1]).slice(0, 260) : '';
    if (url && title) results.push({ title, url, snippet });
  }
  return results;
};

const mergeResults = (base, extra, limit) => {
  const seen = new Set(base.map((item) => item.url));
  const merged = [...base];
  for (const item of extra) {
    if (merged.length >= limit) break;
    if (seen.has(item.url) || isSearchPage(item.url)) continue;
    seen.add(item.url);
    merged.push(item);
  }
  return merged;
};

/** Search the web and return a short list of pages. */
export const searchWeb = async (query, limit = 5) => {
  const words = String(query || '').trim();
  if (!words) {
    const error = new Error('There were no search words.');
    error.status = 400;
    throw error;
  }
  const cappedLimit = Math.max(1, Math.min(10, Number(limit) || 5));
  const key = `search:${words}:${cappedLimit}`;
  const cached = fromCache(key);
  if (cached) return cached;

  const engines = [searchDuckDuckGo, searchSeznam, searchBing];
  let results = [];

  for (const engine of engines) {
    if (results.length >= cappedLimit) break;
    try {
      const found = (await engine(words, cappedLimit + 2)).filter((item) => !isSearchPage(item.url));
      results = mergeResults(results, found, cappedLimit);
    } catch {
      /* try the next engine */
    }
  }

  const specific = results.filter((item) => !isHomePage(item.url));
  if (results.length < Math.min(cappedLimit, 3)) {
    try {
      const news = await searchGoogleNews(words, cappedLimit);
      results = mergeResults(specific, news, cappedLimit);
    } catch {
      /* the results already found are still used */
    }
  }
  if (results.length === 0) results = specific.slice(0, cappedLimit);
  if (results.length === 0) {
    const error = new Error('The web search found no pages.');
    error.status = 502;
    throw error;
  }

  const trimmed = results.slice(0, cappedLimit);
  toCache(key, trimmed);
  return trimmed;
};

/* ------------------------------------------------------------------ */
/* HTTP middleware (shared by Vite dev and the Node server)            */
/* ------------------------------------------------------------------ */

const sendJson = (res, status, body) => {
  const data = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(data);
};

export const webMiddleware = (req, res, next) => {
  const rawUrl = req.url || '';
  if (!rawUrl.startsWith('/api/web/')) {
    if (typeof next === 'function') return next();
    res.statusCode = 404;
    return res.end('Not found');
  }
  const url = new URL(rawUrl, 'http://localhost');
  const route = url.pathname.slice('/api/web/'.length);
  const run = async () => {
    try {
      if (route === 'search') {
        const results = await searchWeb(url.searchParams.get('q') || '', Number(url.searchParams.get('limit')) || 5);
        sendJson(res, 200, { results });
        return;
      }
      if (route === 'read') {
        const page = await readPage(url.searchParams.get('url') || '');
        sendJson(res, 200, page);
        return;
      }
      if (route === 'status') {
        sendJson(res, 200, {
          ok: true,
          browser: hasBrowser(),
          browserPath: browserLocation() || null,
          render: !RENDER_DISABLED() && hasBrowser(),
        });
        return;
      }
      sendJson(res, 404, { error: 'Unknown web route.' });
    } catch (error) {
      const status = typeof error?.status === 'number' ? (error.status === 404 ? 502 : error.status) : 502;
      sendJson(res, status >= 400 && status < 600 ? status : 502, {
        error: error?.message || 'The web request failed.',
      });
    }
  };
  run();
};

/* Small command line tester: node server/web.mjs search "query" | read <url> */
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).href) {
  const [, , action, ...rest] = process.argv;
  const arg = rest.join(' ');
  const task =
    action === 'search'
      ? searchWeb(arg, 5)
      : action === 'read'
        ? readPage(arg)
        : Promise.reject(new Error('Use: node server/web.mjs search "query" | read <url>'));
  task
    .then((value) => {
      if (Array.isArray(value)) {
        value.forEach((item, index) => {
          console.log(`${index + 1}. ${item.title}\n   ${item.url}\n   ${item.snippet}`);
        });
      } else {
        console.log(`${value.title}\n${value.url}\n\n${value.text.slice(0, 1200)}`);
      }
    })
    .catch((error) => {
      console.error('ERROR:', error.message);
      process.exitCode = 1;
    });
}
