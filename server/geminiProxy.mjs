/**
 * Local Gemini proxy and key store.
 *
 * The Gemini API keys stay on this computer, in data/.gemini-keys (readable by
 * your user only). The browser never receives a key. Every Gemini request
 * from the page goes to /api/gemini/... on this server; the server adds the
 * real key and sends the request to Google. Live voice uses a WebSocket proxy
 * on /api/gemini/ws/...
 */

import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';

const GOOGLE_ORIGIN = 'https://generativelanguage.googleapis.com';
const GOOGLE_WS_ORIGIN = 'wss://generativelanguage.googleapis.com';
const PREFIX = '/api/gemini';
const MAX_PROXY_BODY = 64 * 1024 * 1024;

let keysFile = '';
let storedKeys = [];
let activeIndex = 0;
const envKey = String(process.env.GEMINI_API_KEY || process.env.MYCOURT_GEMINI_KEY || '').trim();

const maskKey = (key) => {
  const text = String(key || '');
  const tail = text.slice(-4);
  return `****${tail}`;
};

const allKeys = () => {
  const list = storedKeys.filter((entry) => entry && entry.key);
  if (envKey) list.push({ id: '__env__', name: 'Server environment key', key: envKey });
  return list;
};

const activeKeyIndex = () => {
  const list = allKeys();
  if (list.length === 0) return -1;
  return activeIndex >= 0 && activeIndex < list.length ? activeIndex : 0;
};

const publicKeys = () => {
  const list = allKeys();
  const active = activeKeyIndex();
  return {
    keys: list.map((entry, index) => ({
      id: entry.id,
      name: entry.name,
      masked: maskKey(entry.key),
      active: index === active,
    })),
  };
};

const loadKeys = () => {
  storedKeys = [];
  activeIndex = 0;
  if (!keysFile) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(keysFile, 'utf8'));
    if (parsed && Array.isArray(parsed.keys)) {
      storedKeys = parsed.keys
        .filter((entry) => entry && typeof entry.key === 'string' && entry.key)
        .map((entry, index) => ({
          id: String(entry.id || `key-${index + 1}`),
          name: String(entry.name || `API ${index + 1}`),
          key: entry.key,
        }));
      activeIndex = Number.isInteger(parsed.activeIndex) ? parsed.activeIndex : 0;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`Could not read ${keysFile}: ${error.message}`);
  }
};

const saveStore = () => {
  if (!keysFile) return;
  fs.mkdirSync(path.dirname(keysFile), { recursive: true });
  const tempFile = `${keysFile}.tmp`;
  fs.writeFileSync(tempFile, `${JSON.stringify({ version: 1, keys: storedKeys, activeIndex }, null, 2)}\n`, {
    mode: 0o600,
  });
  fs.renameSync(tempFile, keysFile);
  try {
    fs.chmodSync(keysFile, 0o600);
  } catch {
    /* Windows keeps the file in the user profile */
  }
};

export const initGeminiProxy = ({ dataDir }) => {
  keysFile = path.join(dataDir, '.gemini-keys');
  loadKeys();
};

/** Replace the saved key list. A row without `key` keeps the key saved for that id. */
const setKeys = (rows) => {
  if (!Array.isArray(rows)) throw Object.assign(new Error('The key list is not valid.'), { statusCode: 400 });
  const previous = new Map(storedKeys.map((entry) => [entry.id, entry]));
  const next = [];
  rows.forEach((row, index) => {
    if (!row || typeof row !== 'object') return;
    const id = String(row.id || '').trim() || `key-${Date.now()}-${index + 1}`;
    if (id === '__env__') return;
    const typed = typeof row.key === 'string' ? row.key.trim() : '';
    const key = typed || previous.get(id)?.key || '';
    const name = String(row.name || '').trim().slice(0, 60) || `API ${index + 1}`;
    if (key) next.push({ id, name, key });
  });
  storedKeys = next;
  activeIndex = 0;
  saveStore();
  return publicKeys();
};

const errorJson = (res, status, message) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({ error: { code: status, message, status: status === 400 ? 'INVALID_ARGUMENT' : 'UNAVAILABLE' } }));
};

