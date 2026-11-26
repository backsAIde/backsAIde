import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serverName } from '../src/index.js';

test('server imports the shared core', () => {
  assert.equal(serverName, 'backsAIde server');
});
