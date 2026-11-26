import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastUsedText } from '../src/lastused.js';

test('last-use texts', () => {
  const now = new Date('2026-11-10T15:00:00Z').getTime();
  assert.equal(lastUsedText(null, now), 'noch nie benutzt');
  assert.equal(lastUsedText(new Date(now - 30_000).toISOString(), now), 'gerade eben');
  assert.equal(lastUsedText(new Date(now - 10 * 60_000).toISOString(), now), 'vor 10 Minuten');
  assert.match(lastUsedText(new Date(now - 3 * 3600_000).toISOString(), now), /^heute \d\d:\d\d$/);
  assert.equal(lastUsedText('2026-10-01T10:00:00Z', now), '1.10.2026');
});
