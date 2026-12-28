/**
 * The database password lives on the app server. The server keeps the database
 * key in memory and asks for the password only when the key file is protected.
 * The password is never saved and never kept in the app database.
 */

export class DatabaseLockedError extends Error {
  constructor() {
    super('The database is locked.');
    this.name = 'DatabaseLockedError';
  }
}

export interface DbLockStatus {
  locked: boolean;
  passwordProtected: boolean;
  envKey: boolean;
}

export interface DbPasswordResult {
  ok: boolean;
  message?: string;
}

const readText = async (response: Response, fallback: string): Promise<string> => {
  try {
    const text = (await response.text()).trim();
    return text || fallback;
  } catch {
    return fallback;
  }
};

const postJson = async (path: string, body: unknown): Promise<DbPasswordResult> => {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) return { ok: false, message: await readText(response, 'The server refused the request.') };
    return { ok: true };
  } catch {
    return { ok: false, message: 'The app server did not answer. Is it running?' };
  }
};

export const getDbLockStatus = async (): Promise<DbLockStatus> => {
  try {
    const response = await fetch('/api/db/status', { cache: 'no-store' });
    if (!response.ok) return { locked: false, passwordProtected: false, envKey: false };
    const data = (await response.json()) as Partial<DbLockStatus>;
    return {
      locked: Boolean(data.locked),
      passwordProtected: Boolean(data.passwordProtected),
      envKey: Boolean(data.envKey),
    };
  } catch {
    return { locked: false, passwordProtected: false, envKey: false };
  }
};

export const unlockDatabase = (password: string): Promise<DbPasswordResult> =>
  postJson('/api/db/unlock', { password });

/**
 * The password is lost. The server keeps the locked files aside and makes a new
 * empty database. The old data cannot be read without the password.
 */
export const startFreshDatabase = (): Promise<DbPasswordResult> => postJson('/api/db/start-fresh', {});

/** An empty new password removes the protection and writes the key as plain text. */
export const setDatabasePassword = (currentPassword: string, newPassword: string): Promise<DbPasswordResult> =>
  postJson('/api/db/password', { currentPassword, newPassword });
