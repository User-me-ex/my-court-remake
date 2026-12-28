/**
 * Database key helper.
 *
 *   node server/db-tool.mjs key
 *       Print the key file path and the key itself. Keep it with your backups.
 *
 *   node server/db-tool.mjs decrypt [in] [out]
 *       Write a plain SQLite copy of the encrypted database, for backups or
 *       for a SQLite viewer. Default: data/my-court.db -> data/my-court.plain.db
 *
 * The key comes from MYCOURT_DB_KEY (64 hex characters) or data/.my-court.key.
 * When the key file has a database password, set MYCOURT_DB_PASSWORD as well.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.MYCOURT_DATA_DIR
  ? path.resolve(process.env.MYCOURT_DATA_DIR)
  : path.resolve(here, '..', 'data');
const dbFile = path.join(dataDir, 'my-court.db');
const keyFile = path.join(dataDir, '.my-court.key');
const MAGIC = Buffer.from('MYCOURTD1', 'ascii');
const KEY_MAGIC = 'MYCOURTKEY2';

const unwrap = (data, password) => {
  if (!password) throw new Error('This key file has a database password. Set MYCOURT_DB_PASSWORD.');
  const salt = Buffer.from(String(data.salt), 'base64');
  const iv = Buffer.from(String(data.iv), 'base64');
  const tag = Buffer.from(String(data.tag), 'base64');
  const body = Buffer.from(String(data.key), 'base64');
  const derived = crypto.scryptSync(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const decipher = crypto.createDecipheriv('aes-256-gcm', derived, iv);
  decipher.setAuthTag(tag);
  const key = Buffer.concat([decipher.update(body), decipher.final()]);
  if (key.length !== 32) throw new Error('The database password did not open the key.');
  return key;
};

const readKey = () => {
  const fromEnv = process.env.MYCOURT_DB_KEY;
  if (fromEnv) {
    const raw = fromEnv.trim();
    const buffer = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (buffer.length !== 32) throw new Error('MYCOURT_DB_KEY must be 32 bytes.');
    return buffer;
  }
  const saved = fs.readFileSync(keyFile, 'utf8').trim();
  if (saved.startsWith('{')) {
    const data = JSON.parse(saved);
    if (data?.magic !== KEY_MAGIC) throw new Error(`The key in ${keyFile} is damaged.`);
    return unwrap(data, process.env.MYCOURT_DB_PASSWORD || '');
  }
  const buffer = Buffer.from(saved, 'hex');
  if (buffer.length !== 32) throw new Error(`The key in ${keyFile} is damaged.`);
  return buffer;
};

const isProtected = () => {
  if (process.env.MYCOURT_DB_KEY) return false;
  try {
    return fs.readFileSync(keyFile, 'utf8').trim().startsWith('{');
  } catch {
    return false;
  }
};

const args = process.argv.slice(2);
const action = args[0];

try {
  if (action === 'key') {
    console.log(`Key file: ${keyFile}`);
    console.log(`Database password: ${isProtected() ? 'on' : 'off'}`);
    console.log(`Key: ${readKey().toString('hex')}`);
    console.log('Keep this key with your database backup. Without it the database cannot be opened.');
  } else if (action === 'decrypt') {
    const source = path.resolve(args[1] || dbFile);
    const target = path.resolve(args[2] || path.join(dataDir, 'my-court.plain.db'));
    const bytes = fs.readFileSync(source);
    if (bytes.subarray(0, MAGIC.length).equals(MAGIC)) {
      const key = readKey();
      const iv = bytes.subarray(MAGIC.length, MAGIC.length + 12);
      const tag = bytes.subarray(MAGIC.length + 12, MAGIC.length + 28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(bytes.subarray(MAGIC.length + 28)), decipher.final()]);
      fs.writeFileSync(target, plain, { mode: 0o600 });
      console.log(`Plain copy written: ${target} (${plain.length} bytes)`);
    } else {
      fs.writeFileSync(target, bytes, { mode: 0o600 });
      console.log(`The file was not encrypted. Plain copy written: ${target} (${bytes.length} bytes)`);
    }
  } else {
    console.log('Use: node server/db-tool.mjs key | decrypt [in] [out]');
    process.exitCode = 1;
  }
} catch (error) {
  console.error('ERROR:', error.message);
  process.exitCode = 1;
}