export const handleGeminiRequest = async (req, res, url) => {
  if (url.pathname === `${PREFIX}/keys`) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(publicKeys()));
      return;
    }
    if (req.method === 'POST') {
      try {
        const chunks = [];
        let total = 0;
        for await (const chunk of req) {
          total += chunk.length;
          if (total > 2 * 1024 * 1024) {
            errorJson(res, 413, 'The key list is too large.');
            return;
          }
          chunks.push(chunk);
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const result = setKeys(body.keys);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(result));
      } catch (error) {
        errorJson(res, error.statusCode || 400, error.message || 'The keys could not be saved.');
      }
      return;
    }
    res.statusCode = 405;
    res.end('Method not allowed');
    return;
  }

  if (!url.pathname.startsWith(`${PREFIX}/`)) {
    errorJson(res, 404, 'Not found.');
    return;
  }

  const list = allKeys();
  if (list.length === 0) {
    errorJson(res, 400, 'Add a Gemini API key in Settings to use the AI.');
    return;
  }

  const rest = url.pathname.slice(PREFIX.length) || '/';
  const target = new URL(GOOGLE_ORIGIN + rest);
  url.searchParams.forEach((value, name) => {
    if (name !== 'key') target.searchParams.set(name, value);
  });

  let body = null;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > MAX_PROXY_BODY) {
        errorJson(res, 413, 'The request is too large.');
        return;
      }
      chunks.push(chunk);
    }
    body = Buffer.concat(chunks);
  }

  const startedAt = activeKeyIndex();
  const tryOrder = [];
  for (let step = 0; step < list.length; step += 1) tryOrder.push((startedAt + step) % list.length);

  let forward = null;
  for (const index of tryOrder) {
    const headers = {};
    if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];
    if (req.headers.accept) headers.Accept = req.headers.accept;
    headers['x-goog-api-key'] = list[index].key;
    try {
      forward = await fetch(target, {
        method: req.method,
        headers,
        body: body && body.length ? body : undefined,
      });
    } catch (error) {
      errorJson(res, 502, error?.message || 'Could not reach the Gemini API.');
      return;
    }
    if ([401, 403, 429].includes(forward.status) && index !== tryOrder[tryOrder.length - 1]) {
      /* The key is bad or used up: try the next saved key. */
      try {
        await forward.arrayBuffer();
      } catch {
        /* ignore */
      }
      forward = null;
      continue;
    }
    activeIndex = index;
    break;
  }

  if (!forward) {
    errorJson(res, 502, 'Could not reach the Gemini API.');
    return;
  }

  res.statusCode = forward.status;
  res.setHeader('Content-Type', forward.headers.get('content-type') || 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  if (!forward.body) {
    res.end();
    return;
  }
  const stream = Readable.fromWeb(forward.body);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
};

/* --------------------------- Live voice WebSocket ------------------------- */

const wss = new WebSocketServer({ noServer: true });

export const handleGeminiUpgrade = (req, socket, head) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (!url.pathname.startsWith(`${PREFIX}/ws/`)) return false;
  const list = allKeys();
  if (list.length === 0) {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return true;
  }
  wss.handleUpgrade(req, socket, head, (client) => {
    const wsPath = url.pathname.slice(PREFIX.length);
    const upstream = new URL(GOOGLE_WS_ORIGIN + wsPath);
    url.searchParams.forEach((value, name) => {
      if (name !== 'key' && name !== 'access_token') upstream.searchParams.set(name, value);
    });
    upstream.searchParams.set('key', list[activeKeyIndex()].key);

    let upstreamWs;
    try {
      upstreamWs = new WebSocket(upstream.toString(), { maxPayload: 64 * 1024 * 1024 });
    } catch {
      try {
        client.close(1011);
      } catch {
        /* ignore */
      }
      return;
    }

    let upstreamOpen = false;
    const queue = [];
    client.on('message', (data, isBinary) => {
      if (upstreamOpen && upstreamWs.readyState === WebSocket.OPEN) upstreamWs.send(data, { binary: isBinary });
      else queue.push([data, isBinary]);
    });
    upstreamWs.on('open', () => {
      upstreamOpen = true;
      queue.splice(0).forEach(([data, isBinary]) => {
        if (upstreamWs.readyState === WebSocket.OPEN) upstreamWs.send(data, { binary: isBinary });
      });
    });
    upstreamWs.on('message', (data, isBinary) => {
      if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
    });
    upstreamWs.on('close', (code) => {
      try {
        client.close(code >= 1000 && code <= 4999 ? code : 1000);
      } catch {
        /* ignore */
      }
    });
    upstreamWs.on('error', () => {
      try {
        client.close(1011);
      } catch {
        /* ignore */
      }
    });
    client.on('close', () => {
      try {
        upstreamWs.close();
      } catch {
        /* ignore */
      }
    });
    client.on('error', () => {
      try {
        upstreamWs.close();
      } catch {
        /* ignore */
      }
    });
  });
  return true;
};
