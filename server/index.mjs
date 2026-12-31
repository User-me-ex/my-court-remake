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
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isSea, getRawAsset } from 'node:sea';
import { webMiddleware } from './web.mjs';
import { handleGeminiRequest, handleGeminiUpgrade, initGeminiProxy } from './geminiProxy.mjs';

/** The folder of this file. In the packed .exe there is no file path, so use the start folder. */
const here = (() => {
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return process.cwd();
  }
})();
const devMode = process.argv.includes('--dev') || process.env.NODE_ENV === 'development';
const runningAsExe = isSea();

/* ------------------------- Running as one .exe file ----------------------- */
/**
 * The .exe holds the built app as packed files. On the first start of a new
 * build, copy them into a folder on this computer and serve the app from there.
 * The folder name holds a fingerprint of the files, so a new .exe never mixes
 * with an old copy.
 */
const unpackPackedApp = () => {
  if (!runningAsExe) return null;
  let list;
  try {
    list = JSON.parse(Buffer.from(getRawAsset('manifest')).toString('utf8'));
  } catch {
    return null;
  }
  const hash = crypto.createHash('sha256');
  const files = list.map(([name, key]) => {
    const data = Buffer.from(getRawAsset(key));
    hash.update(name).update(data);
    return [name, data];
  });
  const stamp = hash.digest('hex').slice(0, 12);
  const localBase = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const parent = path.join(localBase, 'my-court');
  const target = path.join(parent, `app-${stamp}`);
  if (fs.existsSync(path.join(target, 'index.html'))) return target;
  const temp = `${target}.new-${process.pid}`;
  fs.rmSync(temp, { recursive: true, force: true });
  for (const [name, data] of files) {
    const file = path.join(temp, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  }
  fs.rmSync(target, { recursive: true, force: true });
  fs.renameSync(temp, target);
  for (const entry of fs.readdirSync(parent)) {
    if (!entry.startsWith('app-') || entry === path.basename(target) || entry.includes('.new-')) continue;
    try {
      fs.rmSync(path.join(parent, entry), { recursive: true, force: true });
    } catch {
      /* an old copy is still open: keep it, the next start removes it */
    }
  }
  return target;
};

const packedApp = unpackPackedApp();
const root = packedApp || path.resolve(here, '..', 'dist');

/** Open the app in the browser that the computer already has. */
const openBrowser = (url) => {
  try {
    const open = (command, args) =>
      spawn(command, args, { detached: true, stdio: 'ignore' }).unref();
    if (process.platform === 'win32') open('cmd', ['/c', 'start', '', url]);
    else if (process.platform === 'darwin') open('open', [url]);
    else open('xdg-open', [url]);
  } catch {
    /* the address is also printed below */
  }
};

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
const choosePort = async () => {
  for (let step = 0; step < PORT_TRIES; step += 1) {
    if (await isPortFree(port)) return;
    port += 1;
  }
};

/** The Host header and the Origin header must name this app (blocks DNS rebinding). */
const allowedHosts = new Set();
const allowedOrigins = new Set();
const addLocalName = (name) => {
  allowedHosts.add(name);
  allowedHosts.add(`${name}:${port}`);
  allowedOrigins.add(`http://${name}:${port}`);
};
/** Call again after choosePort(), because the port can change. */
const buildAllowedNames = () => {
  allowedHosts.clear();
  allowedOrigins.clear();
  ['localhost', '127.0.0.1', '[::1]'].forEach(addLocalName);
  if (sharedOnPurpose) addLocalName(host.toLowerCase());
};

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
    /* Local model servers (Ollama, LM Studio) listen on a loopback address and a port of their own. */
    "connect-src 'self' ws: wss: https: http://127.0.0.1:* http://localhost:* http://[::1]:*",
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
  : runningAsExe
    ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'my-court')
    : path.resolve(here, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });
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
 *
 * The key file has two forms:
 *   - plain: 64 hex characters, no password;
 *   - protected: JSON with the database key encrypted (AES-256-GCM) by a key
 *     made from the database password with scrypt. The password itself is
 *     never saved. A protected key file means the app asks for the password
 *     before it opens the database.
 */
const DB_MAGIC = Buffer.from('MYCOURTD1', 'ascii');
const KEY_MAGIC = 'MYCOURTKEY2';
const keyFile = path.join(dataDir, '.my-court.key');
initGeminiProxy({ dataDir });
let dbKey = null;

