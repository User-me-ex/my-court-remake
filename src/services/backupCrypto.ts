/**
 * Backup encryption.
 *
 * A protected backup is the same JSON text, sealed with AES-256-GCM under a key
 * made from the password with PBKDF2-SHA-256. The file holds the salt, the
 * iterations and the IV, so any computer can open it with the password.
 *
 * The password is never saved. Without it the file cannot be opened.
 */

export const ENCRYPTED_BACKUP_FORMAT = 'mycourt-backup-encrypted';
const ITERATIONS = 310_000;
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 1_000_000;

export interface EncryptedBackup {
  format: typeof ENCRYPTED_BACKUP_FORMAT;
  version: 1;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  cipher: { name: 'AES-GCM'; iv: string };
  data: string;
}

const toBase64 = (bytes: Uint8Array): string => {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
};

const fromBase64 = (text: string): Uint8Array => {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
};

const deriveKey = async (password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> => {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
};

const parseEnvelope = (text: string): EncryptedBackup | null => {
  try {
    const data = JSON.parse(text) as Partial<EncryptedBackup>;
    if (data?.format !== ENCRYPTED_BACKUP_FORMAT) return null;
    const iterations = Number(data.kdf?.iterations);
    if (!Number.isFinite(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) return null;
    if (typeof data.kdf?.salt !== 'string' || typeof data.cipher?.iv !== 'string' || typeof data.data !== 'string') {
      return null;
    }
    return data as EncryptedBackup;
  } catch {
    return null;
  }
};

/** True when the file was saved with a password. */
export const isEncryptedBackup = (text: string): boolean => parseEnvelope(text) !== null;

/** Seal the backup JSON with the password. */
export const encryptBackup = async (plainText: string, password: string): Promise<string> => {
  if (!password) throw new Error('A password is needed to protect the backup.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITERATIONS);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plainText));
  const envelope: EncryptedBackup = {
    format: ENCRYPTED_BACKUP_FORMAT,
    version: 1,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: toBase64(salt) },
    cipher: { name: 'AES-GCM', iv: toBase64(iv) },
    data: toBase64(new Uint8Array(sealed)),
  };
  return JSON.stringify(envelope);
};

/** Open the backup with the password. Throws when the password is wrong. */
export const decryptBackup = async (text: string, password: string): Promise<string> => {
  const envelope = parseEnvelope(text);
  if (!envelope) throw new Error('This file is not an encrypted backup.');
  if (!password) throw new Error('The password is empty.');
  const key = await deriveKey(password, fromBase64(envelope.kdf.salt), envelope.kdf.iterations);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(envelope.cipher.iv) },
    key,
    fromBase64(envelope.data)
  );
  return new TextDecoder().decode(plain);
};
