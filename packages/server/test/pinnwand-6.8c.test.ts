import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePinnwand, fieldOf } from '@backsaide/core';
import { FAST, boot } from './support/collab-boot.js';

/**
 * Review 6.8c, observation fixed with R68C-1: links in text cards of a board are links of the board. They show up as
 * backlinks of their target and are rewritten when the target is renamed (only in the card text; the JSON around it
 * stays in the Pinnwand layout).
 */

const board = (karten: Record<string, unknown>[]): string => JSON.stringify({ format: 'backsaide-pinnwand', version: 1, karten, verbindungen: [] });

test('Pinnwand text cards: their links are backlinks and follow a rename of the target', async () => {
  const b = await boot(FAST);
  try {
    const v = (await b.service.vaults.create('Team', 'shared', b.owner.userId)).id;
    const put = async (path: string, content: string): Promise<string> => {
      const r = await b.service.notes.write(null, v, path, content, null);
      assert.ok(r.ok);
      return r.note.id;
    };
    const ziel = await put('Ziel.md', 'Ziel');
    await put('Andere/Ziel.md', 'gleicher Name');
    const id = await put('Brett.pinnwand', board([
      { id: 't', art: 'text', text: 'Siehe [[Ziel]] und [Text](Ziel.md)\n\n![[Ziel#Abschnitt]]', x: 0, y: 0, breite: 200, hoehe: 80 },
      { id: 'u', art: 'text', text: 'nichts', x: 0, y: 100, breite: 200, hoehe: 80 },
    ]));
    const back = await b.call(b.owner, 'GET', `/v3/vaults/${v}/notes/${ziel}/backlinks`);
    assert.equal(back.status, 200);
    assert.ok(JSON.stringify(back.body).includes('Brett.pinnwand'), `backlinks: ${JSON.stringify(back.body)}`);
    const note = b.service.vaults.store(v).getById(ziel);
    const moved = await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${ziel}/move`, { to: 'Archiv/Ziel.md', baseRev: note?.rev });
    assert.equal(moved.status, 200);
    assert.ok((moved.body.updated as string[]).includes('Brett.pinnwand'), JSON.stringify(moved.body));
    const doc = parsePinnwand(b.service.vaults.store(v).getById(id)?.content ?? '');
    const text = fieldOf(doc.nodes[0]!, 'text');
    // "Ziel" is no longer unique after the move (Andere/Ziel.md), so the wiki links name the path.
    assert.equal(text, 'Siehe [[Archiv/Ziel]] und [Text](Archiv/Ziel.md)\n\n![[Archiv/Ziel#Abschnitt]]');
    assert.equal(fieldOf(doc.nodes[1]!, 'text'), 'nichts');
  } finally {
    await b.close();
  }
});
