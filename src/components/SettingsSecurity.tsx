import React, { useEffect, useMemo, useState } from 'react';
import type { AppSettings, AppView, BiometricProfile, LockConfig } from '../types';
import { LOCKABLE_VIEWS } from '../constants';
import { Toggle } from './Toggle';
import { FaceScanIcon, FingerprintIcon, LockIcon, TrashIcon } from './Icons';
import {
  BiometricError,
  hasPlatformAuthenticator,
  registerBiometric,
  verifyBiometric,
} from '../services/biometricService';
import { lockSummary, resolveLockConfig } from '../services/lockService';
import { getDbLockStatus, setDatabasePassword, type DbLockStatus } from '../services/dbPasswordService';

interface SettingsSecurityProps {
  settings: AppSettings;
  onSave: (settings: AppSettings) => void;
}

const Card: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({ title, hint, children }) => (
  <section className="rounded-2xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 p-5">
    <h3 className="font-display font-bold">{title}</h3>
    {hint && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
    <div className="mt-2">{children}</div>
  </section>
);

const fieldClass =
  'w-full rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm';
const labelClass = 'block text-xs font-bold uppercase text-gray-500 dark:text-gray-400 mb-1';

interface Draft {
  passwordName: string;
  password: string;
  hint: string;
  fingerprints: string[];
  faces: string[];
}

const draftOf = (settings: AppSettings, view: AppView): Draft => {
  const config = resolveLockConfig(settings, view);
  return {
    passwordName: config.passwordName || '',
    password: config.password || '',
    hint: config.hint || '',
    fingerprints: config.enabledFingerprintProfileIds || [],
    faces: config.enabledFaceProfileIds || [],
  };
};

export const SettingsSecurity: React.FC<SettingsSecurityProps> = ({ settings, onSave }) => {
  const [available, setAvailable] = useState<'unknown' | 'yes' | 'no'>('unknown');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [newFingerprintName, setNewFingerprintName] = useState('');
  const [newFaceName, setNewFaceName] = useState('');
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});
  const [sharedName, setSharedName] = useState(settings.globalLockConfig.passwordName || '');
  const [sharedPassword, setSharedPassword] = useState(settings.globalLockConfig.password || '');
  const [sharedHint, setSharedHint] = useState(settings.globalLockConfig.hint || '');
  const [openView, setOpenView] = useState<AppView | null>(null);
  /* Database password: it protects the key of the encrypted database file. */
  const [dbStatus, setDbStatus] = useState<DbLockStatus | null>(null);
  const [dbCurrent, setDbCurrent] = useState('');
  const [dbNext, setDbNext] = useState('');
  const [dbConfirm, setDbConfirm] = useState('');
  const [dbMessage, setDbMessage] = useState<string | null>(null);
  const [dbBusy, setDbBusy] = useState(false);

  useEffect(() => {
    void getDbLockStatus().then(setDbStatus);
  }, []);

  const applyDbPassword = async (next: string) => {
    setDbMessage(null);
    if (dbStatus?.passwordProtected && !dbCurrent) {
      setDbMessage('Enter the current database password.');
      return;
    }
    if (next && next.length < 8) {
      setDbMessage('Use a password of 8 characters or more.');
      return;
    }
    if (next && next !== dbConfirm) {
      setDbMessage('The two new passwords are not the same.');
      return;
    }
    setDbBusy(true);
    const result = await setDatabasePassword(dbCurrent, next);
    setDbBusy(false);
    if (!result.ok) {
      setDbMessage(result.message || 'The password was not saved.');
      return;
    }
    setDbStatus({ locked: false, passwordProtected: Boolean(next), envKey: false });
    setDbCurrent('');
    setDbNext('');
    setDbConfirm('');
    setDbMessage(
      next
        ? 'Database password saved. The app asks for it at the next start.'
        : 'Database password removed. The key file is plain text again.'
    );
  };
  const [draft, setDraft] = useState<Draft | null>(null);

  const fingerprints = settings.fingerprintProfiles || [];
  const faces = settings.faceProfiles || [];

  useEffect(() => {
    void hasPlatformAuthenticator().then((ok) => setAvailable(ok ? 'yes' : 'no'));
  }, []);

  useEffect(() => {
    setSharedName(settings.globalLockConfig.passwordName || '');
    setSharedPassword(settings.globalLockConfig.password || '');
    setSharedHint(settings.globalLockConfig.hint || '');
  }, [settings.globalLockConfig.passwordName, settings.globalLockConfig.password, settings.globalLockConfig.hint]);

  const update = (patch: Partial<AppSettings>) => onSave({ ...settings, ...patch });

  const note = (text: string) => {
    setMessage(text);
    window.setTimeout(() => setMessage(null), 5000);
  };

  /* ---------- fingerprints and face scans ---------- */

  const addProfile = async (type: BiometricProfile['type']) => {
    const name = (type === 'face' ? newFaceName : newFingerprintName).trim();
    if (!name) {
      note(`Give this ${type === 'face' ? 'face scan' : 'fingerprint'} a name first.`);
      return;
    }
    setBusy(type);
    try {
      const profile = await registerBiometric(type, name);
      update(
        type === 'face'
          ? { faceProfiles: [...faces, profile] }
          : { fingerprintProfiles: [...fingerprints, profile] }
      );
      if (type === 'face') setNewFaceName('');
      else setNewFingerprintName('');
      note(`"${profile.name}" is saved on this device.`);
    } catch (error) {
      note(error instanceof BiometricError ? error.message : 'Fingerprint or face unlock did not work on this device.');
    } finally {
      setBusy('');
    }
  };

  const commitName = (profile: BiometricProfile) => {
    const name = (nameDrafts[profile.id] ?? profile.name).trim();
    if (!name) {
      setNameDrafts((current) => ({ ...current, [profile.id]: profile.name }));
      return;
    }
    if (name === profile.name) return;
    const list = profile.type === 'face' ? faces : fingerprints;
    const next = list.map((item) => (item.id === profile.id ? { ...item, name } : item));
    update(profile.type === 'face' ? { faceProfiles: next } : { fingerprintProfiles: next });
  };

  const deleteProfile = (profile: BiometricProfile) => {
    const strip = (config: LockConfig): LockConfig => ({
      ...config,
      enabledFingerprintProfileIds: (config.enabledFingerprintProfileIds || []).filter((id) => id !== profile.id),
      enabledFaceProfileIds: (config.enabledFaceProfileIds || []).filter((id) => id !== profile.id),
    });
    const nextIndividual: Partial<Record<AppView, LockConfig>> = {};
    (Object.keys(settings.individualLockConfigs || {}) as AppView[]).forEach((view) => {
      nextIndividual[view] = strip(settings.individualLockConfigs?.[view] || {});
    });
    update({
      faceProfiles: faces.filter((item) => item.id !== profile.id),
      fingerprintProfiles: fingerprints.filter((item) => item.id !== profile.id),
      individualLockConfigs: nextIndividual,
      globalLockConfig: strip(settings.globalLockConfig),
    });
    note(`"${profile.name}" was deleted.`);
  };

  const testProfile = async (profile: BiometricProfile) => {
    setBusy(profile.id);
    const result = await verifyBiometric([profile]);
    setBusy('');
    note(result.ok ? `"${profile.name}" works.` : result.error || 'That scan did not work.');
  };

  /* ---------- shared password ---------- */

  const saveSharedPassword = () => {
    update({
      globalLockConfig: {
        ...settings.globalLockConfig,
        password: sharedPassword,
        passwordName: sharedName.trim(),
        hint: sharedHint,
      },
    });
    note('Shared password saved.');
  };

  /* ---------- one section ---------- */

  const toggleLockedView = (view: AppView) => {
    const locked = (settings.lockedViews || []).includes(view)
      ? settings.lockedViews.filter((item) => item !== view)
      : [...(settings.lockedViews || []), view];
    update({ lockedViews: locked });
  };

  const editView = (view: AppView) => {
    if (openView === view) {
      setOpenView(null);
      setDraft(null);
      return;
    }
    setOpenView(view);
    setDraft(draftOf(settings, view));
  };

  const toggleDraftList = (key: 'fingerprints' | 'faces', id: string) => {
    if (!draft) return;
    const list = draft[key];
    setDraft({ ...draft, [key]: list.includes(id) ? list.filter((item) => item !== id) : [...list, id] });
  };

  const saveView = (view: AppView) => {
    if (!draft) return;
    const previous = settings.individualLockConfigs?.[view] || {};
    const config: LockConfig = {
      ...previous,
      password: draft.password,
      passwordName: draft.passwordName.trim(),
      hint: draft.hint,
      enabledFingerprintProfileIds: draft.fingerprints,
      enabledFaceProfileIds: draft.faces,
    };
    update({ individualLockConfigs: { ...settings.individualLockConfigs, [view]: config } });
    const hasMethod = Boolean(config.password) || draft.fingerprints.length > 0 || draft.faces.length > 0;
    note(hasMethod ? `Saved the unlock method for ${view.replace('-', ' ')}.` : 'This section has no method yet, so it will not lock.');
  };

  const clearView = (view: AppView) => {
    const next = { ...settings.individualLockConfigs };
    delete next[view];
    update({
      individualLockConfigs: next,
      lockedViews: (settings.lockedViews || []).filter((item) => item !== view),
    });
    setDraft(draftOf({ ...settings, individualLockConfigs: next }, view));
    note(`${view.replace('-', ' ')} has no lock now.`);
  };

  const profileRow = (profile: BiometricProfile) => {
    const Icon = profile.type === 'face' ? FaceScanIcon : FingerprintIcon;
    return (
      <div
        key={profile.id}
        className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 dark:border-slate-800 px-3 py-2"
      >
        <Icon className="h-5 w-5 shrink-0 text-primary-500" />
        <input
          value={nameDrafts[profile.id] ?? profile.name}
          onChange={(event) => setNameDrafts((current) => ({ ...current, [profile.id]: event.target.value }))}
          onBlur={() => commitName(profile)}
          className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm font-semibold hover:border-gray-200 focus:border-primary-500 focus:outline-none dark:hover:border-slate-700"
        />
        <button
          type="button"
          onClick={() => void testProfile(profile)}
          disabled={busy === profile.id}
          className="rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-semibold dark:border-slate-700 disabled:opacity-50"
        >
          {busy === profile.id ? 'Testing…' : 'Test'}
        </button>
        <button
          type="button"
          onClick={() => deleteProfile(profile)}
          className="rounded-lg border border-red-200 px-2 py-1 text-red-600 dark:border-red-900 dark:text-red-400"
          aria-label={`Delete ${profile.name}`}
        >
          <TrashIcon className="h-4 w-4" />
        </button>
      </div>
    );
  };

  const addRow = (
    type: BiometricProfile['type'],
    value: string,
    setValue: (next: string) => void,
    placeholder: string
  ) => (
    <div className="mt-2 flex flex-wrap gap-2">
      <input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder={placeholder}
        className={`${fieldClass} min-w-0 flex-1`}
      />
      <button
        type="button"
        onClick={() => void addProfile(type)}
        disabled={busy === type || available === 'no'}
        className="rounded-lg bg-primary-600 px-3 py-2 text-sm font-bold text-white hover:bg-primary-700 disabled:opacity-50"
      >
        {busy === type ? 'Hold still…' : type === 'face' ? 'Add face scan' : 'Add fingerprint'}
      </button>
    </div>
  );

  const viewRows = useMemo(() => LOCKABLE_VIEWS, []);

  return (
    <div className="space-y-4">
      {message && (
        <p className="rounded-xl bg-primary-50 px-3 py-2 text-sm text-primary-800 dark:bg-primary-900/30 dark:text-primary-200">
          {message}
        </p>
      )}

      <Card
        title="Fingerprints and face scans"
        hint="The device does the scan. The app only keeps a name and a device pass, never a picture or a fingerprint."
      >
        {available === 'no' && (
          <p className="mb-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
            This browser and device cannot use fingerprint or face unlock. Use a password, or open the app on a
            computer with Windows Hello, a Mac with Touch ID, or a phone with a screen lock.
          </p>
        )}

        <p className="mt-3 text-xs font-bold uppercase text-gray-500 dark:text-gray-400">
          Fingerprints ({fingerprints.length})
        </p>
        <div className="mt-2 space-y-2">
          {fingerprints.length === 0 && (
            <p className="text-sm text-gray-500 dark:text-gray-400">No fingerprint yet.</p>
          )}
          {fingerprints.map(profileRow)}
        </div>
        {addRow('fingerprint', newFingerprintName, setNewFingerprintName, 'Name, for example Right thumb')}

        <p className="mt-5 text-xs font-bold uppercase text-gray-500 dark:text-gray-400">Face scans ({faces.length})</p>
        <div className="mt-2 space-y-2">
          {faces.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">No face scan yet.</p>}
          {faces.map(profileRow)}
        </div>
        {addRow('face', newFaceName, setNewFaceName, 'Name, for example My face')}
      </Card>

      <Card
        title="Database password"
        hint="The database file is encrypted. A password protects its key, so the app asks for the password before it opens your data."
      >
        {dbStatus?.envKey ? (
          <p className="text-sm text-gray-600 dark:text-gray-300">
            The key comes from <code>MYCOURT_DB_KEY</code>, so the database password is off. Remove that setting
            before you use a password here.
          </p>
        ) : (
          <>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {dbStatus?.passwordProtected
                ? 'On. The app asks for this password when it starts.'
                : 'Off. The key file is plain text, so anyone who can read this computer can read the data.'}
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <div>
                <label className={labelClass} htmlFor="db-current-password">
                  {dbStatus?.passwordProtected ? 'Current password' : 'Password (empty)'}
                </label>
                <input
                  id="db-current-password"
                  type="password"
                  value={dbCurrent}
                  onChange={(event) => setDbCurrent(event.target.value)}
                  disabled={!dbStatus?.passwordProtected}
                  autoComplete="current-password"
                  className={fieldClass}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="db-new-password">
                  New password
                </label>
                <input
                  id="db-new-password"
                  type="password"
                  value={dbNext}
                  onChange={(event) => setDbNext(event.target.value)}
                  autoComplete="new-password"
                  placeholder="8 characters or more"
                  className={fieldClass}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="db-confirm-password">
                  Repeat new password
                </label>
                <input
                  id="db-confirm-password"
                  type="password"
                  value={dbConfirm}
                  onChange={(event) => setDbConfirm(event.target.value)}
                  autoComplete="new-password"
                  className={fieldClass}
                />
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void applyDbPassword(dbNext)}
                disabled={dbBusy || !dbNext}
                className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-bold text-white hover:bg-primary-700 disabled:opacity-50"
              >
                {dbStatus?.passwordProtected ? 'Change password' : 'Set password'}
              </button>
              <button
                type="button"
                onClick={() => void applyDbPassword('')}
                disabled={dbBusy || !dbStatus?.passwordProtected}
                className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-semibold dark:border-slate-700 disabled:opacity-50"
              >
                Remove password
              </button>
            </div>
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
              Keep the password in a safe place. Without it the database cannot be opened, and no one can reset it.
            </p>
            {dbMessage && <p className="mt-2 text-xs font-semibold text-gray-700 dark:text-gray-200">{dbMessage}</p>}
          </>
        )}
      </Card>

      <Card title="Privacy lock" hint="A locked section asks for its own password, fingerprint or face scan before it opens.">
        <div className="flex items-center justify-between gap-4 py-2">
          <div>
            <p className="text-sm font-semibold">Enable lock</p>
            <p className="text-xs text-gray-500 dark:text-gray-400">Turn this on to use the locks below.</p>
          </div>
          <Toggle checked={settings.isLockEnabled} onChange={() => update({ isLockEnabled: !settings.isLockEnabled })} />
        </div>
        <div className="mt-2 flex items-center justify-between gap-4 py-2">
          <div>
            <p className="text-sm font-semibold">Use one password for all sections</p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              On: the password below opens every locked section. Off: each section uses its own password.
            </p>
          </div>
          <Toggle checked={settings.useGlobalPassword} onChange={() => update({ useGlobalPassword: !settings.useGlobalPassword })} />
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div>
            <label className={labelClass}>Password name</label>
            <input value={sharedName} onChange={(event) => setSharedName(event.target.value)} placeholder="Shared password" className={fieldClass} />
          </div>
          <div>
            <label className={labelClass}>Password</label>
            <input type="password" value={sharedPassword} onChange={(event) => setSharedPassword(event.target.value)} className={fieldClass} />
          </div>
          <div>
            <label className={labelClass}>Hint</label>
            <input value={sharedHint} onChange={(event) => setSharedHint(event.target.value)} className={fieldClass} />
          </div>
        </div>
        <button
          type="button"
          onClick={saveSharedPassword}
          className="mt-3 rounded-lg bg-primary-600 px-4 py-2 text-sm font-bold text-white hover:bg-primary-700"
        >
          Save shared password
        </button>
      </Card>

      <Card title="Password and scans for each section" hint="Each section can have its own password, its own fingerprints and its own face scans.">
        <div className="mt-2 divide-y divide-gray-100 dark:divide-slate-800">
          {viewRows.map((view) => {
            const locked = (settings.lockedViews || []).includes(view);
            const open = openView === view;
            return (
              <div key={view} className="py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={locked}
                      onChange={() => toggleLockedView(view)}
                      className="h-4 w-4 accent-primary-600"
                    />
                    <span className="text-sm font-semibold capitalize">{view.replace('-', ' ')}</span>
                  </label>
                  <span className="text-xs text-gray-500 dark:text-gray-400">{lockSummary(settings, view)}</span>
                  <button
                    type="button"
                    onClick={() => editView(view)}
                    className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-semibold dark:border-slate-700"
                  >
                    <LockIcon className="h-3.5 w-3.5" />
                    {open ? 'Close' : 'Set up'}
                  </button>
                </div>

                {open && draft && (
                  <div className="mt-3 rounded-xl bg-gray-50 p-3 dark:bg-slate-900">
                    {settings.useGlobalPassword && Boolean(settings.globalLockConfig.password) && (
                      <p className="mb-3 rounded-lg bg-amber-50 px-2.5 py-2 text-xs text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
                        One password for all sections is on, so this section uses the shared password. Scans still work
                        from this list.
                      </p>
                    )}
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label className={labelClass}>Password name</label>
                        <input
                          value={draft.passwordName}
                          onChange={(event) => setDraft({ ...draft, passwordName: event.target.value })}
                          placeholder="For example Work"
                          className={fieldClass}
                        />
                      </div>
                      <div>
                        <label className={labelClass}>Password</label>
                        <input
                          type="password"
                          value={draft.password}
                          onChange={(event) => setDraft({ ...draft, password: event.target.value })}
                          className={fieldClass}
                        />
                      </div>
                      <div>
                        <label className={labelClass}>Hint</label>
                        <input
                          value={draft.hint}
                          onChange={(event) => setDraft({ ...draft, hint: event.target.value })}
                          className={fieldClass}
                        />
                      </div>
                    </div>

                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div>
                        <p className={labelClass}>Fingerprints for this section</p>
                        {fingerprints.length === 0 ? (
                          <p className="text-xs text-gray-500 dark:text-gray-400">Add a fingerprint above first.</p>
                        ) : (
                          <div className="space-y-1.5">
                            {fingerprints.map((profile) => (
                              <label key={profile.id} className="flex cursor-pointer items-center gap-2 text-sm">
                                <input
                                  type="checkbox"
                                  checked={draft.fingerprints.includes(profile.id)}
                                  onChange={() => toggleDraftList('fingerprints', profile.id)}
                                  className="h-4 w-4 accent-primary-600"
                                />
                                <FingerprintIcon className="h-4 w-4 text-primary-500" />
                                {profile.name}
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                      <div>
                        <p className={labelClass}>Face scans for this section</p>
                        {faces.length === 0 ? (
                          <p className="text-xs text-gray-500 dark:text-gray-400">Add a face scan above first.</p>
                        ) : (
                          <div className="space-y-1.5">
                            {faces.map((profile) => (
                              <label key={profile.id} className="flex cursor-pointer items-center gap-2 text-sm">
                                <input
                                  type="checkbox"
                                  checked={draft.faces.includes(profile.id)}
                                  onChange={() => toggleDraftList('faces', profile.id)}
                                  className="h-4 w-4 accent-primary-600"
                                />
                                <FaceScanIcon className="h-4 w-4 text-primary-500" />
                                {profile.name}
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => saveView(view)}
                        className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-bold text-white hover:bg-primary-700"
                      >
                        Save this section
                      </button>
                      <button
                        type="button"
                        onClick={() => clearView(view)}
                        className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold dark:border-slate-700"
                      >
                        Clear this section
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
};
