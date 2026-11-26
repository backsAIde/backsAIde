import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinPhone, vatHint } from '../src/countries.js';

test('German VAT and economic IDs pass, with spaces and dashes', () => {
  assert.equal(vatHint('DE123456789'), '');
  assert.equal(vatHint('de 123 456 789'), '');
  assert.equal(vatHint('DE123456789-00001'), '');
});

test('too short, too long and unknown prefixes give a soft hint', () => {
  assert.match(vatHint('DE12345678'), /^Zu kurz/);
  assert.match(vatHint('DE1234567890'), /^(Zu lang|Der Aufbau)/);
  assert.match(vatHint('QQ123'), /Unbekannter Länderanfang/);
  assert.match(vatHint('123456789'), /Länderkürzel/);
  assert.equal(vatHint(''), '');
});

test('other EU shapes', () => {
  assert.equal(vatHint('ATU12345678'), '');
  assert.equal(vatHint('NL123456789B01'), '');
  assert.equal(vatHint('EL123456789'), '');
  assert.equal(vatHint('FRAB123456789'), '');
  assert.equal(vatHint('CHE-123.456.789 MWST'), '');
  assert.equal(vatHint('ESX1234567Y'), '');
  assert.notEqual(vatHint('ATX12345678'), '');
});

test('phone numbers are joined in international form', () => {
  assert.equal(joinPhone('+49', '06273 12345'), '+49 6273 12345');
  assert.equal(joinPhone('+49', '+43 1 234'), '+43 1 234');
  assert.equal(joinPhone('+49', '  '), '');
});
