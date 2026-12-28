import React, { useState } from 'react';
import { LockIcon } from './Icons';
import { unlockDatabase } from '../services/dbPasswordService';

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
      </form>
    </div>
  );
};
