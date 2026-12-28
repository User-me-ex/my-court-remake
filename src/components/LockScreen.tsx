import React, { useMemo, useState } from 'react';
import type { AppSettings, AppView, BiometricProfile } from '../types';
import { FaceScanIcon, FingerprintIcon, KeyIcon, LockIcon } from './Icons';
import { lockProfiles, resolveLockConfig } from '../services/lockService';
import { verifyBiometric } from '../services/biometricService';

interface LockScreenProps {
  settings: AppSettings;
  view: AppView;
  onUnlock: () => void;
  onCancel: () => void;
  viewName: string;
}

export const LockScreen: React.FC<LockScreenProps> = ({ settings, view, onUnlock, onCancel, viewName }) => {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const config = useMemo(() => resolveLockConfig(settings, view), [settings, view]);
  const profiles = useMemo(() => lockProfiles(settings, config), [settings, config]);
  const hasPassword = Boolean(config.password);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (password === config.password) {
      onUnlock();
      return;
    }
    setError('Incorrect password. Please try again.');
    setPassword('');
  };

  const handleScan = async (profile: BiometricProfile) => {
    setError('');
    setBusy(profile.id);
    const result = await verifyBiometric([profile]);
    setBusy('');
    if (result.ok) onUnlock();
    else setError(result.error || 'That scan did not work. Try again.');
  };

  const scanButton = (profile: BiometricProfile) => {
    const Icon = profile.type === 'face' ? FaceScanIcon : FingerprintIcon;
    return (
      <button
        key={profile.id}
        type="button"
        onClick={() => void handleScan(profile)}
        disabled={Boolean(busy)}
        className="flex w-full items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 text-left text-sm font-semibold hover:border-primary-400 hover:bg-primary-50 disabled:opacity-60 dark:border-slate-700 dark:hover:bg-slate-800"
      >
        <Icon className="h-5 w-5 text-primary-500" />
        <span className="min-w-0 flex-1 truncate">{profile.name}</span>
        <span className="text-xs font-normal text-gray-500 dark:text-gray-400">
          {busy === profile.id ? 'Waiting…' : profile.type === 'face' ? 'Face' : 'Fingerprint'}
        </span>
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-100 dark:bg-slate-950 animate-fade-in">
      <div className="w-full max-w-sm">
        <div className="bg-white dark:bg-slate-850 p-8 rounded-xl shadow-2xl border border-gray-200 dark:border-slate-700 text-center">
          <LockIcon className="mx-auto h-12 w-12 text-primary-500" />
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white mt-4 capitalize">{viewName} is Locked</h2>
          <p className="text-gray-500 dark:text-gray-400 mt-2 mb-6">
            {hasPassword && (profiles.fingerprints.length > 0 || profiles.faces.length > 0)
              ? 'Use your password, a fingerprint or your face.'
              : hasPassword
                ? 'Please enter the password to continue.'
                : 'Use a fingerprint or your face to continue.'}
          </p>

          {(profiles.fingerprints.length > 0 || profiles.faces.length > 0) && (
            <div className="space-y-2">
              {[...profiles.fingerprints, ...profiles.faces].map(scanButton)}
              {hasPassword && (
                <p className="pt-2 text-xs font-bold uppercase text-gray-400 dark:text-gray-500">or</p>
              )}
            </div>
          )}

          {hasPassword && (
            <form onSubmit={handleSubmit} className="mt-3">
              {config.passwordName && (
                <p className="mb-1 text-left text-xs font-bold uppercase text-gray-500 dark:text-gray-400">
                  {config.passwordName}
                </p>
              )}
              <div className="relative">
                <KeyIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
                <input
                  type="password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setError('');
                  }}
                  placeholder="Password"
                  autoFocus
                  className="w-full pl-10 pr-4 py-3 border rounded-lg bg-slate-50 dark:bg-slate-900 border-gray-300 dark:border-slate-600 focus:ring-2 focus:ring-primary-500 focus:outline-none"
                />
              </div>
              {config.hint && (
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-2 text-left">Hint: {config.hint}</p>
              )}
              <button
                type="submit"
                className="mt-4 w-full py-3 bg-primary-600 text-white font-semibold rounded-lg hover:bg-primary-700"
              >
                Unlock
              </button>
            </form>
          )}

          {error && <p className="text-sm text-red-500 mt-4">{error}</p>}
          <button
            type="button"
            onClick={onCancel}
            className="mt-4 w-full py-2 text-sm text-gray-500 dark:text-gray-400 hover:underline"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
