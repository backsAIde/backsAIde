import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BaseService, DEFAULT_BASE_LIMITS } from '../../src/app/bases.js';
import type { NoteService } from '../../src/app/notes.js';
import type { Principal, VaultService } from '../../src/app/vaults.js';
import { VaultIndex } from '../../src/index/vault-index.js';
import { Service } from '../../src/service.js';
import type { NoteStore, StoredNote } from '../../src/storage/notes.js';

/**
 * Time of a base with 5,000 rows (6.7 acceptance: under 500 ms on this PC): filters, formulas, sorting, grouping and
 * summaries, with the real rights check per row. Runs after the other tests and alone, like query.perf.ts.
 */


test('performance: a base with 5,000 rows takes under 500 ms on this PC', async () => {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-bp-')) });
  assert.ok(await service.initialize('Laptop'));
  const owner = service.users.owner().id;
  const pv = service.ownerVault;
  const recs: StoredNote[] = [];
  for (let i = 0; i < 6000; i++) {
    const content = `---\nstatus: ${['offen', 'laufend', 'fertig'][i % 3]}\nprio: ${i % 5}\npreis: ${(i * 7) % 300}\nmenge: ${1 + (i % 9)}\nfaellig: 2026-0${1 + (i % 9)}-1${i % 10}\ntags: [projekt, thema/${i % 7}]\nkunde: "[[Kunde ${i % 40}]]"\n---\n# Notiz ${i}\nSiehe [[Notiz ${(i + 1) % 6000}]] und [[Kunde ${i % 40}]].\n- [ ] erledigen 📅 2026-02-1${i % 10}\n`;
    const now = new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString();
    recs.push({ id: (i + 1).toString(16).padStart(16, '0'), path: `${i < 5000 ? 'Projekte' : 'Archiv'}/Ordner ${i % 50}/Notiz ${i}.md`, content, rev: i + 1, updatedAt: now, createdAt: now, deleted: false });
  }
  const store = { list: () => recs } as unknown as NoteStore;
  const index = await VaultIndex.rebuild(store);
  const byId = new Map(recs.map((n) => [n.id, n]));
  const vaults = { index: () => index, store: () => ({ getById: (id: string) => byId.get(id), list: () => recs }), filesOf: () => [] } as unknown as VaultService;
  const notes = { list: (p: Principal) => recs.filter((n) => service.vaults.can(p, pv, n.path, 'read', n.id)) } as unknown as NoteService;
  const bs = new BaseService(vaults, notes, { ...DEFAULT_BASE_LIMITS, timeMs: 10_000, budgetMs: 1e9 });
  const p: Principal = { userId: owner, keyId: 'k', claude: false };
  const base = `filters:
  and:
    - file.inFolder("Projekte")
    - file.hasTag("projekt")
formulas:
  summe: preis * menge
  label: 'if(prio >= 3, "hoch", "normal") + " / " + status.upper()'
  tage: (date(faellig) - date("2026-01-01")).days
  kunde: kunde.asFile().name
views:
  - type: table
    name: Alle
    order: [file.name, status, prio, formula.summe, formula.label, formula.tage, formula.kunde, file.mtime]
    sort:
      - property: formula.summe
        direction: DESC
      - property: file.name
        direction: ASC
    groupBy:
      property: status
    summaries:
      formula.summe: Sum
      prio: Average
      formula.tage: Max
`;
  const first = bs.run(p, pv, { source: base, maxRows: 5000 });
  assert.equal(first.total, 5000);
  assert.equal(first.rows.length, 5000);
  const times: number[] = [];
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    const r = bs.run(p, pv, { source: base, maxRows: 5000 });
    times.push(performance.now() - t0);
    assert.equal(r.total, 5000);
  }
  const best = Math.round(Math.min(...times));
  console.log(`base over 5,000 of 6,000 notes: best ${best} ms, first run ${times.map(Math.round).join('/')} ms`);
  assert.ok(best < 500, `took ${best} ms`);
});
