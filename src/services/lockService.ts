import type { AppSettings, AppView, BiometricProfile, LockConfig } from '../types';

/** The scans a section may accept, matched to the profiles that still exist. */
export interface LockProfiles {
  fingerprints: BiometricProfile[];
  faces: BiometricProfile[];
}

const idsOf = (value?: string[]): string[] => (Array.isArray(value) ? value.filter(Boolean) : []);

/**
 * Combines the shared password with the settings of one section.
 * With "Use one password for all views" on, the shared password wins.
 */
export const resolveLockConfig = (settings: AppSettings, view: AppView): LockConfig => {
  const own = settings.individualLockConfigs?.[view] || {};
  const shared = settings.globalLockConfig || {};
  const useShared = Boolean(settings.useGlobalPassword);
  /* A shared password only wins when the user filled it in. */
  const sharedPassword = useShared ? shared.password || '' : '';
  return {
    password: sharedPassword || own.password || '',
    passwordName: sharedPassword ? shared.passwordName || '' : own.passwordName || '',
    hint: sharedPassword ? shared.hint || '' : own.hint || '',
    enabledFingerprintProfileIds: [
      ...new Set([...idsOf(own.enabledFingerprintProfileIds), ...(useShared ? idsOf(shared.enabledFingerprintProfileIds) : [])]),
    ],
    enabledFaceProfileIds: [
      ...new Set([...idsOf(own.enabledFaceProfileIds), ...(useShared ? idsOf(shared.enabledFaceProfileIds) : [])]),
    ],
  };
};

export const lockProfiles = (settings: AppSettings, config: LockConfig | null | undefined): LockProfiles => {
  const fingerprints = idsOf(config?.enabledFingerprintProfileIds)
    .map((id) => (settings.fingerprintProfiles || []).find((profile) => profile.id === id))
    .filter((profile): profile is BiometricProfile => Boolean(profile));
  const faces = idsOf(config?.enabledFaceProfileIds)
    .map((id) => (settings.faceProfiles || []).find((profile) => profile.id === id))
    .filter((profile): profile is BiometricProfile => Boolean(profile));
  return { fingerprints, faces };
};

/** A section only locks when it has a password or at least one saved scan. */
export const hasUnlockMethod = (settings: AppSettings, config: LockConfig | null | undefined): boolean => {
  if (!config) return false;
  const profiles = lockProfiles(settings, config);
  return Boolean(config.password) || profiles.fingerprints.length > 0 || profiles.faces.length > 0;
};

export const wantsLock = (settings: AppSettings, view: AppView): boolean =>
  Boolean(settings.isLockEnabled) && (settings.lockedViews || []).includes(view);

/** Short text for the Settings list, for example: Password "Work" · 2 fingerprints · 1 face scan. */
export const lockSummary = (settings: AppSettings, view: AppView): string => {
  const config = resolveLockConfig(settings, view);
  const profiles = lockProfiles(settings, config);
  const parts: string[] = [];
  if (config.password) parts.push(config.passwordName ? `Password "${config.passwordName}"` : 'Password');
  if (profiles.fingerprints.length === 1) parts.push(`Fingerprint "${profiles.fingerprints[0].name}"`);
  else if (profiles.fingerprints.length > 1) parts.push(`${profiles.fingerprints.length} fingerprints`);
  if (profiles.faces.length === 1) parts.push(`Face scan "${profiles.faces[0].name}"`);
  else if (profiles.faces.length > 1) parts.push(`${profiles.faces.length} face scans`);
  return parts.length ? parts.join(' · ') : 'No unlock method set';
};
