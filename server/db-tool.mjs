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

const readKey = () => {
  const fromEnv = process.env.MYCOURT_DB_KEY;
  if (fromEnv) {
    const raw = fromEnv.trim();
    const buffer = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (buffer.length !== 32) throw new Error('MYCOURT_DB_KEY must be 32 bytes.');
    return buffer;
  }
  const saved = fs.readFileSync(keyFile, 'utf8').trim();
  const buffer = Buffer.from(saved, 'hex');
  if (buffer.length !== 32) throw new Error(`The key in ${keyFile} is damaged.`);
  return buffer;
};

const args = process.argv.slice(2);
const action = args[0];

try {
  if (action === 'key') {
    console.log(`Key file: ${keyFile}`);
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
