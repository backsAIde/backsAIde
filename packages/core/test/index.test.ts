import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCT, PROTOCOL_VERSION } from '../src/index.js';

test('core exposes product name and protocol version', () => {
  assert.equal(PRODUCT, 'backsAIde');
  assert.equal(PROTOCOL_VERSION, 2);
});
