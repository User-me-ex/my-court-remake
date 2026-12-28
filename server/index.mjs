/**
 * The one My Court server: the app, the API and our own web fetcher all on a
 * single port.
 *
 *   npm run dev                      ->  http://localhost:3000 (Vite live reload inside this server)
 *   npm run build && npm start       ->  http://localhost:8791 (serves dist/)
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webMiddleware } from './web.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', 'dist');
const devMode = process.argv.includes('--dev') || process.env.NODE_ENV === 'development';

/* --------------------------- Local-only access ---------------------------- */
/**
 * This app keeps your own case data on your own computer, so it listens on
 * loopback only: other machines on the network cannot open it. Set HOST to
 * share it on purpose (for example HOST=0.0.0.0 to test from a phone).
 */
const isLoopbackName = (name) => /^(127\.0\.0\.1|localhost|\[?::1\]?)$/i.test(String(name || '').trim());
const host = process.env.HOST || '127.0.0.1';
const sharedOnPurpose = Boolean(process.env.HOST) && !isLoopbackName(process.env.HOST);

/* ------------------------------- Port choice ------------------------------ */
const preferredPort = Number(process.env.PORT) || (devMode ? 3000 : 8791);
const PORT_TRIES = 20;

/** True when nothing else uses this port on the chosen host. */
const isPortFree = (value) =>
  new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(value, host);
  });

/** Use the preferred port, or the next free port when another app holds it. */
let port = preferredPort;
for (let step = 0; step < PORT_TRIES; step += 1) {
  if (await isPortFree(port)) break;
  port += 1;
}

/** The Host header and the Origin header must name this app (blocks DNS rebinding). */
const allowedHosts = new Set();
const allowedOrigins = new Set();
const addLocalName = (name) => {
  allowedHosts.add(name);
  allowedHosts.add(`${name}:${port}`);
  allowedOrigins.add(`http://${name}:${port}`);
};
['localhost', '127.0.0.1', '[::1]'].forEach(addLocalName);
if (sharedOnPurpose) addLocalName(host.toLowerCase());

const hostHeaderAllowed = (value) =>
  sharedOnPurpose || (typeof value === 'string' && allowedHosts.has(value.trim().toLowerCase()));
const originAllowed = (value) =>
  sharedOnPurpose || (typeof value === 'string' && allowedOrigins.has(value.trim().toLowerCase()));

/**
 * The development server adds its own inline scripts and reads them with eval,
 * so only the development mode allows that. The built app carries no inline
 * script, so the production policy is strict.
 */
const SCRIPT_SRC = devMode
  ? "'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:"
  : "'self' 'wasm-unsafe-eval' blob:";