const scryptKey = (password, salt) =>
  crypto.scryptSync(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

const wrapKey = (key, password) => {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', scryptKey(password, salt), iv);
  const sealed = Buffer.concat([cipher.update(key), cipher.final()]);
  return `${JSON.stringify({
    magic: KEY_MAGIC,
    kdf: 'scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    key: sealed.toString('base64'),
  })}\n`;
};

const parseKeyFile = (text) => {
  const trimmed = (text || '').trim();
  if (!trimmed) return { kind: 'bad' };
  if (trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed);
      if (data?.magic !== KEY_MAGIC || data?.kdf !== 'scrypt') return { kind: 'bad' };
      return { kind: 'wrapped', data };
    } catch {
      return { kind: 'bad' };
    }
  }
  const raw = Buffer.from(trimmed, 'hex');
  return raw.length === 32 ? { kind: 'plain', key: raw } : { kind: 'bad' };
};

/** Open a protected key with the password. Null means the password is wrong. */
const unwrapKey = (data, password) => {
  if (typeof password !== 'string' || !password) return null;
  try {
    const salt = Buffer.from(String(data.salt), 'base64');
    const iv = Buffer.from(String(data.iv), 'base64');
    const tag = Buffer.from(String(data.tag), 'base64');
    const body = Buffer.from(String(data.key), 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', scryptKey(password, salt), iv);
    decipher.setAuthTag(tag);
    const key = Buffer.concat([decipher.update(body), decipher.final()]);
    return key.length === 32 ? key : null;
  } catch {
    return null;
  }
};

/** Read the key file. Returns null before the first key is made. */
const readKeyFile = async () => {
  let text = null;
  try {
    text = await fs.promises.readFile(keyFile, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return text === null ? null : parseKeyFile(text);
};

const saveKeyFile = async (text) => {
  await fs.promises.mkdir(dataDir, { recursive: true });
  const tempFile = `${keyFile}.tmp`;
  await fs.promises.writeFile(tempFile, text, { mode: 0o600 });
  try {
    await fs.promises.rename(tempFile, keyFile);
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await fs.promises.rename(tempFile, keyFile);
  }
  await fs.promises.chmod(keyFile, 0o600).catch(() => undefined);
};

const lockedError = () =>
  Object.assign(new Error('The database is locked. Enter the database password.'), { statusCode: 423 });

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
  const saved = await readKeyFile();
  if (saved) {
    if (saved.kind === 'plain') {
      dbKey = saved.key;
      return dbKey;
    }
    if (saved.kind === 'wrapped') throw lockedError();
    throw Object.assign(new Error(`The database key in ${keyFile} is damaged.`), { statusCode: 500 });
  }
  const created = crypto.randomBytes(32);
  await saveKeyFile(`${created.toString('hex')}\n`);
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

/* ------------------------- Database password ----------------------------- */
const answerJson = (res, body, status = 200) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
};

const readJsonBody = async (req) => {
  const raw = await readRequestBody(req);
  try {
    const parsed = JSON.parse(raw.toString('utf8') || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    throw Object.assign(new Error('The request is not valid JSON.'), { statusCode: 400 });
  }
};

/** Says if the database needs a password before it opens. */
const handleDbStatus = async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    refuse(res, 405, 'Method not allowed');
    return;
  }
  const envKey = Boolean(process.env.MYCOURT_DB_KEY);
  const saved = envKey ? null : await readKeyFile();
  answerJson(res, {
    locked: !dbKey && saved?.kind === 'wrapped',
    passwordProtected: saved?.kind === 'wrapped',
    envKey,
  });
};

/** Open the database with the password. */
const handleDbUnlock = async (req, res) => {
  try {
    if (req.method !== 'POST') {
      refuse(res, 405, 'Method not allowed');
      return;
    }
    if (process.env.MYCOURT_DB_KEY) {
      answerJson(res, { ok: true, passwordProtected: false });
      return;
    }
    const body = await readJsonBody(req);
    const password = typeof body.password === 'string' ? body.password : '';
    const saved = await readKeyFile();
    if (!saved) {
      refuse(res, 400, 'There is no database key yet.');
      return;
    }
    if (saved.kind === 'plain') {
      dbKey = saved.key;
      answerJson(res, { ok: true, passwordProtected: false });
      return;
    }
    if (saved.kind === 'bad') {
      refuse(res, 500, `The database key in ${keyFile} is damaged.`);
      return;
    }
    const key = unwrapKey(saved.data, password);
    if (!key) {
      refuse(res, 401, 'Wrong password.');
      return;
    }
    /* The database file is the proof: it opens only with the right key. */
    try {
      const bytes = await fs.promises.readFile(dbFile);
      if (isEncryptedDb(bytes)) decryptDb(bytes, key);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        refuse(res, 401, 'Wrong password.');
        return;
      }
    }
    dbKey = key;
    answerJson(res, { ok: true, passwordProtected: true });
  } catch (error) {
    refuse(res, error.statusCode || 500, error.message || 'Unlock failed.');
  }
};

