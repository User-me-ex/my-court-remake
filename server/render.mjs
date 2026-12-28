/**
 * JS page rendering with the Chrome/Edge already installed on this machine.
 *
 * Used by readPage when a page cannot be read as plain HTML (JavaScript-heavy
 * sites, single-page apps, or pages that refuse a plain request). The browser
 * runs headless with a temporary profile, is driven over its own DevTools
 * protocol, and is closed again after a minute of idleness.
 *
 * Set BROWSER_PATH (or CHROME_PATH) to pick a browser, or MYCOURT_RENDER=off
 * to disable rendering completely. No extra packages are needed.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const IDLE_MS = 60_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const exists = (candidate) => {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
};

/* Windows keeps installed browser paths in the registry, wherever they are installed. */
const registryCandidates = () => {
  if (process.platform !== 'win32') return [];
  const executables = ['chrome.exe', 'msedge.exe', 'brave.exe', 'chromium.exe', 'vivaldi.exe', 'opera.exe'];
  const found = [];
  for (const exe of executables) {
    for (const hive of ['HKLM', 'HKCU']) {
      try {
        const result = spawnSync(
          'reg',
          ['query', `${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}`, '/ve'],
          { encoding: 'utf8', windowsHide: true, timeout: 3000 }
        );
        if (result.status === 0 && result.stdout) {
          const match = result.stdout.match(/REG_SZ\s+(.+)/);
          if (match) found.push(match[1].trim().replace(/^"|"$/g, ''));
        }
      } catch {
        /* registry lookup is best effort */
      }
    }
  }
  return found;
};

const wellKnownCandidates = () => {
  if (process.platform === 'win32') {
    const roots = [
      process.env.PROGRAMFILES,
      process.env.ProgramW6432,
      process.env['PROGRAMFILES(X86)'],
      process.env.LOCALAPPDATA,
    ].filter(Boolean);
    const relative = [
      ['Google', 'Chrome', 'Application', 'chrome.exe'],
      ['Google', 'Chrome Beta', 'Application', 'chrome.exe'],
      ['Google', 'Chrome SxS', 'Application', 'chrome.exe'],
      ['Google', 'Chrome Canary', 'Application', 'chrome.exe'],
      ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
      ['Chromium', 'Application', 'chrome.exe'],
      ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'],
      ['Vivaldi', 'Application', 'vivaldi.exe'],
      ['Programs', 'Opera', 'opera.exe'],
      ['Programs', 'Opera', 'launcher.exe'],
    ];
    const locals = [
      ['Programs', 'Opera', 'opera.exe'],
      ['Programs', 'Opera', 'launcher.exe'],
      ['Vivaldi', 'Application', 'vivaldi.exe'],
      ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'],
    ];
    return [
      ...roots.flatMap((root) => relative.map((parts) => path.join(root, ...parts))),
      ...(process.env.LOCALAPPDATA ? locals.map((parts) => path.join(process.env.LOCALAPPDATA, ...parts)) : []),
    ];
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Vivaldi.app/Contents/MacOS/Vivaldi',
    ];
  }
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/google/chrome/chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/usr/lib/chromium/chromium',
    '/usr/bin/microsoft-edge',
    '/usr/bin/microsoft-edge-stable',
    '/usr/bin/brave-browser',
  ];
};

/* Browsers that are only on the PATH (portable installs, package managers, Linux setups). */
const pathCandidates = () => {
  const names =
    process.platform === 'win32'
      ? ['chrome.exe', 'msedge.exe', 'brave.exe', 'chromium.exe']
      : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser'];
  return (process.env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean)
    .flatMap((dir) => names.map((name) => path.join(dir, name)));
};

let browserPathCache = '';

const findBrowser = () => {
  if (browserPathCache && exists(browserPathCache)) return browserPathCache;
  const fromEnv = [process.env.BROWSER_PATH, process.env.CHROME_PATH].filter(Boolean);
  const candidates = [...fromEnv, ...registryCandidates(), ...wellKnownCandidates(), ...pathCandidates()];
  browserPathCache = candidates.find(exists) || '';
  return browserPathCache;
};

export const hasBrowser = () => Boolean(findBrowser());

/** The browser executable found on this device (for the status endpoint). */
export const browserLocation = () => findBrowser();

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const killTree = (proc) => {
  if (!proc || proc.exitCode !== null) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      proc.kill('SIGKILL');
    }
  } catch {
    /* already gone */
  }
};

let browser = null;
let idleTimer = null;

const stopBrowser = () => {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (!browser) return;
  const old = browser;
  browser = null;
  killTree(old.proc);
  setTimeout(() => {
    try {
      fs.rmSync(old.profileDir, { recursive: true, force: true });
    } catch {
      /* temp folder may still be locked on Windows; it is harmless */
    }
  }, 2000).unref();
};

