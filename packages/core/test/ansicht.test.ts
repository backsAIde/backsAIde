import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BaseError, ansichtToBase, baseToAnsicht, docsFromTexts, emptyAnsicht, makeHost, parseAnsicht, parseBase, parseYaml, readAnsicht, runBase } from '../src/index.js';

/** The own view format `.ansicht` (6.8): import of `.base`, export back, the same rows as the base it came from. */

const DOCS = docsFromTexts([
  { path: 'Projekte/Alpha.md', content: '---\nstatus: offen\nbudget: 10\ntags: [projekt]\n---\nAlpha.\n' },
  { path: 'Projekte/Beta.md', content: '---\nstatus: fertig\nbudget: 30\ntags: [projekt]\n---\nBeta.\n' },
  { path: 'Projekte/Gamma.md', content: '---\nstatus: offen\nbudget: 20\n---\nGamma [[Alpha]].\n' },
  { path: 'Notiz.md', content: 'Keine Eigenschaften.\n' },
]);

const BASES = [
  `filters:
  and:
    - file.inFolder("Projekte")
    - not:
        - 'status == "verworfen"'
formulas:
  doppelt: budget * 2
  label: 'if(budget > 15, "groß", "klein")'
properties:
  status:
    displayName: Stand
  formula.doppelt:
    displayName: "Zweimal"
summaries:
  summe: 'values.reduce(acc + value, 0)'
views:
  - type: table
    name: Tabelle
    order: [file.name, status, budget, formula.doppelt, formula.label]
    sort:
      - property: budget
        direction: DESC
    summaries:
      budget: summe
    rowHeight: tall
  - type: cards
    name: Karten
    limit: 2
    image: cover
  - type: kanban
    name: Board
    groupBy:
      property: status
      direction: ASC
    groupOrder: [offen, fertig]
    order: [file.name]
`,
  'views:\n  - type: list\n    name: Liste\n    filters:\n      or:\n        - file.hasTag("projekt")\n        - file.hasLink("Alpha")\n',
  '',
];

const rows = (spec: ReturnType<typeof parseBase>, view = 0) => JSON.stringify(runBase(spec, makeHost(DOCS), { view }));

test('a .base file becomes an Ansicht with own keys and gives exactly the same views', () => {
  for (const y of BASES) {
    const a = baseToAnsicht(y);
    const data = JSON.parse(a) as Record<string, unknown>;
    assert.equal(data.format, 'backsaide-ansicht');
    assert.equal(data.version, 1);
    assert.ok(!/"(views|filters|formulas|order|groupBy|displayName)"/.test(a), a);
    const viaBase = parseBase(y);
    const viaAnsicht = parseAnsicht(a);
    for (let v = 0; v < Math.max(1, viaBase.views.length); v++) assert.equal(rows(viaAnsicht, v), rows(viaBase, v), `view ${v}`);
  }
  const a = JSON.parse(baseToAnsicht(BASES[0] ?? '')) as { ansichten: Record<string, unknown>[]; eigenschaften: Record<string, unknown> };
  assert.deepEqual(a.ansichten.map((v) => v.art), ['tabelle', 'karten', 'kanban']);
  assert.deepEqual(a.ansichten[0]?.sortierung, [{ eigenschaft: 'budget', richtung: 'ab' }]);
  assert.deepEqual(a.ansichten[0]?.optionen, { rowHeight: 'tall' });
  assert.deepEqual(a.ansichten[2]?.gruppierung, { eigenschaft: 'status', richtung: 'auf' });
  assert.deepEqual(a.eigenschaften.status, { anzeigename: 'Stand' });
});

test('export back to .base: the same YAML data as the original, also with unknown keys', () => {
  for (const y of [...BASES, 'views:\n  - type: map\n    name: Karte\n    center: [1, 2]\nplugin:\n  setting: true\n']) {
    const back = ansichtToBase(baseToAnsicht(y));
    assert.deepEqual(JSON.parse(JSON.stringify(parseYaml(back))), JSON.parse(JSON.stringify(parseYaml(y) ?? {})), back);
  }
});

test('the Ansicht format is checked: format, version, JSON, limits; __proto__ stays a key', () => {
  for (const bad of ['{}', '{"format":"backsaide-ansicht","version":2}', 'views: []', '[1]', '{"format":"x","version":1}']) assert.throws(() => parseAnsicht(bad), BaseError, bad);
  assert.throws(() => readAnsicht(`{"format":"backsaide-ansicht","version":1,"zusatz":${'['.repeat(60)}${']'.repeat(60)}}`), BaseError);
  const a = readAnsicht('{"format":"backsaide-ansicht","version":1,"zusatz":{"__proto__":{"x":1}},"formeln":{"constructor":"1"}}');
  assert.equal(({} as Record<string, unknown>).x, undefined);
  assert.ok(Object.keys(a.zusatz ?? {}).includes('__proto__'));
  assert.equal(parseAnsicht(emptyAnsicht('Tabelle')).views[0]?.name, 'Tabelle');
  // An invalid formula stays as written (it shows its error in the view, as before).
  assert.match(baseToAnsicht('formulas:\n  x: "1 +"\n'), /"x": "1 \+"/);
});