/** Set, change or remove the database password. An empty new password removes it. */
const handleDbPassword = async (req, res) => {
  try {
    if (req.method !== 'POST') {
      refuse(res, 405, 'Method not allowed');
      return;
    }
    if (process.env.MYCOURT_DB_KEY) {
      refuse(res, 409, 'The key comes from MYCOURT_DB_KEY. Remove it before you use a database password.');
      return;
    }
    const body = await readJsonBody(req);
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const nextPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (nextPassword && nextPassword.length < 8) {
      refuse(res, 400, 'Use a database password of 8 characters or more.');
      return;
    }
    const saved = await readKeyFile();
    let key = null;
    if (saved?.kind === 'wrapped') {
      key = unwrapKey(saved.data, currentPassword);
      if (!key) {
        refuse(res, 401, 'The current password is wrong.');
        return;
      }
    } else if (saved?.kind === 'plain') {
      key = saved.key;
    } else if (saved?.kind === 'bad') {
      refuse(res, 500, `The database key in ${keyFile} is damaged.`);
      return;
    } else {
      key = await loadDbKey();
    }
    await saveKeyFile(nextPassword ? wrapKey(key, nextPassword) : `${key.toString('hex')}\n`);
    dbKey = key;
    answerJson(res, { ok: true, passwordProtected: Boolean(nextPassword) });
  } catch (error) {
    refuse(res, error.statusCode || 500, error.message || 'The password could not be saved.');
  }
};

/**
 * The password is lost: move the locked files aside and start with a new, empty
 * database. Nothing is deleted, so the old files can be opened with the right
 * password later.
 */
const handleDbStartFresh = async (req, res) => {
  try {
    if (req.method !== 'POST') {
      refuse(res, 405, 'Method not allowed');
      return;
    }
    if (process.env.MYCOURT_DB_KEY) {
      refuse(res, 409, 'The key comes from MYCOURT_DB_KEY, so the database is not locked.');
      return;
    }
    const saved = await readKeyFile();
    if (saved?.kind !== 'wrapped') {
      refuse(res, 400, 'The database has no password, so there is nothing to reset.');
      return;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const moved = [];
    for (const file of [dbFile, keyFile]) {
      const target = `${file}.locked-${stamp}`;
      try {
        await fs.promises.rename(file, target);
        moved.push(target);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    dbKey = null;
    await loadDbKey();
    console.log(`The password was lost. Locked files kept: ${moved.join(', ') || 'none'}`);
    answerJson(res, { ok: true, moved });
  } catch (error) {
    refuse(res, error.statusCode || 500, error.message || 'The database could not be reset.');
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
  if (url.pathname === '/api/db/status') {
    void handleDbStatus(req, res);
    return;
  }
  if (url.pathname === '/api/db/unlock') {
    void handleDbUnlock(req, res);
    return;
  }
  if (url.pathname === '/api/db/password') {
    void handleDbPassword(req, res);
    return;
  }
  if (url.pathname === '/api/db/start-fresh') {
    void handleDbStartFresh(req, res);
    return;
  }
  if (url.pathname === '/api/storage/db') {
    void handleDataRequest(req, res);
    return;
  }
  if (url.pathname.startsWith('/api/gemini/')) {
    void handleGeminiRequest(req, res, url);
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

server.on('upgrade', (req, socket, head) => {
  const raw = req.url || '/';
  if (!raw.startsWith('/api/gemini/ws/')) return;
  const origin = req.headers.origin;
  if ((origin && !originAllowed(origin)) || !hostHeaderAllowed(req.headers.host)) {
    socket.destroy();
    return;
  }
  handleGeminiUpgrade(req, socket, head);
});

/** Start Vite inside this server (development only). */
const startVite = async () => {
  const { createServer } = await import('vite');
  vite = await createServer({
    server: {
      middlewareMode: true,
      hmr: { server },
    },
    appType: 'spa',
  });
};

const startListening = async () => {
  await choosePort();
  buildAllowedNames();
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
    if (runningAsExe) {
      console.log('Keep this window open while you use the app. Close it to stop My Court.');
      if (process.env.MYCOURT_NO_BROWSER !== '1') openBrowser(where);
    }
  });
};

if (devMode) {
  startVite()
    .then(startListening)
    .catch((error) => {
      console.error('The server did not start:', error);
      process.exit(1);
    });
} else {
  startListening().catch((error) => {
    console.error('The server did not start:', error);
    process.exit(1);
  });
}