const touchIdle = () => {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(stopBrowser, IDLE_MS);
  idleTimer.unref();
};

const startBrowser = async () => {
  if (browser && browser.proc.exitCode === null) return browser;
  const binary = findBrowser();
  if (!binary) throw new Error('No Chrome or Edge browser was found.');
  const port = await freePort();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mycourt-render-'));
  const args = [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-sync',
    '--disable-default-apps',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-features=Translate,MediaRouter,OptimizationHints',
    '--mute-audio',
    '--hide-scrollbars',
    '--no-pings',
    '--window-size=1280,1696',
    'about:blank',
  ];
  const proc = spawn(binary, args, { stdio: 'ignore', windowsHide: true });
  proc.once('error', () => {});
  proc.once('exit', () => {
    if (browser && browser.proc === proc) browser = null;
  });

  const deadline = Date.now() + 15000;
  let ready = false;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error('The browser closed while starting.');
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      /* keep waiting */
    }
    await sleep(150);
  }
  if (!ready) {
    killTree(proc);
    throw new Error('The browser took too long to start.');
  }
  browser = { proc, port, profileDir };
  touchIdle();
  return browser;
};

const connect = async (wsUrl) => {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The browser did not answer.')), 10000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('The browser did not answer.')); }, { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener('message', (event) => {
    let message;
    try {
      message = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString());
    } catch {
      return;
    }
    if (message.id && pending.has(message.id)) {
      const entry = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message || 'Browser error.'));
      else entry.resolve(message.result);
      return;
    }
    if (message.method && listeners.has(message.method)) {
      listeners.get(message.method).forEach((fn) => fn(message.params || {}));
    }
  });
  ws.addEventListener('close', () => {
    for (const entry of pending.values()) entry.reject(new Error('The browser closed the connection.'));
    pending.clear();
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
    return () => listeners.get(method)?.delete(fn);
  };
  const close = () => {
    try {
      ws.close();
    } catch {
      /* already closed */
    }
  };
  return { send, on, close };
};

const cleanText = (text) =>
  text
    .replace(/\r/g, '')
    .replace(/[\u00a0\u200b\ufeff]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter((line, index, lines) => !(line === '' && lines[index - 1] === ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const readDocument = async (cdp) => {
  const result = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const body = document.body;
      return JSON.stringify({
        title: document.title || '',
        text: body ? (body.innerText || body.textContent || '') : '',
        url: location.href
      });
    })()`,
    returnByValue: true,
  });
  const raw = result?.result?.value;
  if (typeof raw !== 'string') return { title: '', text: '', url: '' };
  try {
    const parsed = JSON.parse(raw);
    return { title: String(parsed.title || '').trim(), text: cleanText(String(parsed.text || '')), url: String(parsed.url || '') };
  } catch {
    return { title: '', text: '', url: '' };
  }
};

const renderOnce = async (url) => {
  const running = await startBrowser();
  touchIdle();
  const created = await fetch(`http://127.0.0.1:${running.port}/json/new?about:blank`, { method: 'PUT' });
  if (!created.ok) throw new Error('The browser could not open a tab.');
  const target = await created.json();
  const cdp = await connect(target.webSocketDebuggerUrl);
  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    let loadedResolve;
    const loaded = new Promise((resolve) => { loadedResolve = resolve; });
    const offLoad = cdp.on('Page.loadEventFired', () => loadedResolve());
    const loadTimer = setTimeout(() => loadedResolve(), 12000);
    cdp.send('Page.navigate', { url }).catch(() => {});
    await loaded;
    clearTimeout(loadTimer);
    offLoad();

    /* Give single-page apps a moment to draw their text, then read it. */
    let previous = '';
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      await sleep(350);
      const current = await readDocument(cdp);
      if (current.text.length > 0 && current.text === previous) return current;
      if (current.text.length >= 800 && current.text.length === previous.length) return current;
      previous = current.text;
      if (current.text.length >= 4000) return current;
    }
    return await readDocument(cdp);
  } finally {
    cdp.close();
    fetch(`http://127.0.0.1:${running.port}/json/close/${target.id}`).catch(() => {});
    touchIdle();
  }
};

/** Open a page in headless Chrome/Edge and return its text after scripts run. */
export const renderPage = async (url) => {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const page = await renderOnce(url);
      if (!page.text) throw new Error('The page showed no text in the browser.');
      return {
        title: page.title || '',
        text: page.text.slice(0, 40000),
        url: page.url || url,
      };
    } catch (error) {
      lastError = error;
      if (browser) stopBrowser();
    }
  }
  throw lastError || new Error('The page could not be rendered.');
};

process.once('exit', () => {
  if (browser) killTree(browser.proc);
});
