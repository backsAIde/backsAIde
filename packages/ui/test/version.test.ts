import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNewer } from '../src/version.js';

test('isNewer compares version numbers part by part', () => {
  assert.equal(isNewer('2.1.0', '2.0.6'), true);
  assert.equal(isNewer('2.0.10', '2.0.9'), true);
  assert.equal(isNewer('2.0.6', '2.0.6'), false);
  assert.equal(isNewer('2.0.5', '2.0.6'), false);
  assert.equal(isNewer('3', '2.9.9'), true);
});

test('isNewer treats unparsable versions as not newer', () => {
  assert.equal(isNewer('x', '2.0.0'), false);
  assert.equal(isNewer('', '2.0.0'), false);
});

test('9.1.7: versionLabel marks an internal build with "I" before the edition', async () => {
  const { APP_INTERN, versionLabel } = await import('../src/version.js');
  assert.equal(versionLabel('9.1.7', 'ja', true), '9.1.7 I J/A');
  assert.equal(versionLabel('9.1.7', 'standard', true), '9.1.7 I');
  assert.equal(versionLabel('9.1.7', 'standard'), '9.1.7');
  assert.equal(versionLabel('9.1.7', 'ja', 'yes'), '9.1.7 J/A');
  assert.equal(APP_INTERN, false);
});
