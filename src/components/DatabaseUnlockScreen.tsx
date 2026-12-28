import React, { useState } from 'react';
import { LockIcon } from './Icons';
import { startFreshDatabase, unlockDatabase } from '../services/dbPasswordService';

interface DatabaseUnlockScreenProps {
  onUnlocked: () => void;
}

/**
 * Shown before the app starts when the key file has a database password.
 * The password goes to the app server, which opens the database key.
 */
export const DatabaseUnlockScreen: React.FC<DatabaseUnlockScreenProps> = ({ onUnlocked }) => {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [askFresh, setAskFresh] = useState(false);
  const [freshMessage, setFreshMessage] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    const result = await unlockDatabase(password);
    setBusy(false);
    if (result.ok) {
      onUnlocked();
      return;
    }
    setError(result.message || 'The password did not open the database.');
    setPassword('');
  };

  const startFresh = async () => {
    if (busy) return;
    setBusy(true);
    setFreshMessage(null);
    const result = await startFreshDatabase();
    setBusy(false);
    if (result.ok) {
      onUnlocked();
      return;
    }
    setFreshMessage(result.message || 'The app could not start a new database.');
  };

  return (
    <div className="flex min-h-full items-center justify-center bg-slate-100 p-6 dark:bg-slate-900">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-850"
      >
        <div className="mb-4 flex items-center gap-2 text-primary-600 dark:text-primary-400">
          <LockIcon className="h-5 w-5" />
          <h1 className="font-display text-lg font-bold">Database locked</h1>
        </div>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          This database has a password. Enter it to open the app.
        </p>
        <label className="mt-4 block text-xs font-bold uppercase text-gray-500 dark:text-gray-400" htmlFor="db-password">
          Database password
        </label>
        <input
          id="db-password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoFocus
          autoComplete="current-password"
          placeholder="Password"
          className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
        />
        {error && <p className="mt-2 text-xs font-semibold text-red-600 dark:text-red-400">{error}</p>}
        <button
          type="submit"
          disabled={!password || busy}
          className="mt-4 w-full rounded-lg bg-primary-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          {busy ? 'Opening…' : 'Open the database'}
        </button>
        <p className="mt-3 text-[11px] text-gray-500 dark:text-gray-400">
          The password is not saved. It only opens the database on this computer.
        </p>

        {!askFresh ? (
          <button
            type="button"
            onClick={() => setAskFresh(true)}
            className="mt-3 w-full text-center text-xs font-semibold text-gray-500 underline dark:text-gray-400"
          >
            Forgot the password?
          </button>
        ) : (
          <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-900/20">
            <p className="text-xs text-amber-800 dark:text-amber-200">
              Without the password the old data cannot be opened. The app can start with a new, empty
              database. Your old files stay in the data folder, but the app cannot read them. Without a
              backup, that data is lost. You must add your Gemini API key again.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void startFresh()}
                disabled={busy}
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
              >
                Start with an empty database
              </button>
              <button
                type="button"
                onClick={() => setAskFresh(false)}
                disabled={busy}
                className="rounded-lg border border-amber-300 px-3 py-1.5 text-xs font-semibold text-amber-800 dark:border-amber-700 dark:text-amber-200"
              >
                Cancel
              </button>
            </div>
            {freshMessage && (
              <p className="mt-2 text-xs font-semibold text-red-600 dark:text-red-400">{freshMessage}</p>
            )}
          </div>
        )}
      </form>
    </div>
  );
};
