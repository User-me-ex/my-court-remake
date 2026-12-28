/**
 * sqliteService.ts
 *
 * SQLite database for My Court. SQLite runs in the browser through sql.js (WASM).
 * The database file is kept on the app server (data/my-court.db). The browser loads
 * the file at start and uploads it after each change, so data is not kept in browser storage.
 * All reads are synchronous after `initDatabase()` resolves.
 */

import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { DatabaseLockedError } from './dbPasswordService';

type SqlJsStatic = Awaited<ReturnType<typeof initSqlJs>>;
type Database = InstanceType<SqlJsStatic['Database']>;
type SqlValue = number | string | Uint8Array | null;

const DB_API = '/api/storage/db';
const PERSIST_DELAY = 400;

let db: Database | null = null;
let isReady = false;
let persistTimer: number | null = null;
let writeChain: Promise<void> = Promise.resolve();

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    last_modified INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS memories (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    content TEXT NOT NULL,
    context TEXT,
    timestamp INTEGER NOT NULL
  );
`;

/* ----------------------------- App server file ----------------------------- */

/** Resolve with `fallback` if a storage call stalls. */
const withTimeout = <T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> =>
  new Promise((resolve) => {
    let done = false;
    const finish = (value: T) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(fallback), ms);
    promise.then(finish, () => finish(fallback));
  });

const isSqliteFile = (bytes: Uint8Array | null): bytes is Uint8Array => {
  if (!bytes || bytes.length < 16) return false;
  return new TextDecoder().decode(bytes.subarray(0, 16)).startsWith('SQLite format 3');
};

/** Read the database file from the app server. */
const readImage = async (): Promise<Uint8Array | null> => {
  try {
    const response = await fetch(DB_API, { cache: 'no-store' });
    /* 423: the key file has a password that the server does not have yet. */
    if (response.status === 423) throw new DatabaseLockedError();
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return isSqliteFile(bytes) ? bytes : null;
  } catch (error) {
    /* A locked database must stop the start-up, not look like an empty one. */
    if (error instanceof DatabaseLockedError) throw error;
    return null;
  }
};

/** Upload the database file to the app server. Writes run one at a time. */
const writeImage = (bytes: Uint8Array, keepalive = false): Promise<boolean> => {
  const job = writeChain
    .catch(() => undefined)
    .then(async () => {
      try {
        const response = await fetch(DB_API, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: new Blob([bytes]),
          /* Keep the upload alive when the page closes or reloads. */
          keepalive,
        });
        if (!response.ok) console.error('Saving the database failed', response.status);
        return response.ok;
      } catch (error) {
        console.error('Saving the database failed', error);
        return false;
      }
    });
  writeChain = job.then(() => undefined, () => undefined);
  return job;
};

/* -------------------- Old browser storage (one-time import) -------------------- */
const OLD_IDB_NAME = 'MyCourtSQLite';
const OLD_IDB_STORE = 'files';
const OLD_IDB_KEY = 'main.db';

/** Read a database left in browser storage by an older build, so it can move to the app file. */
const readOldBrowserImage = async (): Promise<Uint8Array | null> => {
  if (typeof indexedDB === 'undefined') return null;
  try {
    if (typeof indexedDB.databases === 'function') {
      const list = await indexedDB.databases();
      if (!list.some((item) => item.name === OLD_IDB_NAME)) return null;
    }
  } catch {
    /* continue and check by opening */
  }
  return new Promise((resolve) => {
    let settled = false;
    let isNew = false;
    const finish = (value: Uint8Array | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), 2000);
    try {
      const request = indexedDB.open(OLD_IDB_NAME, 1);
      request.onupgradeneeded = () => {
        /* The old database does not exist; do not create it. */
        isNew = true;
        try {
          request.transaction?.abort();
        } catch {
          /* ignore */
        }
      };
      request.onerror = () => {
        if (isNew) {
          try {
            indexedDB.deleteDatabase(OLD_IDB_NAME);
          } catch {
            /* ignore */
          }
        }
        finish(null);
      };
      request.onblocked = () => finish(null);
      request.onsuccess = () => {
        try {
          const idb = request.result;
          if (!idb.objectStoreNames.contains(OLD_IDB_STORE)) {
            idb.close();
            finish(null);
            return;
          }
          const getRequest = idb.transaction(OLD_IDB_STORE, 'readonly').objectStore(OLD_IDB_STORE).get(OLD_IDB_KEY);
          getRequest.onsuccess = () => {
            const value = getRequest.result;
            idb.close();
            window.clearTimeout(timer);
            const bytes = value instanceof Uint8Array ? value : value ? new Uint8Array(value) : null;
            finish(isSqliteFile(bytes) ? bytes : null);
          };
          getRequest.onerror = () => {
            idb.close();
            finish(null);
          };
        } catch {
          finish(null);
        }
      };
    } catch {
      finish(null);
    }
  });
};

const deleteOldBrowserDatabase = (): void => {
  try {
    indexedDB.deleteDatabase(OLD_IDB_NAME);
  } catch {
    /* ignore */
  }
};

/** Write the current database file to the app server (debounced). */
export const persistDatabase = (immediate = false, keepalive = false): void => {
  if (!db) return;
  const flush = () => {
    if (!db) return;
    try {
      void writeImage(db.export(), keepalive);
    } catch {
      /* ignore */
    }
  };
  if (immediate) {
    if (persistTimer !== null) {
      window.clearTimeout(persistTimer);
      persistTimer = null;
    }
    flush();
    return;
  }
  if (persistTimer !== null) window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    flush();
  }, PERSIST_DELAY);
};

/* -------------------------------- Bootstrap -------------------------------- */

const LEGACY_KEYS = [
  'app_settings',
  'user_profile',
  'notes',
  'active_histories',
  'ai_chat_memories',
  'language',
  'last_seen_version',
  'activeNoteId',
];

/** One-time import of old localStorage data into SQLite. */
const migrateLegacyLocalStorage = (): void => {
  if (!db) return;
  try {
    const count = db.exec('SELECT COUNT(*) FROM kv');
    const existing = count.length > 0 ? Number(count[0].values[0][0]) : 0;
    if (existing > 0) return;
    LEGACY_KEYS.forEach((key) => {
      const raw = window.localStorage.getItem(key);
      if (!raw) return;
      if (key === 'notes') {
        const notes = JSON.parse(raw);
        if (Array.isArray(notes)) {
          notes.forEach((note) => setNoteRow(note));
          window.localStorage.removeItem(key);
          return;
        }
      }
      db!.run('INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, ?)', [key, raw, Date.now()]);
      window.localStorage.removeItem(key);
    });
  } catch {
    /* ignore migration errors */
  }
};

/** Old browser keys for the Editor choices. All data now lives in the database. */
const OLD_BROWSER_KEYS = {
  activeFile: 'mycourt:editor-active-file',
  pageDoc: 'mycourt:editor-page-doc',
  openDoc: 'mycourt:editor-open-doc',
  library: 'mycourt:editor-library',
  bestSaveMs: 'mycourt:editor-save-best-ms',
};

const readBrowserValue = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

/**
 * Move the Editor choices from browser storage into the database once,
 * then delete the old browser keys.
 */
const migrateEditorState = (): void => {
  if (!db) return;
  try {
    const saved = db.exec("SELECT COUNT(*) FROM kv WHERE key = 'editor_ui_state'");
    const exists = saved.length > 0 && Number(saved[0].values[0][0]) > 0;
    if (!exists) {
      const state: Record<string, unknown> = {};
      const activeFile = readBrowserValue(OLD_BROWSER_KEYS.activeFile);
      const legacyPageDoc = readBrowserValue(OLD_BROWSER_KEYS.pageDoc);
      const openDoc = readBrowserValue(OLD_BROWSER_KEYS.openDoc);
      const library = readBrowserValue(OLD_BROWSER_KEYS.library);
      const bestSaveMs = Number(readBrowserValue(OLD_BROWSER_KEYS.bestSaveMs));
      if (activeFile) state.activeFile = activeFile;
      else if (legacyPageDoc) state.activeFile = `page:${legacyPageDoc}`;
      if (openDoc) state.openDoc = openDoc;
      if (library === 'notes' || library === 'documents') state.library = library;
      if (Number.isFinite(bestSaveMs) && bestSaveMs > 0) state.bestSaveMs = Math.round(bestSaveMs);
      if (Object.keys(state).length > 0) {
        db.run('INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, ?)', [
          'editor_ui_state',
          JSON.stringify(state),
          Date.now(),
        ]);
      }
    }
  } catch {
    /* ignore migration errors */
  }
  Object.values(OLD_BROWSER_KEYS).forEach((key) => {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  });
};

export const initDatabase = async (): Promise<void> => {
  if (isReady) return;
  try {
    const SQL = await withTimeout(initSqlJs({ locateFile: () => wasmUrl }), 10000, null as never);
    if (!SQL) throw new Error('SQLite engine timed out');
    let saved = await readImage();
    let migrated = false;
    if (!saved) {
      /* Move an old browser database to the app server file once. */
      const old = await readOldBrowserImage();
      if (old) {
        saved = old;
        migrated = true;
      }
    }
    db = saved ? new SQL.Database(saved) : new SQL.Database();
    db.run(SCHEMA);
    migrateLegacyLocalStorage();
    migrateEditorState();
    isReady = true;
    if (migrated) {
      const uploaded = await writeImage(db.export());
      if (uploaded) deleteOldBrowserDatabase();
    } else {
      persistDatabase(true);
    }
    if (typeof window !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') persistDatabase(true);
      });
      /* Save the last changes when the page closes, reloads or moves to the background. */
      window.addEventListener('pagehide', () => persistDatabase(true, true));
    }
  } catch (error) {
    if (error instanceof DatabaseLockedError) {
      /* The caller shows the password screen. Nothing is written meanwhile. */
      db = null;
      isReady = false;
      throw error;
    }
    console.error('SQLite init failed', error);
    db = null;
    isReady = false;
  }
};

export const isDatabaseReady = (): boolean => isReady;

/* ----------------------------- Key/value store ----------------------------- */

export const getValue = <T>(key: string): T | null => {
  if (!db) return null;
  try {
    const statement = db.prepare('SELECT value FROM kv WHERE key = ?');
    statement.bind([key]);
    if (!statement.step()) {
      statement.free();
      return null;
    }
    const row = statement.get();
    statement.free();
    const raw = row[0] as string;
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};

export const setValue = <T>(key: string, value: T): boolean => {
  if (!db) return false;
  try {
    db.run('INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, ?)', [
      key,
      JSON.stringify(value),
      Date.now(),
    ]);
    persistDatabase();
    return true;
  } catch {
    return false;
  }
};

export const deleteValue = (key: string): void => {
  if (!db) return;
  try {
    db.run('DELETE FROM kv WHERE key = ?', [key]);
    persistDatabase();
  } catch {
    /* ignore */
  }
};

export const listValueKeys = (): string[] => {
  if (!db) return [];
  try {
    const result = db.exec('SELECT key FROM kv ORDER BY updated_at DESC');
    return result.length > 0 ? result[0].values.map((row) => String(row[0])) : [];
  } catch {
    return [];
  }
};

/* ---------------------------------- Notes --------------------------------- */

const setNoteRow = (note: { id: string; lastModified?: number }): void => {
  if (!db) return;
  db.run('INSERT OR REPLACE INTO notes (id, last_modified, data) VALUES (?, ?, ?)', [
    note.id,
    note.lastModified || Date.now(),
    JSON.stringify(note),
  ]);
};

export const getNoteRows = <T>(): T[] => {
  if (!db) return [];
  try {
    const result = db.exec('SELECT data FROM notes ORDER BY last_modified DESC');
    if (result.length === 0) return [];
    return result[0].values.map((row) => JSON.parse(String(row[0])) as T);
  } catch {
    return [];
  }
};

export const replaceNoteRows = (notes: Array<{ id: string; lastModified?: number }>): void => {
  if (!db) return;
  try {
    db.run('DELETE FROM notes');
    notes.forEach((note) => setNoteRow(note));
    persistDatabase();
  } catch {
    /* ignore */
  }
};

export const deleteNoteRow = (id: string): void => {
  if (!db) return;
  try {
    db.run('DELETE FROM notes WHERE id = ?', [id]);
    persistDatabase();
  } catch {
    /* ignore */
  }
};

/* -------------------------------- Memories -------------------------------- */

export const replaceMemoryRows = (
  memories: Array<{ id: string; category: string; content: string; context?: string; timestamp: number }>
): void => {
  if (!db) return;
  try {
    db.run('DELETE FROM memories');
    memories.forEach((memory) => {
      db!.run('INSERT OR REPLACE INTO memories (id, category, content, context, timestamp) VALUES (?, ?, ?, ?, ?)', [
        memory.id,
        memory.category,
        memory.content,
        memory.context || '',
        memory.timestamp,
      ]);
    });
    persistDatabase();
  } catch {
    /* ignore */
  }
};

/* ------------------------------- Raw access -------------------------------- */

/** Run a query and return rows as objects. Useful for new features. */
export const queryAll = <T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): T[] => {
  if (!db) return [];
  try {
    const statement = db.prepare(sql);
    statement.bind(params);
    const rows: T[] = [];
    while (statement.step()) rows.push(statement.getAsObject() as unknown as T);
    statement.free();
    return rows;
  } catch {
    return [];
  }
};

export const execute = (sql: string, params: SqlValue[] = []): void => {
  if (!db) return;
  try {
    db.run(sql, params);
    persistDatabase();
  } catch {
    /* ignore */
  }
};

/** Close the database and clear all stored data (used by "delete all data"). */
export const wipeDatabase = (): void => {
  if (!db) return;
  try {
    db.run('DELETE FROM kv; DELETE FROM notes; DELETE FROM memories;');
    persistDatabase(true);
  } catch {
    /* ignore */
  }
};

/** Export the raw database file (for backups). */
export const exportDatabase = (): Uint8Array | null => {
  if (!db) return null;
  try {
    return db.export();
  } catch {
    return null;
  }
};
