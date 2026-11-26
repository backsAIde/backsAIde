import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CryptoError, decrypt, encrypt, newDataKey, openDataKey, safeEqual, sealDataKey } from '../src/crypto/envelope.js';

test('encrypt/decrypt roundtrip with umlauts', () => {
  const k = newDataKey();
  const msg = Buffer.from('Grüße aus Hagenbach ä ö ü ß');
  assert.deepEqual(decrypt(k, encrypt(k, msg)), msg);
});

test('same plaintext gives different ciphertext (fresh IV)', () => {
  const k = newDataKey();
  const m = Buffer.from('x');
  assert.notDeepEqual(encrypt(k, m), encrypt(k, m));
});

test('tampered ciphertext is rejected', () => {
  const k = newDataKey();
  const blob = encrypt(k, Buffer.from('secret'));
  blob[blob.length - 1] = (blob[blob.length - 1] ?? 0) ^ 1;
  assert.throws(() => decrypt(k, blob), CryptoError);
});

test('wrong key is rejected', () => {
  const blob = encrypt(newDataKey(), Buffer.from('secret'));
  assert.throws(() => decrypt(newDataKey(), blob), CryptoError);
});

test('aad binds the data to its context', () => {
  const k = newDataKey();
  const blob = encrypt(k, Buffer.from('note'), Buffer.from('a.md'));
  assert.throws(() => decrypt(k, blob, Buffer.from('b.md')), CryptoError);
  assert.equal(decrypt(k, blob, Buffer.from('a.md')).toString(), 'note');
});

test('truncated blob is rejected', () => {
  assert.throws(() => decrypt(newDataKey(), Buffer.alloc(5)), CryptoError);
});

test('data key survives sealing, wrong token fails', async () => {
  const dk = newDataKey();
  const sealed = await sealDataKey(dk, 'token-eins');
  assert.deepEqual(await openDataKey(sealed, 'token-eins'), dk);
  await assert.rejects(openDataKey(sealed, 'token-zwei'), CryptoError);
});

test('safeEqual', () => {
  assert.ok(safeEqual('abc', 'abc'));
  assert.ok(!safeEqual('abc', 'abd'));
  assert.ok(!safeEqual('abc', 'abcd'));
});
