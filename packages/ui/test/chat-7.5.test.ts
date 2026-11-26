import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatParts } from '../src/workspace/chat.js';

/** 7.5: a chat message as parts: plain text, internal links only to notes the viewer has, web addresses never links. */

const readable = new Map([['Plan', 'Projekte/Plan.md'], ['Idee', 'Idee.md']]);
const resolve = (target: string): string | null => readable.get(target) ?? null;

test('[[Note]] becomes a link only when the viewer has the note; the rest stays text', () => {
  assert.deepEqual(chatParts('Siehe [[Plan]] und [[Geheim]] bitte', resolve), [
    { kind: 'text', text: 'Siehe ' },
    { kind: 'link', text: 'Plan', path: 'Projekte/Plan.md' },
    { kind: 'text', text: ' und [[Geheim]] bitte' },
  ]);
  assert.deepEqual(chatParts('[[Idee|die Idee]] und [[Plan#Ziele]]', resolve), [
    { kind: 'link', text: 'die Idee', path: 'Idee.md' },
    { kind: 'text', text: ' und ' },
    { kind: 'link', text: 'Plan', path: 'Projekte/Plan.md' },
  ]);
});

test('web addresses and markup stay plain text', () => {
  const text = 'https://example.org <a href="javascript:alert(1)">x</a> **fett** [x](https://evil.example)';
  assert.deepEqual(chatParts(text, resolve), [{ kind: 'text', text }]);
  assert.deepEqual(chatParts('', resolve), []);
  assert.deepEqual(chatParts('[[]] [[a\nb]]', resolve), [{ kind: 'text', text: '[[]] [[a\nb]]' }]);
});