/** Headers that every answer carries. */
const applySecurityHeaders = (res) => {
  const csp = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    `script-src ${SCRIPT_SRC}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "connect-src 'self' ws: wss: https:",
  ].join('; ');
  res.setHeader('Content-Security-Policy', csp);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(), usb=(), payment=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const refuse = (res, status, message) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(message);
};

/**
 * Every request must name this app in Host, and every change (POST, PUT,
 * DELETE) must come from this app's own page. A random web page cannot then
 * read or change your data through your browser.
 */
const requestAllowed = (req) => {
  if (!hostHeaderAllowed(req.headers.host)) return false;
  if (SAFE_METHODS.has((req.method || 'GET').toUpperCase())) return true;
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  if (origin && !originAllowed(origin)) return false;
  return true;
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const serveStatic = (req, res, pathname) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.end('Method not allowed');
    return;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.statusCode = 400;
    res.end('Bad request');
    return;
  }
  const relative = decoded.replace(/^\/+/, '');
  let file = path.resolve(root, relative);
  if (file !== root && !file.startsWith(root + path.sep)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }
  let stat = null;
  try {
    stat = fs.statSync(file);
  } catch {
    stat = null;
  }
  if (!stat || stat.isDirectory()) {
    if (path.extname(file)) {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }
    file = path.join(root, 'index.html');
    try {
      stat = fs.statSync(file);
    } catch {
      res.statusCode = 404;
      res.end('The app is not built yet. Run: npm run build');
      return;
    }
  }
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  res.statusCode = 200;
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Length', stat.size);
  if (file.includes(`${path.sep}assets${path.sep}`)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (file.endsWith(`${path.sep}index.html`) || file.endsWith(`${path.sep}sw.js`) || file.endsWith(`${path.sep}version.json`)) {
    res.setHeader('Cache-Control', 'no-cache');
  }
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(file).pipe(res);
};

/* ----------------------------- App data storage ---------------------------- */
/**
 * The app keeps its SQLite database in the app folder (data/my-court.db),
 * not in browser storage. The browser loads the file at start and uploads it
 * after each change.
 */
const dataDir = process.env.MYCOURT_DATA_DIR
  ? path.resolve(process.env.MYCOURT_DATA_DIR)
  : path.resolve(here, '..', 'data');
const dbFile = path.join(dataDir, 'my-court.db');
const MAX_DB_BYTES = 128 * 1024 * 1024;
let writeQueue = Promise.resolve();

const readRequestBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_DB_BYTES) {
        reject(Object.assign(new Error('The database is too large.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });

/* ------------------------- Database encryption --------------------------- */
/**
 * The database is encrypted on disk with AES-256-GCM.
 * The key lives next to it in data/.my-court.key (readable by your user
 * only), or in MYCOURT_DB_KEY as 64 hex characters. Keep the key with your
 * backups: the database cannot be opened without it.
 */
const DB_MAGIC = Buffer.from('MYCOURTD1', 'ascii');
const keyFile = path.join(dataDir, '.my-court.key');
let dbKey = null;

const loadDbKey = async () => {
  if (dbKey) return dbKey;
  const fromEnv = process.env.MYCOURT_DB_KEY;
  if (fromEnv) {
    const raw = fromEnv.trim();
    const buffer = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (buffer.length !== 32) {
      throw Object.assign(new Error('MYCOURT_DB_KEY must be 32 bytes: 64 hex characters or base64.'), { statusCode: 500 });
    }
    dbKey = buffer;
    return dbKey;
  }
  let saved = null;
  try {
    saved = (await fs.promises.readFile(keyFile, 'utf8')).trim();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (saved) {
    const buffer = Buffer.from(saved, 'hex');
    if (buffer.length !== 32) {
      throw Object.assign(new Error(`The database key in ${keyFile} is damaged.`), { statusCode: 500 });
    }
    dbKey = buffer;
    return dbKey;
  }
  await fs.promises.mkdir(dataDir, { recursive: true });
  const created = crypto.randomBytes(32);
  await fs.promises.writeFile(keyFile, `${created.toString('hex')}\n`, { mode: 0o600 });
  await fs.promises.chmod(keyFile, 0o600).catch(() => undefined);
  console.log(`Created a new database key: ${keyFile}`);
  dbKey = created;
  return dbKey;
};

const isEncryptedDb = (bytes) => bytes.length > DB_MAGIC.length + 28 && bytes.subarray(0, DB_MAGIC.length).equals(DB_MAGIC);

const encryptDb = (bytes, key) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([DB_MAGIC, iv, cipher.getAuthTag(), body]);
};

const decryptDb = (bytes, key) => {
  try {
    const iv = bytes.subarray(DB_MAGIC.length, DB_MAGIC.length + 12);
    const tag = bytes.subarray(DB_MAGIC.length + 12, DB_MAGIC.length + 28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(bytes.subarray(DB_MAGIC.length + 28)), decipher.final()]);
  } catch {
    throw Object.assign(
      new Error('The database could not be decrypted. The key and the database file must belong together.'),
      { statusCode: 500 }
    );
  }
};

/** Read the database and hand back plain SQLite bytes (old plain files still work). */
const readDatabase = async () => {
  const bytes = await fs.promises.readFile(dbFile);
  if (!isEncryptedDb(bytes)) return bytes;
  return decryptDb(bytes, await loadDbKey());
};

const writeDatabase = (bytes) => {
  const job = writeQueue.catch(() => undefined).then(async () => {
    await fs.promises.mkdir(dataDir, { recursive: true });
    const sealed = encryptDb(bytes, await loadDbKey());
    const tempFile = `${dbFile}.tmp`;
    await fs.promises.writeFile(tempFile, sealed, { mode: 0o600 });
    try {
      await fs.promises.rename(tempFile, dbFile);
    } catch {
      // Windows can block a rename for a moment while another program reads the file.
      await new Promise((resolve) => setTimeout(resolve, 100));
      await fs.promises.rename(tempFile, dbFile);
    }
    await fs.promises.chmod(dbFile, 0o600).catch(() => undefined);
  });
  writeQueue = job.then(() => undefined, () => undefined);
  return job;
};

const handleDataRequest = async (req, res) => {
  try {
    if (req.method === 'GET' || req.method === 'HEAD') {
      let plain = null;
      try {
        plain = await readDatabase();
      } catch (error) {
        if (error.code === 'ENOENT') {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end('No database yet');
          return;
        }
        throw error;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', plain.length);
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(plain);
      return;
    }
    if (req.method === 'PUT' || req.method === 'POST') {
      const bytes = await readRequestBody(req);
      await writeDatabase(bytes);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, bytes: bytes.length }));
      return;
    }
    res.statusCode = 405;
    res.end('Method not allowed');
  } catch (error) {
    res.statusCode = error.statusCode || 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: false, error: error.message || 'Storage error' }));
  }
};

let vite = null;

const server = http.createServer((req, res) => {
  applySecurityHeaders(res);
  if (!requestAllowed(req)) {
    refuse(res, 403, 'Blocked: this app answers only to its own page on this computer.');
    return;
  }
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname === '/api/storage/db') {
    void handleDataRequest(req, res);
    return;
  }
  if (url.pathname.startsWith('/api/web/')) {
    webMiddleware(req, res);
    return;
  }
  if (vite) {
    vite.middlewares(req, res, () => {
      res.statusCode = 404;
      res.end('Not found');
    });
    return;
  }
  if (!fs.existsSync(root)) {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('The app is not built yet. Run: npm run build');
    return;
  }
  serveStatic(req, res, url.pathname);
});

if (devMode) {
  const { createServer } = await import('vite');
  vite = await createServer({
    server: {
      middlewareMode: true,
      hmr: { server },
    },
    appType: 'spa',
  });
}

server.on('error', (error) => {
  if (error?.code === 'EADDRINUSE') {
    console.error(`Port ${port} is busy. Set PORT to another number and start again.`);
    console.error(`Example: PORT=4100 npm run dev`);
  } else {
    console.error('The server stopped:', error);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  const where = sharedOnPurpose ? `http://${host}:${port}` : `http://localhost:${port}`;
  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, so the app uses port ${port}.`);
  }
  console.log(`My Court is running at ${where}${devMode ? ' (development)' : ''}`);
  console.log(`Listening on ${host} only. Database: ${dbFile} (encrypted)`);
});
