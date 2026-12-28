import test from 'node:test';
import assert from 'node:assert/strict';
import { decryptBackup, encryptBackup, isEncryptedBackup } from '../src/services/backupCrypto.ts';

const sample = JSON.stringify({ notes: [{ id: 'note-1', content: '<p>Hello</p>' }], language: 'en' });

test('a locked backup opens with the same password', async () => {
  const sealed = await encryptBackup(sample, 'correct horse battery');
  assert.ok(isEncryptedBackup(sealed));
  assert.equal(sealed.includes('Hello'), false);
  assert.equal(await decryptBackup(sealed, 'correct horse battery'), sample);
});

test('a wrong password does not open the backup', async () => {
  const sealed = await encryptBackup(sample, 'correct horse battery');
  await assert.rejects(() => decryptBackup(sealed, 'correct horse batterY'));
});

test('a plain backup is not locked', () => {
  assert.equal(isEncryptedBackup(sample), false);
  assert.equal(isEncryptedBackup('not json'), false);
  assert.equal(isEncryptedBackup('{"format":"other"}'), false);
});

test('an empty password is refused on export', async () => {
  await assert.rejects(() => encryptBackup(sample, ''));
});

test('a damaged file is refused, not read', async () => {
  const sealed = await encryptBackup(sample, 'correct horse battery');
  const data = JSON.parse(sealed);
  const body = data.data;
  data.data = `${body.slice(0, 8)}AAAA${body.slice(12)}`;
  await assert.rejects(() => decryptBackup(JSON.stringify(data), 'correct horse battery'));
});
