import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyFileName, keyFileText, parseKeyFile } from '../src/keyfile.js';

const KEY = 'okwazvCqpkpprJE79-xGSuct3CmAVII98nEE0dVkzCQ';

test('a saved key file gives the key back, for every kind of key', () => {
  for (const kind of ['key', 'reserve', 'claude'] as const) {
    const text = keyFileText(kind, 'Handy', KEY);
    assert.equal(parseKeyFile(text), KEY);
    assert.ok(!text.includes('http'), 'the file does not say where the key belongs');
  }
});

test('6.0 keys with their key id in front are read as well', () => {
  const key6 = `0123456789abcdef.${KEY}`;
  assert.equal(parseKeyFile(keyFileText('key', 'Handy', key6)), key6);
  assert.equal(parseKeyFile(`0123456789ABCDEF.${KEY}`), null, 'the id is lower-case hex');
  assert.equal(parseKeyFile(`0123456789abcdefx${KEY}`), null, 'a dot, not any character');
});

test('a file with just the key, with spaces or Windows line ends, is read too', () => {
  assert.equal(parseKeyFile(`  ${KEY}  \r\n`), KEY);
  assert.equal(parseKeyFile(KEY), KEY);
});

test('files without a key are refused, and the backup codes file holds no key', () => {
  assert.equal(parseKeyFile('hallo welt'), null);
  assert.equal(parseKeyFile(`zu kurz ${KEY.slice(1)}`), null);
  const codes = keyFileText('codes', 'x', 'AAAAAA-BBBBBB CCCCCC-DDDDDD');
  assert.equal(parseKeyFile(codes), null);
  assert.ok(codes.includes('AAAAAA-BBBBBB\r\nCCCCCC-DDDDDD'));
});

test('the label cannot add lines to the file, and the name has the date', () => {
  const text = keyFileText('key', `a\r\n${KEY}`, 'x'.repeat(43));
  assert.ok(!text.split('\r\n').includes(KEY));
  assert.equal(keyFileName('reserve', new Date('2026-11-08T10:00:00Z')), 'backsaide-reserveschluessel-2026-11-08.txt');
});
