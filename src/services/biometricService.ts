import type { BiometricProfile } from '../types';

/**
 * Fingerprint and face unlock use the browser's built-in platform authenticator
 * (Windows Hello, Touch ID, Android screen lock). The app never sees a fingerprint
 * or a photo. Each saved profile is one WebAuthn credential with a name the user picks.
 */

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (value: string): Uint8Array => {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

const randomBytes = (length: number): Uint8Array => {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
};

export const isWebAuthnSupported = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.PublicKeyCredential !== 'undefined' &&
  Boolean(navigator.credentials?.create);

/** True when this device has a built-in fingerprint reader or face camera for the browser. */
export const hasPlatformAuthenticator = async (): Promise<boolean> => {
  try {
    if (!isWebAuthnSupported()) return false;
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') return false;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
};

/** Browsers refuse scans on a bare IP address. localhost works. */
export const addressSupportsScans = (): boolean => {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return !/^\d{1,3}(\.\d{1,3}){3}$/.test(host) && !host.startsWith('[');
};

const errorText = (error: unknown): string => {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') return 'The scan was cancelled or it timed out. Try again.';
  if (name === 'SecurityError') return 'This address cannot use fingerprint or face unlock. Open the app on localhost.';
  if (name === 'NotSupportedError') return 'This device has no fingerprint reader or face camera that the browser can use.';
  if (name === 'AbortError') return 'The scan stopped before it finished. Try again.';
  if (name === 'InvalidStateError') return 'This device already holds this scan. Delete the old one first, or use another finger.';
  return 'Fingerprint or face unlock did not work on this device.';
};

export class BiometricError extends Error {}

/** Adds one named fingerprint or face profile to this device. */
export const registerBiometric = async (
  type: BiometricProfile['type'],
  name: string
): Promise<BiometricProfile> => {
  if (!addressSupportsScans()) {
    throw new BiometricError('Open the app at http://localhost:3000 to use fingerprint or face unlock.');
  }
  if (!(await hasPlatformAuthenticator())) {
    throw new BiometricError(
      'This device cannot use fingerprint or face unlock in this browser. Add a password for the section instead.'
    );
  }

  let credential: Credential | null = null;
  try {
    credential = await navigator.credentials.create({
      publicKey: {
        challenge: randomBytes(32),
        rp: { name: 'My Court' },
        user: {
          id: randomBytes(16),
          name: `${type}.${Date.now()}@mycourt.local`,
          displayName: name.trim() || (type === 'face' ? 'Face scan' : 'Fingerprint'),
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        timeout: 60000,
        attestation: 'none',
      },
    });
  } catch (error) {
    throw new BiometricError(errorText(error));
  }

  const publicKey = credential as PublicKeyCredential | null;
  if (!publicKey || !publicKey.rawId) throw new BiometricError('The device returned no scan. Try again.');

  return {
    id: `bio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: name.trim() || (type === 'face' ? 'Face scan' : 'Fingerprint'),
    type,
    credentialId: toBase64Url(new Uint8Array(publicKey.rawId)),
    createdAt: Date.now(),
  };
};

export interface BiometricResult {
  ok: boolean;
  /** The profile the device used, when it can be told apart. */
  profile?: BiometricProfile;
  error?: string;
}

/** Asks the device for one of the given scans. */
export const verifyBiometric = async (profiles: BiometricProfile[]): Promise<BiometricResult> => {
  const usable = profiles.filter((profile) => profile.credentialId);
  if (usable.length === 0) return { ok: false, error: 'No fingerprint or face scan is set for this section.' };
  if (!(await hasPlatformAuthenticator())) {
    return { ok: false, error: 'This device cannot use fingerprint or face unlock in this browser.' };
  }

  let assertion: Credential | null = null;
  try {
    assertion = await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32),
        allowCredentials: usable.map((profile) => ({
          type: 'public-key' as const,
          id: fromBase64Url(profile.credentialId),
        })),
        userVerification: 'required',
        timeout: 60000,
      },
    });
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }

  const publicKey = assertion as PublicKeyCredential | null;
  if (!publicKey || !publicKey.rawId) return { ok: false, error: 'The device returned no scan. Try again.' };
  const usedId = toBase64Url(new Uint8Array(publicKey.rawId));
  return { ok: true, profile: usable.find((profile) => profile.credentialId === usedId) };
};

export const biometricService = {
  isWebAuthnSupported,
  hasPlatformAuthenticator,
  registerBiometric,
  verifyBiometric,
};
